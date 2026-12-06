import { z } from 'zod';
import { parsePairingInput, type ParsedPairingCode } from '../codes.js';
import {
  DeviceStatusSchema,
  ExternalChangeListSchema,
  MAX_CODES_PER_DEVICE,
  ProtocolSchema,
  RecordIdSchema,
  type Device,
} from '../schemas.js';
import { sameCode, type CodeIdentity } from './codeRules.js';
import { VaultError } from './errors.js';
import { placeholders, type SqlDb } from './sql.js';
import type { CopyPhoto, PurgedDevice, VaultStore } from './store.js';
import type { SyncKind } from './syncSchema.js';

// ---------------------------------------------------------------- records (pull)

/** A code as it travels in sync: what identifies it, nothing derived. */
export const SyncCodeSchema = z.object({
  protocol: ProtocolSchema,
  qrPayload: z.string().nullable(),
  manualCode: z.string(),
});
export type SyncCode = z.infer<typeof SyncCodeSchema>;

/** A whole device, codes and tag ids included, so it never arrives half-synced. */
export const DeviceRecordSchema = z.object({
  kind: z.literal('device'),
  id: z.string(),
  seq: z.number().int(),
  name: z.string().nullable(),
  codes: z.array(SyncCodeSchema),
  tagIds: z.array(z.string()),
  vendorId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  categoryId: z.string().nullable(),
  areaId: z.string().nullable(),
  locationDetail: z.string().nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  status: DeviceStatusSchema,
  isFavorite: z.boolean(),
  notes: z.string().nullable(),
  purchaseDate: z.string().nullable(),
  stickerImagePath: z.string().nullable(),
  deviceImagePath: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Set while the device is in Trash. */
  deletedAt: z.string().nullable(),
  /**
   * Its ids in other systems, one per system (see Device). Missing from older servers, which
   * don't keep them: a phone then keeps the ids it has.
   */
  external: z.array(z.object({ source: z.string(), id: z.string() })).optional(),
});
export type DeviceRecord = z.infer<typeof DeviceRecordSchema>;

export const AreaRecordSchema = z.object({
  kind: z.literal('area'),
  id: z.string(),
  seq: z.number().int(),
  name: z.string(),
  floor: z.string().nullable(),
  icon: z.string().nullable(),
  sortOrder: z.number().int(),
});
export const CategoryRecordSchema = z.object({
  kind: z.literal('category'),
  id: z.string(),
  seq: z.number().int(),
  name: z.string(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
});
export const TagRecordSchema = z.object({
  kind: z.literal('tag'),
  id: z.string(),
  seq: z.number().int(),
  name: z.string(),
});
export const SyncRecordSchema = z.discriminatedUnion('kind', [
  DeviceRecordSchema,
  AreaRecordSchema,
  CategoryRecordSchema,
  TagRecordSchema,
]);
export type SyncRecord = z.infer<typeof SyncRecordSchema>;

export const SyncKindSchema = z.enum(['device', 'area', 'category', 'tag']);

/** A record deleted for good (a purged device, a deleted area, category or tag). */
export const TombstoneSchema = z.object({ kind: SyncKindSchema, id: z.string(), seq: z.number().int() });
export type Tombstone = z.infer<typeof TombstoneSchema>;

export const PullResponseSchema = z.object({
  records: z.array(SyncRecordSchema),
  tombstones: z.array(TombstoneSchema),
  /** The cursor to pull from next time. */
  nextSeq: z.number().int(),
  /** More changes after this page: pull again from nextSeq. */
  hasMore: z.boolean(),
  /**
   * Tombstones the client may not have seen were dropped (the cap was reached). Start over
   * from 0, keeping the changes not yet pushed.
   */
  resetRequired: z.boolean(),
});
export type PullResponse = z.infer<typeof PullResponseSchema>;

// ---------------------------------------------------------------- operations (push)

const nullableText = (max: number) => z.string().max(max).nullable();

/** The device fields a client changed. Only the fields present are written. */
export const DeviceFieldsSchema = z
  .object({
    name: nullableText(150),
    codes: z.array(SyncCodeSchema).min(1).max(MAX_CODES_PER_DEVICE),
    tagIds: z.array(z.string()),
    categoryId: z.string().nullable(),
    areaId: z.string().nullable(),
    locationDetail: nullableText(250),
    manufacturer: nullableText(120),
    model: nullableText(120),
    serialNumber: nullableText(120),
    status: DeviceStatusSchema,
    isFavorite: z.boolean(),
    notes: nullableText(4000),
    purchaseDate: nullableText(32),
    /**
     * Changes to its ids in other systems, as in `PATCH /devices/{id}`: `{ source, id }` sets one,
     * `{ source, id: null }` forgets it. One another device has from that source is left out.
     * Servers from before ignore it.
     */
    external: ExternalChangeListSchema,
  })
  .partial();
export type DeviceFields = z.infer<typeof DeviceFieldsSchema>;

// The id an app chose for the record: never a path (see RecordIdSchema).
const opBase = { opId: z.string().min(1).max(100), id: RecordIdSchema };

export const SyncOpSchema = z.union([
  z.object({ ...opBase, kind: z.literal('device'), op: z.literal('upsert'), fields: DeviceFieldsSchema }),
  z.object({ ...opBase, kind: z.literal('device'), op: z.enum(['delete', 'restore', 'purge']) }),
  z.object({
    ...opBase,
    kind: z.literal('device'),
    op: z.literal('merge'),
    /** The devices folded into `id`, which they then sit in Trash behind. */
    sourceIds: z.array(z.string().min(1)).min(1).max(20),
  }),
  z.object({
    ...opBase,
    kind: z.literal('area'),
    op: z.literal('upsert'),
    fields: z
      .object({
        name: z.string().trim().min(1).max(100),
        floor: z.string().trim().max(100).nullable(),
        icon: z.string().trim().max(50).nullable(),
        sortOrder: z.number().int(),
      })
      .partial(),
  }),
  z.object({
    ...opBase,
    kind: z.literal('category'),
    op: z.literal('upsert'),
    fields: z
      .object({
        name: z.string().trim().min(1).max(100),
        icon: z.string().trim().max(50).nullable(),
        color: z.string().trim().max(32).nullable(),
      })
      .partial(),
  }),
  z.object({
    ...opBase,
    kind: z.literal('tag'),
    op: z.literal('upsert'),
    fields: z.object({ name: z.string().trim().min(1).max(60) }),
  }),
  z.object({ ...opBase, kind: z.enum(['area', 'category', 'tag']), op: z.literal('delete') }),
]);
export type SyncOp = z.infer<typeof SyncOpSchema>;

/** The most changes one push may carry; a client sends more in several. */
export const SYNC_PUSH_MAX_OPS = 500;

export const PushRequestSchema = z.object({
  /** Stable per installation: with opId, what makes a retried push safe. */
  clientId: z.string().min(1).max(100),
  ops: z.array(SyncOpSchema).max(SYNC_PUSH_MAX_OPS),
});
export type PushRequest = z.infer<typeof PushRequestSchema>;

export const SyncOpResultSchema = z.object({
  opId: z.string(),
  /**
   * applied: done. merged: folded into an existing record, `id` is that record's (a sticker
   * already saved on another phone, or a name already in use). gone: the record was deleted
   * for good. invalid: refused, with `code` and `message`.
   */
  status: z.enum(['applied', 'merged', 'gone', 'invalid']),
  /** The record's id from now on: the op's own, or the one it was merged into. */
  id: z.string(),
  /** For an applied device upsert: true when the server didn't have the device before. */
  created: z.boolean().optional(),
  code: z.string().optional(),
  message: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type SyncOpResult = z.infer<typeof SyncOpResultSchema>;

export const PushResponseSchema = z.object({
  results: z.array(SyncOpResultSchema),
  dryRun: z.boolean(),
});

// ---------------------------------------------------------------- service

/** Thrown inside a dry run's transaction to undo it. */
class DryRunRollback extends Error {}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Handled ops are remembered this long, to answer a retried push. */
const OP_MEMORY_DAYS = 30;

const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim());

/** Device fields a merge fills on the kept device only when it has none. */
const FILL_FIELDS = [
  'name',
  'areaId',
  'categoryId',
  'locationDetail',
  'manufacturer',
  'model',
  'serialNumber',
  'purchaseDate',
] as const;

export interface PushOptions {
  dryRun?: boolean;
  /** Copies a photo for a merge (the server's uploads); without it, merges copy none. */
  copyPhoto?: CopyPhoto;
}

export interface PushOutcome {
  results: SyncOpResult[];
  /** Devices purged by the push, whose photo files the caller should delete. */
  purged: PurgedDevice[];
}

/**
 * Pull and push for clients that keep their own copy of the vault (the mobile app). The
 * rules are the store's: a push never bypasses a duplicate check, a merge or Trash.
 */
export class SyncService {
  constructor(
    private readonly store: VaultStore,
    private readonly db: SqlDb,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  /** The newest seq handed out. */
  currentSeq(): number {
    return this.db.get<{ value: number }>('SELECT value FROM sync_counter WHERE id = 1')?.value ?? 0;
  }

  // ---------------------------------------------------------------- pull

  /** Everything changed after `since`, oldest first, at most `limit` entries. */
  pull(since: number, limit = 500): PullResponse {
    return this.db.transaction(() => {
      const current = this.currentSeq();
      const droppedThrough = Number(
        this.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'sync_tombstones_dropped_through'")
          ?.value ?? 0
      );
      // A cursor from before dropped tombstones may have missed a deletion.
      if (since > 0 && since < droppedThrough) {
        return { records: [], tombstones: [], nextSeq: current, hasMore: false, resetRequired: true };
      }

      // The first `limit` changes across all tables, by seq.
      const take = limit + 1;
      type Change = { kind: SyncKind | 'tombstone'; id: string; seq: number; tombstoneKind?: SyncKind };
      const changes: Change[] = [
        ...this.db
          .all<{
            id: string;
            seq: number;
          }>('SELECT id, seq FROM devices WHERE seq > ? ORDER BY seq LIMIT ?', since, take)
          .map((r) => ({ kind: 'device' as const, ...r })),
        ...this.db
          .all<{ id: string; seq: number }>('SELECT id, seq FROM areas WHERE seq > ? ORDER BY seq LIMIT ?', since, take)
          .map((r) => ({ kind: 'area' as const, ...r })),
        ...this.db
          .all<{
            id: string;
            seq: number;
          }>('SELECT id, seq FROM categories WHERE seq > ? ORDER BY seq LIMIT ?', since, take)
          .map((r) => ({ kind: 'category' as const, ...r })),
        ...this.db
          .all<{ id: string; seq: number }>('SELECT id, seq FROM tags WHERE seq > ? ORDER BY seq LIMIT ?', since, take)
          .map((r) => ({ kind: 'tag' as const, ...r })),
        ...this.db
          .all<{
            kind: SyncKind;
            id: string;
            seq: number;
          }>('SELECT kind, id, seq FROM sync_tombstones WHERE seq > ? ORDER BY seq LIMIT ?', since, take)
          .map((r) => ({ kind: 'tombstone' as const, id: r.id, seq: r.seq, tombstoneKind: r.kind })),
      ].sort((a, b) => a.seq - b.seq);

      const hasMore = changes.length > limit;
      const page = changes.slice(0, limit);
      const ids = (kind: SyncKind) => page.filter((c) => c.kind === kind).map((c) => c.id);

      const records: SyncRecord[] = [
        ...this.store.getDevices(ids('device')).map((d) => deviceRecord(d, this.seqOf('devices', d.id))),
        ...this.rows('areas', ids('area')).map((r): SyncRecord => ({
          kind: 'area',
          id: r.id,
          seq: r.seq,
          name: r.name,
          floor: r.floor ?? null,
          icon: r.icon ?? null,
          sortOrder: r.sort_order,
        })),
        ...this.rows('categories', ids('category')).map((r): SyncRecord => ({
          kind: 'category',
          id: r.id,
          seq: r.seq,
          name: r.name,
          icon: r.icon ?? null,
          color: r.color ?? null,
        })),
        ...this.rows('tags', ids('tag')).map((r): SyncRecord => ({ kind: 'tag', id: r.id, seq: r.seq, name: r.name })),
      ].sort((a, b) => a.seq - b.seq);

      const tombstones = page
        .filter((c) => c.kind === 'tombstone')
        .map((c) => ({ kind: c.tombstoneKind!, id: c.id, seq: c.seq }));

      return {
        records,
        tombstones,
        nextSeq: hasMore ? page[page.length - 1]!.seq : Math.max(current, since),
        hasMore,
        resetRequired: false,
      };
    });
  }

  private seqOf(table: string, id: string): number {
    return this.db.get<{ seq: number }>(`SELECT seq FROM ${table} WHERE id = ?`, id)?.seq ?? 0;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private rows(table: string, ids: string[]): any[] {
    if (ids.length === 0) return [];
    return this.db.all(`SELECT * FROM ${table} WHERE id IN (${placeholders(ids.length)})`, ...ids);
  }

  // ---------------------------------------------------------------- tombstone cap

  /**
   * Keeps at most `max` tombstones, dropping the oldest. A client whose cursor is older than
   * the last one dropped is told to start over (resetRequired).
   */
  capTombstones(max: number): number {
    const count = this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_tombstones')?.n ?? 0;
    if (count <= max) return 0;
    return this.db.transaction(() => {
      const cutoff = this.db.get<{ seq: number }>(
        'SELECT seq FROM sync_tombstones ORDER BY seq LIMIT 1 OFFSET ?',
        count - max - 1
      )!.seq;
      const dropped = this.db.run('DELETE FROM sync_tombstones WHERE seq <= ?', cutoff).changes;
      this.db.run(
        `INSERT INTO settings (key, value) VALUES ('sync_tombstones_dropped_through', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        String(cutoff)
      );
      return dropped;
    });
  }

  // ---------------------------------------------------------------- push

  /**
   * Applies a client's operations in order, each in its own transaction, so one refused op
   * doesn't hold up the rest. An op already handled for this client gets its first result
   * again. Ids that ops merged into replace the old ids in the ops after them. A dry run
   * answers the same without keeping anything.
   */
  push(request: PushRequest, options: PushOptions = {}): PushOutcome {
    const { clientId, ops } = PushRequestSchema.parse(request);
    const purged: PurgedDevice[] = [];
    const idMap = new Map<string, string>();
    const results: SyncOpResult[] = [];

    const run = () => {
      const mergedDevices = new Set<string>();
      for (const op of ops) {
        const earlier = options.dryRun ? undefined : this.recalled(clientId, op.opId);
        if (earlier) {
          if (earlier.status === 'merged') {
            idMap.set(mapKey(op.kind, op.id), earlier.id);
            if (op.kind === 'device' && op.op === 'upsert') mergedDevices.add(op.id);
          }
          results.push(earlier);
          continue;
        }
        let result: SyncOpResult;
        // A record folded into another in this push has no record of its own any more:
        // deleting, restoring or purging it must not reach the record it was folded into.
        if (
          ((op.kind === 'device' && op.op !== 'upsert' && op.op !== 'merge') ||
            (op.kind !== 'device' && op.op === 'delete')) &&
          idMap.has(mapKey(op.kind, op.id))
        ) {
          result = { opId: op.opId, status: 'gone', id: op.id };
          if (!options.dryRun) this.remember(clientId, op.opId, result);
          results.push(result);
          continue;
        }
        try {
          const mergeOnly = op.kind === 'device' && op.op === 'upsert' && mergedDevices.has(op.id);
          result = this.db.transaction(() => {
            const applied = this.apply(remap(op, idMap), options, purged, mergeOnly);
            if (!options.dryRun) this.remember(clientId, op.opId, applied);
            return applied;
          });
        } catch (err) {
          if (!(err instanceof VaultError)) throw err;
          result = {
            opId: op.opId,
            status: 'invalid',
            id: resolveId(idMap, op.kind, op.id),
            code: err.code,
            message: err.message,
            ...(err.details && Object.keys(err.details).length ? { details: err.details } : {}),
          };
          if (!options.dryRun) this.remember(clientId, op.opId, result);
        }
        if (result.status === 'merged') {
          idMap.set(mapKey(op.kind, op.id), result.id);
          if (op.kind === 'device' && op.op === 'upsert') mergedDevices.add(op.id);
        }
        results.push(result);
      }
    };

    if (options.dryRun) {
      try {
        this.db.transaction(() => {
          run();
          throw new DryRunRollback();
        });
      } catch (err) {
        if (!(err instanceof DryRunRollback)) throw err;
      }
      return { results, purged: [] };
    }
    run();
    this.forgetOldOps();
    return { results, purged };
  }

  private recalled(clientId: string, opId: string): SyncOpResult | undefined {
    const row = this.db.get<{ result: string }>(
      'SELECT result FROM sync_ops WHERE client_id = ? AND op_id = ?',
      clientId,
      opId
    );
    return row ? (JSON.parse(row.result) as SyncOpResult) : undefined;
  }

  private remember(clientId: string, opId: string, result: SyncOpResult): void {
    this.db.run(
      'INSERT OR REPLACE INTO sync_ops (client_id, op_id, result, created_at) VALUES (?, ?, ?, ?)',
      clientId,
      opId,
      JSON.stringify(result),
      this.now()
    );
  }

  private forgetOldOps(): void {
    const cutoff = new Date(Date.parse(this.now()) - OP_MEMORY_DAYS * DAY_MS).toISOString();
    this.db.run('DELETE FROM sync_ops WHERE created_at < ?', cutoff);
  }

  private tombstoned(kind: SyncKind, id: string): boolean {
    return Boolean(this.db.get('SELECT 1 FROM sync_tombstones WHERE kind = ? AND id = ?', kind, id));
  }

  private apply(op: SyncOp, options: PushOptions, purged: PurgedDevice[], mergeOnly = false): SyncOpResult {
    const done = (status: SyncOpResult['status'], id = op.id): SyncOpResult => ({ opId: op.opId, status, id });
    if (this.tombstoned(op.kind, op.id)) return done('gone');

    if (op.kind === 'device') {
      switch (op.op) {
        case 'upsert':
          return this.upsertDevice(op, done, mergeOnly);
        case 'delete': {
          const device = this.store.getDevice(op.id, { includeDeleted: true });
          if (!device) return done('gone');
          this.store.softDelete([op.id]);
          return done('applied');
        }
        case 'restore': {
          const result = this.store.restore(op.id);
          if (result.ok) return done('applied');
          if (result.reason === 'duplicate') {
            throw new VaultError(
              'DUPLICATE_PAYLOAD',
              'Another device already uses this pairing code, so this one cannot be restored.',
              { existingDeviceId: result.existingDeviceId }
            );
          }
          // Not in Trash: live already (restored elsewhere), or never here.
          return done(this.store.getDevice(op.id) ? 'applied' : 'gone');
        }
        case 'purge': {
          const device = this.store.getDevice(op.id, { includeDeleted: true });
          if (!device) return done('gone');
          // A device restored elsewhere since is kept: purging only ever empties Trash.
          if (!device.deletedAt) throw new VaultError('NOT_FOUND', 'This device is no longer in Trash.');
          purged.push(...this.store.purge({ ids: [op.id] }));
          return done('applied');
        }
        case 'merge':
          this.store.mergeDevices(op.id, op.sourceIds, options.dryRun ? undefined : options.copyPhoto);
          return done('applied');
      }
    }

    if (op.op === 'delete') {
      const table = op.kind === 'area' ? 'areas' : op.kind === 'category' ? 'categories' : 'tags';
      if (!this.db.get(`SELECT 1 FROM ${table} WHERE id = ?`, op.id)) return done('gone');
      if (op.kind === 'area') this.store.deleteArea(op.id);
      else if (op.kind === 'category') this.store.deleteCategory(op.id);
      else this.store.deleteTag(op.id);
      return done('applied');
    }

    if (op.kind === 'area') {
      if (this.db.get('SELECT 1 FROM areas WHERE id = ?', op.id)) {
        this.store.updateArea(op.id, op.fields);
        return done('applied');
      }
      if (!op.fields.name) throw new VaultError('NOT_FOUND', 'A new area needs a name.');
      const same = this.db.get<{ id: string }>(
        'SELECT id FROM areas WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
        op.fields.name
      );
      if (same) return done('merged', same.id);
      this.store.createArea({ ...op.fields, name: op.fields.name }, { id: op.id });
      return done('applied');
    }

    if (op.kind === 'category') {
      if (this.db.get('SELECT 1 FROM categories WHERE id = ?', op.id)) {
        this.store.updateCategory(op.id, op.fields);
        return done('applied');
      }
      if (!op.fields.name) throw new VaultError('NOT_FOUND', 'A new category needs a name.');
      const same = this.db.get<{ id: string }>(
        'SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
        op.fields.name
      );
      if (same) return done('merged', same.id);
      this.store.createCategory({ ...op.fields, name: op.fields.name }, { id: op.id });
      return done('applied');
    }

    // A tag: renaming onto another tag's name merges them, as in the apps.
    if (this.db.get('SELECT 1 FROM tags WHERE id = ?', op.id)) {
      const tag = this.store.renameTag(op.id, op.fields);
      return tag.merged ? done('merged', tag.id) : done('applied');
    }
    const tag = this.store.createTag(op.fields, { id: op.id });
    return tag.id === op.id ? done('applied') : done('merged', tag.id);
  }

  private upsertDevice(
    op: Extract<SyncOp, { kind: 'device'; op: 'upsert' }>,
    done: (status: SyncOpResult['status'], id?: string) => SyncOpResult,
    mergeOnly = false
  ): SyncOpResult {
    const { fields } = op;
    const existing = this.store.getDevice(op.id, { includeDeleted: true });
    if (existing) {
      if (mergeOnly) {
        this.mergeInto(op.id, fields, fields.codes ? parseSyncCodes(fields.codes) : []);
        return done('merged', op.id);
      }
      // Field by field, in arrival order: the fields sent are written, the rest kept. A device
      // in Trash takes the edit and stays in Trash.
      this.store.updateDevice(op.id, this.updateInput(existing, fields), { includeDeleted: true });
      if (fields.external) this.store.applyExternalChanges(op.id, fields.external);
      return done('applied');
    }

    if (!fields.codes?.length) throw new VaultError('INVALID_PAIRING_CODE', 'A new device needs at least one code.');
    const codes = parseSyncCodes(fields.codes);
    // The same sticker saved on another phone, or here: fold this device into that one.
    const owner = this.store.findBlockingOwner(codes);
    if (owner) {
      this.mergeInto(owner, fields, codes);
      return done('merged', owner);
    }
    this.store.createDevice(
      {
        ...scalarFields(fields),
        codes: codes.map(codeInput),
        tagNames: this.tagNames(fields.tagIds ?? []),
      },
      { id: op.id }
    );
    if (fields.external) this.store.applyExternalChanges(op.id, fields.external);
    return { ...done('applied'), created: true };
  }

  /** A device's fields from a sync op, in the shape updateDevice takes. */
  private updateInput(existing: Device, fields: DeviceFields) {
    const input: Parameters<VaultStore['updateDevice']>[1] = scalarFields(fields);
    if (fields.codes) {
      // Codes already on the device keep their ids (and created dates); new ones are added. A
      // code sent with QR text replaces the same code saved without it.
      input.codes = parseSyncCodes(fields.codes).map((c) => {
        const same = existing.codes.find((e) => sameCode(e, c));
        return same && (same.qrPayload || !c.qrPayload) ? { id: same.id } : codeInput(c);
      });
    }
    if (fields.tagIds) input.tagNames = this.tagNames(fields.tagIds);
    return input;
  }

  /**
   * Folds a pushed new device into the device that already holds its code: its other codes
   * are added (those free, up to the limit), empty fields filled, notes and tags combined.
   */
  private mergeInto(ownerId: string, fields: DeviceFields, codes: ParsedPairingCode[]): void {
    const owner = this.store.getDevice(ownerId, { includeDeleted: true });
    if (!owner) return;
    const extra = codes
      .filter((c) => !owner.codes.some((o) => sameCode(o, c)) && !this.store.findBlockingOwner([c], ownerId))
      .slice(0, Math.max(0, MAX_CODES_PER_DEVICE - owner.codes.length));

    const input: Parameters<VaultStore['updateDevice']>[1] = {};
    for (const key of FILL_FIELDS) {
      if (blank(owner[key]) && !blank(fields[key])) Object.assign(input, { [key]: fields[key] });
    }
    const notes = [owner.notes?.trim(), fields.notes?.trim()].filter((n): n is string => Boolean(n));
    if (notes.length === 2 && notes[0] !== notes[1]) input.notes = notes.join('\n\n');
    else if (!owner.notes?.trim() && fields.notes?.trim()) input.notes = fields.notes;
    if (fields.isFavorite && !owner.isFavorite) input.isFavorite = true;
    if (extra.length) input.codes = [...owner.codes.map((c) => ({ id: c.id })), ...extra.map(codeInput)];
    if (fields.tagIds?.length) {
      input.tagNames = [...new Set([...owner.tags.map((t) => t.name), ...this.tagNames(fields.tagIds)])];
    }
    if (Object.keys(input).length) this.store.updateDevice(ownerId, input, { includeDeleted: true });
    // Its ids in systems the kept device has none from.
    const newSources = (fields.external ?? []).filter(
      (e) => e.id && !owner.external.some((o) => o.source === e.source)
    );
    if (newSources.length) this.store.applyExternalChanges(ownerId, newSources);
  }

  /** Tag names for tag ids; ids that don't exist (deleted meanwhile) are dropped. */
  private tagNames(ids: string[]): string[] {
    if (ids.length === 0) return [];
    return this.db
      .all<{ name: string }>(`SELECT name FROM tags WHERE id IN (${placeholders(ids.length)})`, ...ids)
      .map((r) => r.name);
  }
}

const mapKey = (kind: SyncOp['kind'], id: string) => `${kind}:${id}`;

function resolveId(idMap: Map<string, string>, kind: SyncOp['kind'], id: string): string {
  let current = id;
  const seen = new Set<string>([current]);
  while (true) {
    const next = idMap.get(mapKey(kind, current));
    if (!next || seen.has(next)) return current;
    seen.add(next);
    current = next;
  }
}

/** The op with ids merged earlier in the same push replaced by the ids they became. */
function remap(op: SyncOp, idMap: Map<string, string>): SyncOp {
  if (idMap.size === 0) return op;
  const to = (kind: SyncOp['kind'], id: string) => resolveId(idMap, kind, id);
  const next = { ...op, id: to(op.kind, op.id) } as SyncOp;
  if (next.kind === 'device' && next.op === 'merge') {
    next.sourceIds = next.sourceIds.map((id) => to('device', id));
  }
  if (next.kind === 'device' && next.op === 'upsert') {
    const f = { ...next.fields };
    if (f.areaId) f.areaId = to('area', f.areaId);
    if (f.categoryId) f.categoryId = to('category', f.categoryId);
    if (f.tagIds) f.tagIds = [...new Set(f.tagIds.map((id) => to('tag', id)))];
    next.fields = f;
  }
  return next;
}

function parseSyncCodes(codes: SyncCode[]): ParsedPairingCode[] {
  try {
    return codes.map((c) => parsePairingInput(c.qrPayload ?? c.manualCode, c.protocol));
  } catch (err) {
    throw new VaultError('INVALID_PAIRING_CODE', err instanceof Error ? err.message : 'Not a valid pairing code');
  }
}

const codeInput = (c: CodeIdentity) => ({ payload: c.qrPayload ?? c.manualCode, protocol: c.protocol });

/** The plain fields of a device op (codes and tags are handled on their own). */
function scalarFields(fields: DeviceFields) {
  const { codes: _codes, tagIds: _tagIds, external: _external, ...rest } = fields;
  return rest;
}

/** A device as a sync record. */
export function deviceRecord(d: Device, seq: number): DeviceRecord {
  return {
    kind: 'device',
    id: d.id,
    seq,
    name: d.name,
    codes: d.codes.map((c) => ({ protocol: c.protocol, qrPayload: c.qrPayload, manualCode: c.manualCode })),
    tagIds: d.tags.map((t) => t.id),
    vendorId: d.vendorId,
    productId: d.productId,
    categoryId: d.categoryId,
    areaId: d.areaId,
    locationDetail: d.locationDetail,
    manufacturer: d.manufacturer,
    model: d.model,
    serialNumber: d.serialNumber,
    status: d.status,
    isFavorite: d.isFavorite,
    notes: d.notes,
    purchaseDate: d.purchaseDate,
    stickerImagePath: d.stickerImagePath,
    deviceImagePath: d.deviceImagePath,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    deletedAt: d.deletedAt ?? null,
    external: d.external,
  };
}
