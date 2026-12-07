import { MAX_ZWAVE_JS_UI_ENTRIES, type ZWaveJsUiEntry } from '@pairbasket/shared';
import type Database from 'better-sqlite3';
import { nodeWebSocket, type WebSocketFactory, type WebSocketLike } from './webSocketClient.js';

export type ZWaveJsServerErrorCode =
  'ZWJS_UNREACHABLE' | 'ZWJS_TIMEOUT' | 'ZWJS_NOT_READY' | 'ZWJS_TOO_OLD' | 'ZWJS_ERROR';

/** Why reading from the Z-Wave JS server failed, in words for the person setting it up. */
export class ZWaveJsServerError extends Error {
  constructor(
    readonly code: ZWaveJsServerErrorCode,
    message: string
  ) {
    super(message);
  }
}

/** The first API schema with `controller.get_provisioning_entries`. */
export const ZWAVE_JS_SERVER_MIN_SCHEMA = 11;
/**
 * The newest API schema PairBasket asks for: the one its answers were checked against (Z-Wave JS
 * UI 11.27.3, server 3.13.0). Raise it only after checking a newer one's answers.
 */
export const ZWAVE_JS_SERVER_MAX_SCHEMA = 53;

/**
 * The only commands sent once connected. The server has no login, so anyone who reaches it may
 * change the Z-Wave network: PairBasket only ever reads.
 */
const READ_COMMANDS = new Set(['controller.get_provisioning_entries']);

const DEFAULT_TIMEOUT_MS = 10_000;

/** The most one message may be: a SmartStart list is small, so this is plenty. */
const MAX_MESSAGE_CHARS = 4 * 1024 * 1024;

/**
 * Every failure before the far end shows it's a Z-Wave JS server (by sending its version):
 * refused, silent, closed, or something else answering. One answer for all, so the address field
 * can't be used to learn what's listening on other hosts and ports the server can reach. Z-Wave JS
 * UI doesn't start the server until its controller is ready, so that's a reason here too.
 */
const NOT_REACHED =
  'Couldn’t reach a Z-Wave JS server at that address. Check the address, that the WS Server is on in Z-Wave JS UI, and that Z-Wave JS UI shows the controller as ready.';

/**
 * The close code for "try again later": the server's answer when its driver isn't ready yet. The
 * one failure before the version that gets its own message: it's distinctive, and it's worth
 * telling. Z-Wave JS UI doesn't send it (it starts the server only once ready).
 */
const TRY_AGAIN_LATER = 1013;

/** A message from the Z-Wave JS server (the fields used). */
interface ServerMessage {
  type?: string;
  messageId?: unknown;
  success?: boolean;
  result?: unknown;
  errorCode?: unknown;
  message?: unknown;
  serverVersion?: unknown;
  driverVersion?: unknown;
  minSchemaVersion?: unknown;
  maxSchemaVersion?: unknown;
}

type Call = <R>(command: string, args?: Record<string, unknown>) => Promise<R>;

/**
 * Connects to the Z-Wave JS server, agrees on an API schema, runs `work` with a way to send read
 * commands, and closes. Everything, connecting included, has one time limit. No connection is
 * kept open: each read makes its own.
 */
export function withZWaveJsServer<T>(
  url: string,
  work: (session: { serverVersion: string; driverVersion: string; schemaVersion: number; call: Call }) => Promise<T>,
  options: { webSocket?: WebSocketFactory; timeoutMs?: number } = {}
): Promise<T> {
  const open = options.webSocket ?? nodeWebSocket;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<T>((resolve, reject) => {
    let socket: WebSocketLike;
    let settled = false;
    // Set once the far end sends its version: from then on, failures can say more.
    let isZWaveJs = false;
    let started = false;
    let nextId = 1;
    let versions = { serverVersion: '', driverVersion: '' };
    const pending = new Map<string, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();

    const finish = (err: Error | null, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const p of pending.values()) p.reject(err ?? new ZWaveJsServerError('ZWJS_ERROR', 'Closed.'));
      pending.clear();
      try {
        socket?.close();
      } catch {
        // Already closed.
      }
      if (err) reject(err);
      else resolve(value as T);
    };

    /** A failure: `known` once it's a Z-Wave JS server, else the one answer for every address. */
    const fail = (code: ZWaveJsServerErrorCode, known: string) =>
      finish(isZWaveJs ? new ZWaveJsServerError(code, known) : new ZWaveJsServerError('ZWJS_UNREACHABLE', NOT_REACHED));

    const timer = setTimeout(
      () => fail('ZWJS_TIMEOUT', `The Z-Wave JS server didn’t answer within ${Math.round(timeoutMs / 1000)} seconds.`),
      timeoutMs
    );

    try {
      socket = open(url);
    } catch {
      fail('ZWJS_UNREACHABLE', NOT_REACHED);
      return;
    }

    const send = (message: Record<string, unknown>) => {
      try {
        socket.send(JSON.stringify(message));
      } catch {
        fail('ZWJS_UNREACHABLE', 'The connection to the Z-Wave JS server failed.');
      }
    };

    /** Sends a command, read-only or the handshake's, and waits for its result. */
    const command = <R>(name: string, args: Record<string, unknown> = {}) =>
      new Promise<R>((res, rej) => {
        if (settled) return rej(new ZWaveJsServerError('ZWJS_ERROR', 'Closed.'));
        const messageId = `pairbasket-${nextId++}`;
        pending.set(messageId, { resolve: res as (value: unknown) => void, reject: rej });
        send({ ...args, messageId, command: name });
      });

    const call: Call = (name, args) =>
      READ_COMMANDS.has(name)
        ? command(name, args)
        : Promise.reject(new ZWaveJsServerError('ZWJS_ERROR', `PairBasket doesn’t send ${name}.`));

    /** Agrees on a schema: `initialize`, or `set_api_schema` on a server too old for that. */
    const handshake = async (schemaVersion: number) => {
      try {
        await command('initialize', { schemaVersion });
      } catch (err) {
        if (!(err instanceof UnknownCommandError)) throw err;
        await command('set_api_schema', { schemaVersion });
      }
    };

    const onVersion = (message: ServerMessage) => {
      if (isZWaveJs) return;
      const max = message.maxSchemaVersion;
      const min = typeof message.minSchemaVersion === 'number' ? message.minSchemaVersion : 0;
      if (typeof max !== 'number') return fail('ZWJS_ERROR', '');
      isZWaveJs = true;
      versions = {
        serverVersion: String(message.serverVersion ?? ''),
        driverVersion: String(message.driverVersion ?? ''),
      };
      const schemaVersion = Math.min(max, ZWAVE_JS_SERVER_MAX_SCHEMA);
      if (schemaVersion < ZWAVE_JS_SERVER_MIN_SCHEMA) {
        return fail(
          'ZWJS_TOO_OLD',
          `This Z-Wave JS server (${versions.serverVersion || 'unknown version'}) is too old to share its SmartStart list. Update Z-Wave JS UI, then try again.`
        );
      }
      if (schemaVersion < min) {
        return fail(
          'ZWJS_ERROR',
          `This Z-Wave JS server (${versions.serverVersion || 'unknown version'}) needs a newer PairBasket to read its SmartStart list. Update PairBasket, then try again.`
        );
      }
      handshake(schemaVersion)
        .then(() => {
          started = true;
          return work({ ...versions, schemaVersion, call });
        })
        .then(
          (value) => finish(null, value),
          (err: unknown) =>
            finish(
              err instanceof ZWaveJsServerError
                ? err
                : new ZWaveJsServerError('ZWJS_ERROR', 'The Z-Wave JS server answered oddly.')
            )
        );
    };

    const onResult = (message: ServerMessage) => {
      const id = typeof message.messageId === 'string' ? message.messageId : undefined;
      const waiting = id === undefined ? undefined : pending.get(id);
      if (!waiting) return;
      pending.delete(id!);
      if (message.success) return waiting.resolve(message.result);
      const code = typeof message.errorCode === 'string' ? message.errorCode : '';
      if (code === 'unknown_command' && !started) return waiting.reject(new UnknownCommandError());
      const reason =
        typeof message.message === 'string' && message.message ? message.message : code || 'no reason given';
      waiting.reject(new ZWaveJsServerError('ZWJS_ERROR', `Z-Wave JS couldn’t do that: ${reason.slice(0, 200)}.`));
    };

    socket.addEventListener('message', (event) => {
      const data = String(event.data);
      if (data.length > MAX_MESSAGE_CHARS)
        return fail('ZWJS_ERROR', 'The Z-Wave JS server sent more than PairBasket reads.');
      let message: unknown;
      try {
        message = JSON.parse(data);
      } catch {
        return fail('ZWJS_ERROR', 'The Z-Wave JS server answered in a way PairBasket doesn’t understand.');
      }
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        return fail('ZWJS_ERROR', 'The Z-Wave JS server answered in a way PairBasket doesn’t understand.');
      }
      const m = message as ServerMessage;
      if (m.type === 'version') return onVersion(m);
      // Anything else first isn't a Z-Wave JS server.
      if (!isZWaveJs) return fail('ZWJS_ERROR', '');
      if (m.type === 'result') return onResult(m);
      // Events, and anything new, aren't needed.
    });
    socket.addEventListener('error', () => fail('ZWJS_UNREACHABLE', 'The connection to the Z-Wave JS server failed.'));
    socket.addEventListener('close', (event) => {
      if (event?.code === TRY_AGAIN_LATER) {
        return finish(new ZWaveJsServerError('ZWJS_NOT_READY', 'Z-Wave JS is still starting. Try again in a minute.'));
      }
      fail('ZWJS_UNREACHABLE', 'The Z-Wave JS server closed the connection.');
    });
  });
}

/** The server doesn't know a handshake command: an older one, to be asked the older way. */
class UnknownCommandError extends Error {}

/** The longest DSK string passed on: the import refuses longer ones. */
const MAX_DSK_CHARS = 100;

/** A string with something in it, trimmed; undefined otherwise. Z-Wave JS UI sends `""` for none. */
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/**
 * A raw provisioning entry, as the file import takes it: entries without a DSK left out, a name
 * and location when set, and a manufacturer and label only if the server sends them as text
 * (Z-Wave JS UI doesn't). Everything else, numeric product ids included, is dropped.
 */
export function toZWaveJsUiEntry(raw: unknown): ZWaveJsUiEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.dsk !== 'string' || !entry.dsk.trim() || entry.dsk.length > MAX_DSK_CHARS) return null;
  const out: ZWaveJsUiEntry = { dsk: entry.dsk.trim() };
  for (const key of ['name', 'location', 'manufacturer', 'label'] as const) {
    const value = text(entry[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * The server's versions and its SmartStart list, in the file import's shape. Only read commands
 * are sent: nothing on the Z-Wave network changes.
 */
export async function readZWaveJsServerEntries(
  url: string,
  options: { webSocket?: WebSocketFactory; timeoutMs?: number } = {}
): Promise<{ serverVersion: string; driverVersion: string; entries: ZWaveJsUiEntry[] }> {
  return withZWaveJsServer(
    url,
    async ({ serverVersion, driverVersion, call }) => {
      const result = await call<{ entries?: unknown } | null>('controller.get_provisioning_entries');
      if (!result || !Array.isArray(result.entries)) {
        throw new ZWaveJsServerError(
          'ZWJS_ERROR',
          'The Z-Wave JS server’s SmartStart list wasn’t in the expected shape.'
        );
      }
      const entries = result.entries.map(toZWaveJsUiEntry).filter((e): e is ZWaveJsUiEntry => e !== null);
      if (entries.length > MAX_ZWAVE_JS_UI_ENTRIES) {
        throw new ZWaveJsServerError(
          'ZWJS_ERROR',
          'The Z-Wave JS server’s SmartStart list has more entries than PairBasket reads at once.'
        );
      }
      return { serverVersion, driverVersion, entries };
    },
    options
  );
}

/**
 * The saved address, in the `settings` table (`zwjs_url`). It isn't a secret (the server has no
 * login), so like Home Assistant's address it's left in the database copy in a backup.
 */
export class ZWaveJsServerSettings {
  constructor(private readonly sqlite: Database.Database) {}

  read(): string | null {
    const row = this.sqlite.prepare("SELECT value FROM settings WHERE key = 'zwjs_url'").get() as
      { value: string } | undefined;
    return row?.value || null;
  }

  status(): { url: string | null } {
    return { url: this.read() };
  }

  save(url: string): void {
    this.sqlite.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('zwjs_url', ?)").run(url);
  }

  clear(): void {
    this.sqlite.prepare("DELETE FROM settings WHERE key = 'zwjs_url'").run();
  }
}
