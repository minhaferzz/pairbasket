import {
  PairingCodeError,
  decodeStoredCode,
  parsePairingInput,
  type PairingCode,
  type PairingCodeInput,
  type ParsedPairingCode,
  type Protocol,
} from '@mattervault/shared';
import type Database from 'better-sqlite3';
import { newId } from '../utils/id.js';

/** The fields that identify a code: what the live-code unique indexes compare. */
export interface CodeIdentity {
  protocol: Protocol;
  qrPayload: string | null;
  manualCode: string;
}

interface CodeRow extends CodeIdentity {
  id: string;
  deviceId: string;
  createdAt: string;
}

export function toPairingCode(row: CodeRow): PairingCode {
  const parsed = decodeStoredCode(row.protocol, row.qrPayload, row.manualCode);
  const base = { id: row.id, qrPayload: row.qrPayload, manualCode: row.manualCode, createdAt: row.createdAt };
  // The protocol and its decoded fields always travel together, so narrow on the parse.
  if (parsed?.protocol === 'homekit') return { ...base, protocol: 'homekit', decoded: parsed.decoded };
  if (parsed?.protocol === 'zwave') return { ...base, protocol: 'zwave', decoded: parsed.decoded };
  if (parsed?.protocol === 'matter') return { ...base, protocol: 'matter', decoded: parsed.decoded };
  return { ...base, protocol: row.protocol, decoded: null } as PairingCode;
}

/** Codes for the given devices, in display order (primary first). */
export function loadCodesByDevice(sqlite: Database.Database, deviceIds: string[]): Map<string, PairingCode[]> {
  const result = new Map<string, PairingCode[]>();
  if (deviceIds.length === 0) return result;
  const select = `SELECT id, device_id AS deviceId, protocol, qr_payload AS qrPayload,
                         manual_code AS manualCode, created_at AS createdAt
                  FROM pairing_codes`;
  const order = 'ORDER BY device_id, sort_order, created_at, id';
  // Same trade-off as tags (MV-09): an IN-list for normal reads, one scan for big batches.
  const rows = (
    deviceIds.length <= 500
      ? sqlite
          .prepare(`${select} WHERE device_id IN (${deviceIds.map(() => '?').join(', ')}) ${order}`)
          .all(...deviceIds)
      : sqlite.prepare(`${select} ${order}`).all()
  ) as CodeRow[];
  for (const row of rows) {
    const list = result.get(row.deviceId) ?? [];
    list.push(toPairingCode(row));
    result.set(row.deviceId, list);
  }
  return result;
}

/**
 * Parses codes sent by a client. Throws PairingCodeError for an unreadable code or for
 * the same code listed twice.
 */
export function parseCodeInputs(inputs: PairingCodeInput[]): ParsedPairingCode[] {
  const parsed = inputs.map((input) => parsePairingInput(input.payload, input.protocol));
  assertDistinct(parsed);
  return parsed;
}

export function assertDistinct(codes: CodeIdentity[]): void {
  const seen = new Set<string>();
  for (const code of codes) {
    const key = `${code.protocol}:${code.qrPayload ?? code.manualCode}`;
    if (seen.has(key)) throw new PairingCodeError('The same code is listed twice', code.protocol);
    seen.add(key);
  }
}

export interface CodeOwner {
  deviceId: string;
  /** False only for a HomeKit setup code matched by digits, not QR (see ParseResponse). */
  blocking: boolean;
}

/** The live device, other than `excludeDeviceId`, that already holds this code. */
export function findCodeOwner(
  sqlite: Database.Database,
  code: CodeIdentity,
  excludeDeviceId?: string
): CodeOwner | null {
  const row = sqlite
    .prepare(
      `SELECT device_id AS deviceId,
              (qr_payload IS NOT NULL AND qr_payload = ?) AS qrMatch
       FROM pairing_codes
       WHERE protocol = ? AND device_deleted_at IS NULL AND device_id <> ?
         AND ((qr_payload IS NOT NULL AND qr_payload = ?) OR manual_code = ?)
       ORDER BY qrMatch DESC
       LIMIT 1`
    )
    .get(code.qrPayload, code.protocol, excludeDeviceId ?? '', code.qrPayload, code.manualCode) as
    | { deviceId: string; qrMatch: number }
    | undefined;
  if (!row) return null;
  return { deviceId: row.deviceId, blocking: code.protocol !== 'homekit' || row.qrMatch === 1 };
}

/** The first live device that blocks one of these codes, or null when all are free. */
export function findBlockingOwner(
  sqlite: Database.Database,
  codes: CodeIdentity[],
  excludeDeviceId?: string
): string | null {
  for (const code of codes) {
    const owner = findCodeOwner(sqlite, code, excludeDeviceId);
    if (owner?.blocking) return owner.deviceId;
  }
  return null;
}

/** Appends codes to a device. The device's current deleted_at is copied for the unique indexes. */
export function insertCodes(
  sqlite: Database.Database,
  deviceId: string,
  codes: CodeIdentity[],
  options: { startOrder?: number; now?: string } = {}
): void {
  const now = options.now ?? new Date().toISOString();
  const insert = sqlite.prepare(
    `INSERT INTO pairing_codes (id, device_id, protocol, qr_payload, manual_code, sort_order, created_at, device_deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT deleted_at FROM devices WHERE id = ?))`
  );
  codes.forEach((code, i) => {
    insert.run(
      newId(),
      deviceId,
      code.protocol,
      code.qrPayload,
      code.manualCode,
      (options.startOrder ?? 0) + i,
      now,
      deviceId
    );
  });
}

/**
 * The Matter vendor/product id and serial number the device inherits from its codes:
 * the first Matter code carrying them wins.
 */
export function matterIdentity(codes: ParsedPairingCode[]): {
  vendorId: number | null;
  productId: number | null;
  serialNumber: string | null;
} {
  for (const code of codes) {
    if (code.protocol !== 'matter') continue;
    const { vendorId, productId, serialNumber } = code.decoded;
    if (vendorId != null && productId != null) {
      return { vendorId, productId, serialNumber: serialNumber ?? null };
    }
  }
  return { vendorId: null, productId: null, serialNumber: null };
}

/** The unique live-code indexes reject a write (a race the checks above can't close). */
export function isDuplicateCodeError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE' &&
    /pairing_codes\./.test(String((err as { message?: string }).message))
  );
}
