import { PROTOCOL_LABELS, decodeStoredCode } from './codes.js';
import type { ExportBundle } from './schemas.js';

/**
 * Every code in the vault as a spreadsheet: one row per code, so a device with Matter and
 * HomeKit stickers is two rows. For spreadsheets, password-manager imports and scripts; it's
 * an export only (JSON and ZIP remain the backup formats that import back).
 */
export const CSV_COLUMNS = [
  'Device',
  'Area',
  'Category',
  'Protocol',
  'Code',
  'PIN',
  'QR text',
  'Manufacturer',
  'Model',
  'Location',
  'Status',
  'Tags',
  'Notes',
  'Device ID',
] as const;

/**
 * RFC 4180 quoting, plus protection against spreadsheet formula injection: a cell that would
 * start with = + - @ (or a tab or carriage return) gets a leading apostrophe, so a device
 * named "=HYPERLINK(...)" shows as text instead of running. Codes never start with these.
 */
export function csvCell(value: string | null | undefined): string {
  let text = value ?? '';
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildCodesCsv(bundle: ExportBundle): string {
  const areas = new Map(bundle.areas.map((a) => [a.id, a.name]));
  const categories = new Map(bundle.categories.map((c) => [c.id, c.name]));
  const tags = new Map(bundle.tags.map((t) => [t.id, t.name]));
  const areaOf = (id: string | null) => (id ? (areas.get(id) ?? '') : '');

  const devices = [...bundle.devices].sort(
    (a, b) =>
      // By area (devices with no area last), then by name.
      Number(!a.areaId) - Number(!b.areaId) ||
      areaOf(a.areaId).localeCompare(areaOf(b.areaId)) ||
      (a.name ?? '').localeCompare(b.name ?? '')
  );

  const rows: string[][] = [[...CSV_COLUMNS]];
  for (const d of devices) {
    for (const code of d.codes) {
      const decoded = decodeStoredCode(code.protocol, code.qrPayload, code.manualCode);
      const pin = decoded?.protocol === 'zwave' ? decoded.decoded.pin : '';
      rows.push([
        d.name ?? d.model ?? d.manufacturer ?? '',
        areaOf(d.areaId),
        d.categoryId ? (categories.get(d.categoryId) ?? '') : '',
        PROTOCOL_LABELS[code.protocol],
        code.manualCode,
        pin,
        code.qrPayload ?? '',
        d.manufacturer ?? '',
        d.model ?? '',
        d.locationDetail ?? '',
        d.status,
        d.tags.map((t) => tags.get(t) ?? t).join(', '),
        d.notes ?? '',
        d.id,
      ]);
    }
  }
  // CRLF line ends and a UTF-8 byte-order mark: what Excel needs to read accents and
  // emoji correctly; Numbers, Sheets and importers accept it too.
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
