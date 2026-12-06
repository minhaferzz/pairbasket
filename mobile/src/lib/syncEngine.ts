import type {
  Device,
  DeviceFields,
  DeviceRecord,
  PullResponse,
  SqlDb,
  SyncOp,
  SyncOpResult,
  SyncRecord,
  Tombstone,
  VaultStore,
} from '@pairbasket/shared';
import { SYNC_PUSH_MAX_OPS } from '@pairbasket/shared';

/**
 * Syncs the phone's vault with a PairBasket server.
 *
 * Every change made on the phone is saved here first and recorded as an operation
 * (pending_ops), with only the fields it touched. A sync pushes those in order, applies what
 * the server answered (merges, deletions, refusals), then pulls everything changed on the
 * server since the last sync and writes it straight into the phone's tables. The server
 * orders changes, never the phone's clock.
 */

/** An operation before it's recorded: the op id is added on recording. */
export type NewOp = SyncOp extends infer T ? (T extends SyncOp ? Omit<T, 'opId'> : never) : never;

export interface SyncTransport {
  push(request: { clientId: string; ops: SyncOp[] }, dryRun?: boolean): Promise<{ results: SyncOpResult[] }>;
  pull(since: number, limit: number): Promise<PullResponse>;
}

export interface SyncSummary {
  pushed: number;
  pulled: number;
  /** Changes the server refused, in words, for Settings. The server's version wins. */
  refused: string[];
}

/** What connecting a server with data on both sides would do, from a dry run. */
export interface MergePreview {
  /** Devices on this phone the server doesn't have. */
  added: number;
  /** Devices on this phone the server already has: the same device, or the same code (combined). */
  combined: number;
  /** Devices on this phone the server refused. */
  refused: number;
}

const PUSH_BATCH = 200;
const PULL_PAGE = 500;

type KindTable = { kind: 'device' | 'area' | 'category' | 'tag'; table: string };
const TABLES: KindTable[] = [
  { kind: 'device', table: 'devices' },
  { kind: 'area', table: 'areas' },
  { kind: 'category', table: 'categories' },
  { kind: 'tag', table: 'tags' },
];

/** The device fields an op carries, read from the device as saved. */
/**
 * Whether the phone's vault holds anything of its own to send when it connects: devices
 * (Trash included), areas or tags. Categories don't count: every vault starts with the same
 * ones.
 */
export function hasVaultData(store: Pick<VaultStore, 'listDevices' | 'listTrash' | 'listAreas' | 'listTags'>): boolean {
  return store.listDevices().length + store.listTrash().length + store.listAreas().length + store.listTags().length > 0;
}

export function deviceFields(d: Device, keys: readonly (keyof DeviceFields)[]): DeviceFields {
  const out: DeviceFields = {};
  for (const key of keys) {
    if (key === 'codes') {
      out.codes = d.codes.map((c) => ({ protocol: c.protocol, qrPayload: c.qrPayload, manualCode: c.manualCode }));
    } else if (key === 'tagIds') {
      out.tagIds = d.tags.map((t) => t.id);
    } else if (key === 'external') {
      // Every id it has, to set on the server; an edit sends its own changes instead.
      out.external = d.external.map((e) => ({ source: e.source, id: e.id }));
    } else {
      Object.assign(out, { [key]: d[key] });
    }
  }
  return out;
}

export const ALL_DEVICE_FIELDS = [
  'name',
  'codes',
  'tagIds',
  'categoryId',
  'areaId',
  'locationDetail',
  'manufacturer',
  'model',
  'serialNumber',
  'status',
  'isFavorite',
  'notes',
  'purchaseDate',
  'external',
] as const satisfies readonly (keyof DeviceFields)[];

export class SyncEngine {
  constructor(
    private readonly db: SqlDb,
    /** Runs SQL outside a transaction (foreign-key switches). */
    private readonly exec: (sql: string) => void,
    private readonly newId: () => string,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  // ---------------------------------------------------------------- state

  private getState(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', key)?.value ?? null;
  }

  private setState(key: string, value: string | null): void {
    if (value === null) this.db.run('DELETE FROM sync_state WHERE key = ?', key);
    else this.db.run('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)', key, value);
  }

  /** The server's seq this phone has caught up to, or null before the first sync. */
  cursor(): number | null {
    const value = this.getState('cursor');
    return value === null ? null : Number(value);
  }

  /** This installation's id, made once: with each op id, what makes a retried push safe. */
  clientId(): string {
    let id = this.getState('client_id');
    if (!id) {
      id = this.newId();
      this.setState('client_id', id);
    }
    return id;
  }

  /** Whether changes are being recorded for a server. */
  get recording(): boolean {
    return this.getState('recording') === '1';
  }

  /** The id of the server's vault this phone syncs with (from its meta), once known. */
  get vaultId(): string | null {
    return this.getState('vault_id');
  }

  set vaultId(id: string | null) {
    this.setState('vault_id', id || null);
  }

  /** What the server can do (its meta's `features`), as of the last sync; null until known. */
  get serverFeatures(): string[] | null {
    const value = this.getState('server_features');
    return value === null ? null : (JSON.parse(value) as string[]);
  }

  set serverFeatures(features: readonly string[] | null) {
    this.setState('server_features', features ? JSON.stringify(features) : null);
  }

  /** Starts recording changes (a server was connected). */
  start(): void {
    this.setState('recording', '1');
  }

  /** Stop syncing: forget the server's cursor and unsent changes. The vault stays. */
  stop(): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM pending_ops');
      this.setState('cursor', null);
      this.setState('recording', null);
      this.setState('vault_id', null);
      this.setState('server_features', null);
    });
  }

  pendingCount(): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM pending_ops')?.n ?? 0;
  }

  // ---------------------------------------------------------------- recording

  /** Records changes to send. Does nothing while no server is connected. */
  record(ops: NewOp[]): void {
    if (!this.recording || ops.length === 0) return;
    this.db.transaction(() => {
      for (const op of ops) {
        this.db.run(
          'INSERT INTO pending_ops (op_id, kind, record_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
          this.newId(),
          op.kind,
          op.id,
          JSON.stringify(op),
          this.now()
        );
      }
    });
  }

  private pending(limit: number): SyncOp[] {
    return this.db
      .all<{ op_id: string; body: string }>('SELECT op_id, body FROM pending_ops ORDER BY seq LIMIT ?', limit)
      .map((r) => ({ ...(JSON.parse(r.body) as NewOp), opId: r.op_id }) as SyncOp);
  }

  /** Every record on the phone as operations: for the first sync with a server that has data. */
  wholeVaultOps(store: VaultStore): NewOp[] {
    const ops: NewOp[] = [];
    for (const a of store.listAreas()) {
      ops.push({
        kind: 'area',
        op: 'upsert',
        id: a.id,
        fields: { name: a.name, floor: a.floor ?? null, icon: a.icon ?? null, sortOrder: a.sortOrder },
      });
    }
    for (const c of store.listCategories()) {
      ops.push({
        kind: 'category',
        op: 'upsert',
        id: c.id,
        fields: { name: c.name, icon: c.icon ?? null, color: c.color ?? null },
      });
    }
    for (const t of store.listTags()) ops.push({ kind: 'tag', op: 'upsert', id: t.id, fields: { name: t.name } });
    for (const d of [...store.listDevices(), ...store.listTrash()]) {
      ops.push({ kind: 'device', op: 'upsert', id: d.id, fields: deviceFields(d, ALL_DEVICE_FIELDS) });
      if (d.deletedAt) ops.push({ kind: 'device', op: 'delete', id: d.id });
    }
    return ops;
  }

  /** A dry run of sending the whole vault: what connecting would do to the devices. */
  async previewMerge(store: VaultStore, transport: SyncTransport): Promise<MergePreview> {
    const preview: MergePreview = { added: 0, combined: 0, refused: 0 };
    for (const chunk of previewChunks(this.wholeVaultOps(store))) {
      const ops = chunk.map((op, i) => ({ ...op, opId: `preview-${i}` }) as SyncOp);
      const { results } = await transport.push({ clientId: this.clientId(), ops }, true);
      if (results.length !== ops.length) {
        throw new Error('The server returned an unexpected sync response.');
      }
      results.forEach((r, i) => {
        const op = ops[i]!;
        if (op.kind !== 'device' || op.op !== 'upsert') return;
        if (r.status === 'applied' && r.created) preview.added++;
        else if (r.status === 'applied' || r.status === 'merged') preview.combined++;
        else if (r.status === 'invalid') preview.refused++;
      });
    }
    return preview;
  }

  /** Connects: records the whole vault (when the phone has data) and starts recording. */
  begin(store: VaultStore, sendWholeVault: boolean): void {
    this.db.transaction(() => {
      this.setState('cursor', null);
      this.start();
      if (sendWholeVault) this.record(this.wholeVaultOps(store));
    });
  }

  // ---------------------------------------------------------------- sync

  /**
   * Pushes what's waiting, then pulls what changed. Throws when the server can't be reached
   * (what was pushed before that stays pushed). `full` pulls everything, as after a restore.
   */
  async run(transport: SyncTransport, options: { full?: boolean } = {}): Promise<SyncSummary> {
    const summary: SyncSummary = { pushed: 0, pulled: 0, refused: [] };
    let full = options.full ?? false;
    // Records the server refused: a full pull must not take them for deleted.
    const keep = new Set<string>();

    // Push, a batch at a time. The server maps merged ids within one push; between batches
    // the ops still waiting are rewritten here.
    for (;;) {
      const ops = this.pending(PUSH_BATCH);
      if (ops.length === 0) break;
      const { results } = await transport.push({ clientId: this.clientId(), ops });
      this.applyResults(ops, results, summary, keep);
      if (summary.refused.length) full = true;
    }

    // Pull. A refused change means the phone holds something the server doesn't: a full pull
    // puts the server's version back.
    let since = full || this.cursor() === null ? 0 : this.cursor()!;
    // A pull from 0 is everything the server has: what it didn't send is gone there.
    let everything = since === 0;
    let resetDone = false;
    const seen = new Set<string>();
    for (;;) {
      const page = await transport.pull(since, PULL_PAGE);
      if (page.resetRequired) {
        if (since === 0 || resetDone) {
          throw new Error('The server repeatedly requested a sync reset.');
        }
        resetDone = true;
        since = 0;
        everything = true;
        seen.clear();
        continue;
      }
      this.withoutForeignKeys(() => {
        this.applyPage(page, everything ? seen : null);
        // A pull of everything moves the cursor only once it's complete, together with dropping
        // what the server no longer has: cut off partway, the next sync starts it over instead
        // of carrying on from the middle and never learning what was deleted.
        if (!everything) this.setState('cursor', String(page.nextSeq));
      });
      summary.pulled += page.records.length + page.tombstones.length;
      if (page.hasMore && page.nextSeq <= since) {
        throw new Error('The server returned a non-advancing sync page.');
      }
      since = page.nextSeq;
      if (!page.hasMore) break;
    }
    if (everything) {
      this.withoutForeignKeys(() => {
        this.dropUnseen(seen, keep);
        this.setState('cursor', String(since));
      });
    }
    return summary;
  }

  /**
   * Foreign keys are off while the server's records go in: they arrive in seq order, and a
   * device may name an area or tag that comes later in the same pull. The server keeps them
   * consistent; here cascades are done by hand.
   */
  private withoutForeignKeys(work: () => void): void {
    this.exec('PRAGMA foreign_keys = OFF');
    try {
      this.db.transaction(work);
    } finally {
      this.exec('PRAGMA foreign_keys = ON');
    }
  }

  private applyResults(ops: SyncOp[], results: SyncOpResult[], summary: SyncSummary, keep: Set<string>): void {
    if (results.length !== ops.length) {
      throw new Error('The server returned an unexpected sync response.');
    }
    this.withoutForeignKeys(() => {
      ops.forEach((op, i) => {
        const result = results[i]!;
        this.db.run('DELETE FROM pending_ops WHERE op_id = ?', op.opId);
        summary.pushed++;
        if (result.status === 'merged' && result.id !== op.id) this.rewriteId(op.kind, op.id, result.id);
        else if (result.status === 'gone') this.removeLocal(op.kind, op.id);
        else if (result.status === 'invalid') {
          summary.refused.push(result.message ?? 'The server refused a change.');
          keep.add(`${op.kind}:${op.id}`);
        }
      });
    });
  }

  /** A record the server merged into another: the phone follows, and so do later ops. */
  private rewriteId(kind: SyncOp['kind'], from: string, to: string): void {
    if (kind === 'device') {
      // The merged device arrives with the pull. Deleting, restoring or purging the device
      // that was folded in must not reach the device it became part of, so those ops go.
      // Its photo goes with it, unless the kept device has one here already.
      this.db.run('UPDATE OR IGNORE photos SET device_id = ? WHERE device_id = ?', to, from);
      this.removeLocal('device', from);
      this.db.run(
        `DELETE FROM pending_ops WHERE kind = 'device' AND record_id = ?
           AND json_extract(body, '$.op') IN ('delete', 'restore', 'purge')`,
        from
      );
    } else if (kind === 'area') {
      this.db.run('UPDATE devices SET area_id = ? WHERE area_id = ?', to, from);
      this.db.run('DELETE FROM areas WHERE id = ?', from);
    } else if (kind === 'category') {
      this.db.run('UPDATE devices SET category_id = ? WHERE category_id = ?', to, from);
      this.db.run('DELETE FROM categories WHERE id = ?', from);
    } else {
      this.db.run(
        'INSERT OR IGNORE INTO device_tags (device_id, tag_id) SELECT device_id, ? FROM device_tags WHERE tag_id = ?',
        to,
        from
      );
      this.db.run('DELETE FROM device_tags WHERE tag_id = ?', from);
      this.db.run('DELETE FROM tags WHERE id = ?', from);
    }
    // Ops still waiting that name the old id.
    for (const row of this.db.all<{ op_id: string; body: string }>('SELECT op_id, body FROM pending_ops')) {
      if (!row.body.includes(from)) continue;
      const op = JSON.parse(row.body) as NewOp;
      const swap = (id: string) => (id === from ? to : id);
      const next = { ...op, id: op.kind === kind ? swap(op.id) : op.id } as NewOp;
      if (next.kind === 'device' && next.op === 'upsert') {
        const f = { ...next.fields };
        if (kind === 'area' && f.areaId) f.areaId = swap(f.areaId);
        if (kind === 'category' && f.categoryId) f.categoryId = swap(f.categoryId);
        if (kind === 'tag' && f.tagIds) f.tagIds = [...new Set(f.tagIds.map(swap))];
        next.fields = f;
      }
      if (next.kind === 'device' && next.op === 'merge' && kind === 'device') next.sourceIds = next.sourceIds.map(swap);
      this.db.run(
        'UPDATE pending_ops SET body = ?, record_id = ? WHERE op_id = ?',
        JSON.stringify(next),
        next.id,
        row.op_id
      );
    }
  }

  /** Removes a record from the phone, with what hangs off it (foreign keys are off). */
  private removeLocal(kind: Tombstone['kind'], id: string): void {
    if (kind === 'device') {
      this.db.run('DELETE FROM device_external_ids WHERE device_id = ?', id);
      this.db.run('DELETE FROM pairing_codes WHERE device_id = ?', id);
      this.db.run('DELETE FROM device_tags WHERE device_id = ?', id);
      this.db.run('DELETE FROM devices WHERE id = ?', id);
    } else if (kind === 'area') {
      this.db.run('UPDATE devices SET area_id = NULL WHERE area_id = ?', id);
      this.db.run('DELETE FROM areas WHERE id = ?', id);
    } else if (kind === 'category') {
      this.db.run('UPDATE devices SET category_id = NULL WHERE category_id = ?', id);
      this.db.run('DELETE FROM categories WHERE id = ?', id);
    } else {
      this.db.run('DELETE FROM device_tags WHERE tag_id = ?', id);
      this.db.run('DELETE FROM tags WHERE id = ?', id);
    }
  }

  /** Records with a change still waiting to go: the pull leaves them for the next round. */
  private waiting(): Set<string> {
    return new Set(
      this.db
        .all<{ kind: string; record_id: string }>('SELECT DISTINCT kind, record_id FROM pending_ops')
        .map((r) => `${r.kind}:${r.record_id}`)
    );
  }

  private applyPage(page: PullResponse, seen: Set<string> | null): void {
    const waiting = this.waiting();
    // Lists first, so a device's area and tags exist when it's written.
    const order = { area: 0, category: 1, tag: 2, device: 3 } as const;
    const records = [...page.records].sort((a, b) => order[a.kind] - order[b.kind]);
    for (const record of records) {
      seen?.add(`${record.kind}:${record.id}`);
      // A record changed here and not yet pushed keeps the phone's version; after the push
      // the server sends it back with both changes.
      if (waiting.has(`${record.kind}:${record.id}`)) continue;
      this.applyRecord(record);
    }
    for (const stone of page.tombstones) {
      if (waiting.has(`${stone.kind}:${stone.id}`)) continue;
      this.removeLocal(stone.kind, stone.id);
    }
  }

  private applyRecord(record: SyncRecord): void {
    switch (record.kind) {
      case 'device':
        return this.applyDevice(record);
      case 'area':
        this.db.run(
          `INSERT INTO areas (id, name, floor, icon, sort_order) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, floor = excluded.floor, icon = excluded.icon, sort_order = excluded.sort_order`,
          record.id,
          record.name,
          record.floor,
          record.icon,
          record.sortOrder
        );
        return;
      case 'category':
        this.db.run(
          `INSERT INTO categories (id, name, icon, color) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color`,
          record.id,
          record.name,
          record.icon,
          record.color
        );
        return;
      case 'tag': {
        // Tag names are unique: another tag here holding this name (merged on the server)
        // hands its devices over first.
        const other = this.db.get<{ id: string }>(
          'SELECT id FROM tags WHERE name = ? AND id <> ?',
          record.name,
          record.id
        );
        if (other) {
          this.db.run('INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)', record.id, `${record.name}\u0000`);
          this.rewriteId('tag', other.id, record.id);
        }
        this.db.run(
          'INSERT INTO tags (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name',
          record.id,
          record.name
        );
        return;
      }
    }
  }

  private applyDevice(d: DeviceRecord): void {
    this.db.run(
      `INSERT INTO devices (
         id, name, vendor_id, product_id, category_id, area_id, location_detail, manufacturer, model,
         serial_number, status, is_favorite, notes, sticker_image_path, device_image_path, purchase_date,
         created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, vendor_id = excluded.vendor_id, product_id = excluded.product_id,
         category_id = excluded.category_id, area_id = excluded.area_id, location_detail = excluded.location_detail,
         manufacturer = excluded.manufacturer, model = excluded.model, serial_number = excluded.serial_number,
         status = excluded.status, is_favorite = excluded.is_favorite, notes = excluded.notes,
         sticker_image_path = excluded.sticker_image_path, device_image_path = excluded.device_image_path,
         purchase_date = excluded.purchase_date, created_at = excluded.created_at, updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at`,
      d.id,
      d.name,
      d.vendorId,
      d.productId,
      d.categoryId,
      d.areaId,
      d.locationDetail,
      d.manufacturer,
      d.model,
      d.serialNumber,
      d.status,
      d.isFavorite ? 1 : 0,
      d.notes,
      d.stickerImagePath,
      d.deviceImagePath,
      d.purchaseDate,
      d.createdAt,
      d.updatedAt,
      d.deletedAt
    );
    // Its ids in other systems: the server's list, as it is. A server from before external ids
    // sends none and doesn't keep the phone's: those stay.
    if (d.external) {
      this.db.run('DELETE FROM device_external_ids WHERE device_id = ?', d.id);
      for (const e of d.external) {
        this.db.run(
          'INSERT OR REPLACE INTO device_external_ids (device_id, source, external_id) VALUES (?, ?, ?)',
          d.id,
          e.source,
          e.id
        );
      }
    }
    // Codes the phone already has keep their rows (and ids): a screen open on this device,
    // such as Edit, still names them. Others are added, and ones the server dropped go.
    const key = (c: { protocol: string; qrPayload: string | null; manualCode: string }) =>
      `${c.protocol}:${c.qrPayload ?? c.manualCode}`;
    const have = new Map(
      this.db
        .all<{
          id: string;
          protocol: string;
          qr_payload: string | null;
          manual_code: string;
        }>('SELECT id, protocol, qr_payload, manual_code FROM pairing_codes WHERE device_id = ?', d.id)
        .map((r) => [key({ protocol: r.protocol, qrPayload: r.qr_payload, manualCode: r.manual_code }), r.id])
    );
    const keep = new Set<string>();
    d.codes.forEach((c, i) => {
      const id = have.get(key(c));
      if (id) {
        keep.add(id);
        this.db.run(
          'UPDATE pairing_codes SET sort_order = ?, manual_code = ?, device_deleted_at = ? WHERE id = ?',
          i,
          c.manualCode,
          d.deletedAt,
          id
        );
        return;
      }
      this.db.run(
        `INSERT INTO pairing_codes (id, device_id, protocol, qr_payload, manual_code, sort_order, created_at, device_deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        this.newId(),
        d.id,
        c.protocol,
        c.qrPayload,
        c.manualCode,
        i,
        d.createdAt,
        d.deletedAt
      );
    });
    for (const id of have.values()) {
      if (!keep.has(id)) this.db.run('DELETE FROM pairing_codes WHERE id = ?', id);
    }
    this.db.run('DELETE FROM device_tags WHERE device_id = ?', d.id);
    for (const tagId of d.tagIds) {
      this.db.run('INSERT OR IGNORE INTO device_tags (device_id, tag_id) VALUES (?, ?)', d.id, tagId);
    }
  }

  /**
   * After a full pull: records here the server didn't send are gone there. Ones still waiting
   * to go, or that the server just refused (a new device it wouldn't take), are kept: the
   * phone never loses a device it can't place on the server.
   */
  private dropUnseen(seen: Set<string>, keep: Set<string>): void {
    const waiting = this.waiting();
    for (const key of keep) waiting.add(key);
    this.db.transaction(() => {
      for (const { kind, table } of TABLES) {
        for (const { id } of this.db.all<{ id: string }>(`SELECT id FROM ${table}`)) {
          const key = `${kind}:${id}`;
          if (!seen.has(key) && !waiting.has(key)) this.removeLocal(kind, id);
        }
      }
    });
  }
}

/**
 * The whole vault as dry runs the server takes: at most SYNC_PUSH_MAX_OPS changes each. Every
 * dry run is rolled back on its own, so each carries the areas, categories and tags its own
 * devices name (a device naming an area the server hasn't seen is refused), and a device in
 * Trash keeps its delete with it. Lists no device names don't change what the preview counts.
 */
export function previewChunks(ops: NewOp[], max = SYNC_PUSH_MAX_OPS): NewOp[][] {
  const lists = new Map(ops.filter((op) => op.kind !== 'device').map((op) => [`${op.kind}:${op.id}`, op]));
  const devices: NewOp[][] = [];
  for (const op of ops) {
    if (op.kind !== 'device') continue;
    if (op.op === 'upsert') devices.push([op]);
    else devices.at(-1)?.push(op);
  }
  const chunks: NewOp[][] = [];
  let chunk: NewOp[] = [];
  let carried = new Set<string>();
  for (const group of devices) {
    const first = group[0]!;
    const f = (first.op === 'upsert' ? first.fields : {}) as Partial<DeviceFields>;
    const needs = [
      f.areaId ? `area:${f.areaId}` : null,
      f.categoryId ? `category:${f.categoryId}` : null,
      ...(f.tagIds ?? []).map((id) => `tag:${id}`),
    ].filter((key): key is string => key !== null && lists.has(key));
    let missing = needs.filter((key) => !carried.has(key));
    if (chunk.length && chunk.length + missing.length + group.length > max) {
      chunks.push(chunk);
      chunk = [];
      carried = new Set();
      missing = needs;
    }
    for (const key of missing) {
      chunk.push(lists.get(key)!);
      carried.add(key);
    }
    chunk.push(...group);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}
