import { csvCell, encodeHomeKitQr, encodeZWaveQr } from '@pairbasket/shared';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPairBasketServer, type ServerContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';
const HK_QR = encodeHomeKitQr({ setupCode: '482-91-357', setupId: 'AB12', category: 7 });
const DSK = '18234-50219-33781-04456-29903-61127-08845-52390';
const ZW_QR = encodeZWaveQr({ dsk: DSK, manufacturerId: 0x0371, productType: 2, productId: 7 });

const dirs: string[] = [];
const contexts: ServerContext[] = [];
afterEach(() => {
  while (contexts.length) contexts.pop()!.close();
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pairbasket-csv-'));
  dirs.push(dir);
  const ctx = createPairBasketServer(
    loadConfig({ dataDir: dir, dclLookupEnabled: false, autoJsonMirror: false, webDistDir: path.join(dir, 'none') })
  );
  contexts.push(ctx);
  return ctx;
}

async function post(ctx: ServerContext, url: string, body: unknown) {
  const res = await ctx.app.request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as any;
}

/** A small RFC 4180 reader, to check the file the way a spreadsheet would read it. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  return rows;
}

describe('CSV export', () => {
  it('writes one row per code, sorted by area, with PIN, QR text and safe quoting', async () => {
    const ctx = server();
    const office = await post(ctx, '/api/v1/areas', { name: 'Office' });
    const hallway = await post(ctx, '/api/v1/areas', { name: 'Hallway' });
    await post(ctx, '/api/v1/devices', {
      name: 'Eve Energy',
      areaId: office.id,
      categoryId: 'cat_plugs',
      codes: [{ payload: CHIP_QR }, { payload: HK_QR }],
      tagNames: ['Thread', 'Apple Home'],
      notes: 'Reset: hold 10 s, then "release".\nSecond line, with a comma',
    });
    await post(ctx, '/api/v1/devices', { name: 'Front Door Sensor', areaId: hallway.id, codes: [{ payload: ZW_QR }] });
    await post(ctx, '/api/v1/devices', { name: '=HYPERLINK("http://evil")', codes: [{ payload: '03145154' }] });
    const trashed = await post(ctx, '/api/v1/devices', { name: 'Gone', codes: [{ payload: '1003-040-6858' }] });
    await ctx.app.request(`/api/v1/devices/${trashed.id}`, { method: 'DELETE' });

    const res = await ctx.app.request('/api/v1/export?format=csv');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(
      /attachment; filename="pairbasket-codes-\d{4}-\d{2}-\d{2}\.csv"/
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM, for Excel
    const text = new TextDecoder().decode(bytes); // drops the BOM, as spreadsheets do

    const [header, ...rows] = parseCsv(text);
    expect(header).toEqual([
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
    ]);
    // 4 codes on live devices; the trashed device is left out. Hallway, Office, then no area.
    expect(rows.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['Front Door Sensor', 'Hallway', 'Z-Wave'],
      ['Eve Energy', 'Office', 'Matter'],
      ['Eve Energy', 'Office', 'HomeKit'],
      ['\'=HYPERLINK("http://evil")', '', 'HomeKit'],
    ]);
    const [zwave, matter, homekit] = rows;
    expect(zwave!.slice(4, 7)).toEqual([DSK, '18234', ZW_QR]);
    expect(matter!.slice(2, 7)).toEqual(['Plugs', 'Matter', '3497-011-2332', '', CHIP_QR]);
    expect(homekit!.slice(4, 7)).toEqual(['482-91-357', '', HK_QR]);
    expect(matter![11]).toBe('Apple Home, Thread');
    expect(matter![12]).toBe('Reset: hold 10 s, then "release".\nSecond line, with a comma');
  });

  it('an empty vault is just the header row', async () => {
    const text = await (await server().app.request('/api/v1/export?format=csv')).text();
    expect(parseCsv(text)).toHaveLength(1);
  });

  it('quotes and guards cells', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@user')).toBe("'@user");
    expect(csvCell(null)).toBe('');
  });
});
