import type { HomeAssistantDevice, HomeAssistantSmartStart } from '@pairbasket/shared';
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

/** An entry of Z-Wave JS's SmartStart list, as Home Assistant sends it (the fields used). */
interface ProvisioningEntry {
  dsk?: unknown;
  /** Home Assistant's device, once the device has joined the network. */
  device_id?: unknown;
}

/** A Z-Wave DSK: 8 groups of 5 digits. */
const DSK = /^\d{5}(-\d{5}){7}$/;

interface RegistryArea {
  area_id: string;
  name: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** The most one message from Home Assistant may be: a registry of thousands of devices fits. */
const MAX_MESSAGE_CHARS = 32 * 1024 * 1024;

/**
 * Every failure before the far end shows it's Home Assistant (by asking for a token): refused,
 * silent, closed, or something else answering. One answer for all, so the address field can't
 * be used to learn what's listening on other hosts and ports the server can reach.
 */
const NOT_REACHED =
  'Couldn’t reach Home Assistant at that address. Check the address, and that Home Assistant is running.';

/** `http://ha.local:8123` → `ws://ha.local:8123/api/websocket`. */
export const webSocketUrl = (url: string) => `${url.replace(/^http/, 'ws')}/api/websocket`;

/**
 * Connects to Home Assistant's WebSocket API, signs in with the token, runs `work` with a way
 * to send commands, and closes. Everything, connecting included, has one time limit. There's
 * no connection kept open: each request to PairBasket that needs Home Assistant makes its own.
 */
export function withHomeAssistant<T>(
  connection: HomeAssistantConnectionSettings,
  work: (session: {
    version: string;
    call: <R>(type: string, params?: Record<string, unknown>) => Promise<R>;
  }) => Promise<T>,
  options: { webSocket?: WebSocketFactory; timeoutMs?: number } = {}
): Promise<T> {
  const open: WebSocketFactory = options.webSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<T>((resolve, reject) => {
    let socket: WebSocketLike;
    let settled = false;
    let authed = false;
    // Set once the far end asks for a token: from then on, failures can say more.
    let isHomeAssistant = false;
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

    /** A failure: `known` once it's Home Assistant, else the one answer for every address. */
    const fail = (code: HomeAssistantErrorCode, known: string) =>
      finish(
        isHomeAssistant ? new HomeAssistantError(code, known) : new HomeAssistantError('HA_UNREACHABLE', NOT_REACHED)
      );

    const timer = setTimeout(
      () => fail('HA_TIMEOUT', `Home Assistant didn’t answer within ${Math.round(timeoutMs / 1000)} seconds.`),
      timeoutMs
    );

    try {
      socket = open(webSocketUrl(connection.url));
    } catch {
      fail('HA_UNREACHABLE', NOT_REACHED);
      return;
    }

    const send = (message: Record<string, unknown>) => {
      try {
        socket.send(JSON.stringify(message));
      } catch {
        fail('HA_UNREACHABLE', 'The connection to Home Assistant failed.');
      }
    };
    const call = <R>(type: string, params: Record<string, unknown> = {}) =>
      new Promise<R>((res, rej) => {
        if (settled) return rej(new HomeAssistantError('HA_ERROR', 'Closed.'));
        const id = nextId++;
        pending.set(id, { resolve: res as (value: unknown) => void, reject: rej });
        send({ ...params, id, type });
      });

    const handle = (message: HomeAssistantMessage) => {
      switch (message.type) {
        case 'auth_required':
          isHomeAssistant = true;
          send({ type: 'auth', access_token: connection.token });
          return;
        case 'auth_invalid':
          if (!isHomeAssistant) return fail('HA_ERROR', '');
          finish(
            new HomeAssistantError(
              'HA_AUTH_FAILED',
              'Home Assistant refused the token. Make a new long-lived access token and paste it again.'
            )
          );
          return;
        case 'auth_ok':
          if (!isHomeAssistant) return fail('HA_ERROR', '');
          if (authed) return;
          authed = true;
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
                `Home Assistant couldn’t do that: ${String(message.error?.message ?? 'no reason given').slice(0, 200)}.`
              )
            );
          return;
        }
      }
    };

    socket.addEventListener('message', (event) => {
      const data = String(event.data);
      if (data.length > MAX_MESSAGE_CHARS) return fail('HA_ERROR', 'Home Assistant sent more than PairBasket reads.');
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        fail('HA_ERROR', 'Home Assistant answered in a way PairBasket doesn’t understand.');
        return;
      }
      for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
        if (message && typeof message === 'object') handle(message as HomeAssistantMessage);
      }
    });
    socket.addEventListener('error', () => fail('HA_UNREACHABLE', 'The connection to Home Assistant failed.'));
    socket.addEventListener('close', () => fail('HA_UNREACHABLE', 'Home Assistant closed the connection.'));
  });
}

type Call = <R>(type: string, params?: Record<string, unknown>) => Promise<R>;

/**
 * The DSKs on Z-Wave JS's SmartStart lists, by the Home Assistant device each belongs to. Home
 * Assistant's device registry has no pairing codes; this list is the one place it keeps any, for
 * the devices added by scanning their QR code. Only an administrator's token may read it. Entries
 * for devices that haven't joined yet have no device, and are left out.
 */
async function readSmartStart(call: Call): Promise<{ smartStart: HomeAssistantSmartStart; dsks: Map<string, string> }> {
  const dsks = new Map<string, string>();
  try {
    const user = await call<{ is_admin?: boolean }>('auth/current_user');
    if (!user?.is_admin) return { smartStart: { status: 'notAdmin', codes: 0 }, dsks };
    const entries = await call<{ entry_id: string; state?: string }[]>('config_entries/get', { domain: 'zwave_js' });
    for (const entry of (entries ?? []).filter((e) => e.state === 'loaded')) {
      const list = await call<ProvisioningEntry[]>('zwave_js/get_provisioning_entries', { entry_id: entry.entry_id });
      for (const p of list ?? []) {
        if (typeof p.device_id === 'string' && typeof p.dsk === 'string' && DSK.test(p.dsk))
          dsks.set(p.device_id, p.dsk);
      }
    }
    return { smartStart: { status: 'read', codes: dsks.size }, dsks };
  } catch {
    return { smartStart: { status: 'failed', codes: 0 }, dsks: new Map() };
  }
}

const KNOWN_INTEGRATIONS = new Set(['matter', 'zwave_js', 'homekit_controller']);

function integrationNames(identifiers?: [string, string][]): string[] {
  return (identifiers ?? []).map((pair) => pair?.[0]?.split(':')[0] || '').filter(Boolean);
}

/**
 * Home Assistant's version and its devices, with their area names, and the DSK Z-Wave JS's
 * SmartStart list has for each Z-Wave device on it. Service entries and disabled devices left
 * out. When the SmartStart list can't be read, the devices come without codes, and `smartStart`
 * says why.
 */
export async function readHomeAssistantDevices(
  connection: HomeAssistantConnectionSettings,
  options: { webSocket?: WebSocketFactory; timeoutMs?: number; includeSmartStart?: boolean } = {}
): Promise<{ version: string; devices: HomeAssistantDevice[]; smartStart: HomeAssistantSmartStart }> {
  return withHomeAssistant(
    connection,
    async ({ version, call }) => {
      const [devices, areas] = await Promise.all([
        call<RegistryDevice[]>('config/device_registry/list'),
        call<RegistryArea[]>('config/area_registry/list'),
      ]);
      const areaNames = new Map((areas ?? []).map((a) => [a.area_id, a.name]));
      const liveDevices = (devices ?? []).filter((d) => d.entry_type !== 'service' && !d.disabled_by);
      const shown = liveDevices.map((d) => {
        const names = integrationNames(d.identifiers);
        return {
          id: d.id,
          name: d.name_by_user || d.name || '',
          manufacturer: d.manufacturer || null,
          model: d.model || null,
          serialNumber: d.serial_number || null,
          area: (d.area_id && areaNames.get(d.area_id)) || null,
          // `homekit_controller:accessory-id` is HomeKit's: the integration is before the colon.
          integration: names.find((n) => KNOWN_INTEGRATIONS.has(n)) ?? names[0] ?? null,
        };
      });
      const hasZWave = liveDevices.some((d) => integrationNames(d.identifiers).includes('zwave_js'));
      if (options.includeSmartStart === false || !hasZWave) {
        return { version, devices: shown, smartStart: { status: 'noZWave', codes: 0 } };
      }
      const { smartStart, dsks } = await readSmartStart(call);
      return {
        version,
        devices: shown.map((d) => (dsks.has(d.id) ? { ...d, zwaveDsk: dsks.get(d.id)! } : d)),
        smartStart,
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

/**
 * Limits connections out to Home Assistant: a few at once, and so many a minute. Each takes up
 * to the time limit, and the address can be any the server reaches, so this keeps the
 * connection test from being run in bulk.
 */
export class ConnectionLimiter {
  private active = 0;
  private readonly started: number[] = [];

  constructor(
    private readonly limits: { concurrent: number; perMinute: number } = { concurrent: 2, perMinute: 20 },
    private readonly now: () => number = Date.now
  ) {}

  /** A slot to connect, with the function that gives it back; null when the limit is reached. */
  acquire(): (() => void) | null {
    const now = this.now();
    while (this.started.length && this.started[0]! <= now - 60_000) this.started.shift();
    if (this.active >= this.limits.concurrent || this.started.length >= this.limits.perMinute) return null;
    this.active++;
    this.started.push(now);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
    };
  }
}
