import type { HomeAssistantDevice } from '@pairbasket/shared';
import type Database from 'better-sqlite3';

/** What the client needs of a WebSocket: Node's built-in one, or a fake in tests. */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}
export type WebSocketFactory = (url: string) => WebSocketLike;

export type HomeAssistantErrorCode = 'HA_UNREACHABLE' | 'HA_AUTH_FAILED' | 'HA_TIMEOUT' | 'HA_ERROR';

/** Why talking to Home Assistant failed, in words for the person setting it up. */
export class HomeAssistantError extends Error {
  constructor(
    readonly code: HomeAssistantErrorCode,
    message: string
  ) {
    super(message);
  }
}

export interface HomeAssistantConnectionSettings {
  url: string;
  token: string;
}

/** A device in Home Assistant's registry, as its WebSocket API sends it (the fields used). */
interface RegistryDevice {
  id: string;
  name: string | null;
  name_by_user: string | null;
  manufacturer: string | null;
  model: string | null;
  serial_number?: string | null;
  area_id: string | null;
  entry_type: string | null;
  disabled_by: string | null;
  identifiers?: [string, string][];
}

/** A message from Home Assistant's WebSocket API (the fields used). */
interface HomeAssistantMessage {
  type?: string;
  id?: number;
  ha_version?: string;
  success?: boolean;
  result?: unknown;
  error?: { message?: string };
}

interface RegistryArea {
  area_id: string;
  name: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** `http://ha.local:8123` → `ws://ha.local:8123/api/websocket`. */
export const webSocketUrl = (url: string) => `${url.replace(/^http/, 'ws')}/api/websocket`;

/**
 * Connects to Home Assistant's WebSocket API, signs in with the token, runs `work` with a way
 * to send commands, and closes. Everything, connecting included, has one time limit. There's
 * no connection kept open: each request to PairBasket that needs Home Assistant makes its own.
 */
export function withHomeAssistant<T>(
  connection: HomeAssistantConnectionSettings,
  work: (session: { version: string; call: <R>(type: string) => Promise<R> }) => Promise<T>,
  options: { webSocket?: WebSocketFactory; timeoutMs?: number } = {}
): Promise<T> {
  const open: WebSocketFactory = options.webSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<T>((resolve, reject) => {
    let socket: WebSocketLike;
    let settled = false;
    let nextId = 1;
    const pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();

    const finish = (err: Error | null, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const p of pending.values()) p.reject(err ?? new HomeAssistantError('HA_ERROR', 'Closed.'));
      pending.clear();
      try {
        socket?.close();
      } catch {
        // Already closed.
      }
      if (err) reject(err);
      else resolve(value as T);
    };

    const timer = setTimeout(
      () =>
        finish(
          new HomeAssistantError(
            'HA_TIMEOUT',
            `Home Assistant didn’t answer within ${Math.round(timeoutMs / 1000)} seconds. Check the address.`
          )
        ),
      timeoutMs
    );

    try {
      socket = open(webSocketUrl(connection.url));
    } catch {
      finish(new HomeAssistantError('HA_UNREACHABLE', 'That address can’t be connected to.'));
      return;
    }

    const send = (message: Record<string, unknown>) => socket.send(JSON.stringify(message));
    const call = <R>(type: string) =>
      new Promise<R>((res, rej) => {
        if (settled) return rej(new HomeAssistantError('HA_ERROR', 'Closed.'));
        const id = nextId++;
        pending.set(id, { resolve: res as (value: unknown) => void, reject: rej });
        send({ id, type });
      });

    const handle = (message: HomeAssistantMessage) => {
      switch (message.type) {
        case 'auth_required':
          send({ type: 'auth', access_token: connection.token });
          return;
        case 'auth_invalid':
          finish(
            new HomeAssistantError(
              'HA_AUTH_FAILED',
              'Home Assistant refused the token. Make a new long-lived access token and paste it again.'
            )
          );
          return;
        case 'auth_ok':
          work({ version: String(message.ha_version ?? ''), call }).then(
            (value) => finish(null, value),
            (err: unknown) =>
              finish(err instanceof Error ? err : new HomeAssistantError('HA_ERROR', 'Home Assistant answered oddly.'))
          );
          return;
        case 'result': {
          const waiting = message.id === undefined ? undefined : pending.get(message.id);
          if (!waiting) return;
          pending.delete(message.id!);
          if (message.success) waiting.resolve(message.result);
          else
            waiting.reject(
              new HomeAssistantError(
                'HA_ERROR',
                `Home Assistant couldn’t do that: ${message.error?.message ?? 'no reason given'}.`
              )
            );
          return;
        }
      }
    };

    socket.addEventListener('message', (event) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.data));
      } catch {
        finish(new HomeAssistantError('HA_ERROR', 'That address answered, but not like Home Assistant.'));
        return;
      }
      for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
        if (message && typeof message === 'object') handle(message as HomeAssistantMessage);
      }
    });
    socket.addEventListener('error', () =>
      finish(new HomeAssistantError('HA_UNREACHABLE', 'Couldn’t connect to Home Assistant at that address.'))
    );
    socket.addEventListener('close', () =>
      finish(new HomeAssistantError('HA_UNREACHABLE', 'Home Assistant closed the connection.'))
    );
  });
}

/** Home Assistant's version and its devices, with their area names. Service entries and disabled devices left out. */
export async function readHomeAssistantDevices(
  connection: HomeAssistantConnectionSettings,
  options: { webSocket?: WebSocketFactory; timeoutMs?: number } = {}
): Promise<{ version: string; devices: HomeAssistantDevice[] }> {
  return withHomeAssistant(
    connection,
    async ({ version, call }) => {
      const [devices, areas] = await Promise.all([
        call<RegistryDevice[]>('config/device_registry/list'),
        call<RegistryArea[]>('config/area_registry/list'),
      ]);
      const areaNames = new Map((areas ?? []).map((a) => [a.area_id, a.name]));
      return {
        version,
        devices: (devices ?? [])
          .filter((d) => d.entry_type !== 'service' && !d.disabled_by)
          .map((d) => ({
            id: d.id,
            name: d.name_by_user || d.name || '',
            manufacturer: d.manufacturer || null,
            model: d.model || null,
            serialNumber: d.serial_number || null,
            area: (d.area_id && areaNames.get(d.area_id)) || null,
            // `homekit_controller:accessory-id` is HomeKit's: the integration is before the colon.
            integration: d.identifiers?.[0]?.[0]?.split(':')[0] || null,
          })),
      };
    },
    options
  );
}

/**
 * The saved connection, in the `settings` table (`ha_url`, `ha_token`), and the Home Assistant
 * devices set aside on the matching screen (`ha_ignored`, a JSON list of ids). The token stays on
 * the server: the JSON backups, vault.json and the phone sync don't carry the settings table, the
 * database copy in a backup has it taken out, and the API only says whether one is saved. The
 * ignore list is in the JSON backups and exports (`homeAssistantIgnored`), and outlasts Disconnect.
 */
export class HomeAssistantSettings {
  constructor(private readonly sqlite: Database.Database) {}

  private get(key: string): string | null {
    const row = this.sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value || null;
  }

  read(): { url: string | null; token: string | null } {
    return { url: this.get('ha_url'), token: this.get('ha_token') };
  }

  /** Where it connects, whether a token is saved, and what's ignored: what the settings answer shows. */
  status(): { url: string | null; hasToken: boolean; ignored: string[] } {
    const { url, token } = this.read();
    return { url, hasToken: token !== null, ignored: this.ignored() };
  }

  /** The ids of the Home Assistant devices set aside, sorted. */
  ignored(): string[] {
    try {
      const ids: unknown = JSON.parse(this.get('ha_ignored') ?? '[]');
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string').sort() : [];
    } catch {
      return [];
    }
  }

  /** Sets devices aside and takes others back, in one go; returns the list as it now is. */
  updateIgnored(add: readonly string[], remove: readonly string[]): string[] {
    return this.sqlite.transaction(() => {
      const ids = new Set(this.ignored());
      for (const id of add) ids.add(id);
      for (const id of remove) ids.delete(id);
      const list = [...ids].sort();
      if (list.length) {
        this.sqlite
          .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ha_ignored', ?)")
          .run(JSON.stringify(list));
      } else {
        this.sqlite.prepare("DELETE FROM settings WHERE key = 'ha_ignored'").run();
      }
      return list;
    })();
  }

  /** The saved connection, or null when it isn't set up. */
  connection(): HomeAssistantConnectionSettings | null {
    const { url, token } = this.read();
    return url && token ? { url, token } : null;
  }

  save(url: string, token: string): void {
    const put = this.sqlite.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    this.sqlite.transaction(() => {
      put.run('ha_url', url);
      put.run('ha_token', token);
    })();
  }

  clear(): void {
    this.sqlite.prepare("DELETE FROM settings WHERE key IN ('ha_url', 'ha_token')").run();
  }
}
