import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRoute, z } from '@hono/zod-openapi';
import {
  ExportBundleSchema,
  ImportBundleSchema,
  buildCodesCsv,
  BackupLogItemSchema,
  ImportSummarySchema,
} from '@pairbasket/shared';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { jsonError, errorResponse, jsonResponse, jsonBody, IdParams } from '../http/openapi.js';
import { buildExportBundle } from '../services/exportImport.js';
import { fromPhoneKey, type App, type RouteContext } from './context.js';

/** One file of a streamed ZIP, read when its turn comes. */
interface ZipSource {
  name: string;
  /** Null to leave it out (a photo deleted since). */
  read: () => Promise<Uint8Array | null>;
  /** JSON is compressed; photos (JPEG, PNG) already are, so they're stored as they are. */
  compress: boolean;
}

/**
 * A ZIP written as it's sent, one file at a time: the next is read only once the download
 * has taken the last, so a vault with many photos isn't held in memory, and storing photos
 * as they are leaves no compressing to hold up other requests.
 */
export function zipStream(sources: ZipSource[]): ReadableStream<Uint8Array> {
  const ready: Uint8Array[] = [];
  let finished = false;
  let failure: Error | null = null;
  // fflate's Zip, ZipPassThrough and ZipDeflate call back synchronously, within push/end.
  const zip = new Zip((err, chunk, final) => {
    if (err) failure = err;
    else {
      ready.push(chunk);
      if (final) finished = true;
    }
  });
  let next = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!ready.length && !finished) {
          const source = sources[next++];
          if (!source) {
            zip.end();
          } else {
            const data = await source.read();
            if (!data) continue;
            const entry = source.compress ? new ZipDeflate(source.name, { level: 6 }) : new ZipPassThrough(source.name);
            zip.add(entry);
            entry.push(data, true);
          }
          if (failure) throw failure;
        }
      } catch (err) {
        controller.error(err);
        return;
      }
      for (const chunk of ready.splice(0)) controller.enqueue(chunk);
      if (finished) controller.close();
    },
    cancel() {
      zip.terminate();
    },
  });
}

/** Export, restore and the backup snapshots. */
export function registerBackupRoutes(app: App, ctx: RouteContext): void {
  const { config, sqlite, store, backup, uploads, homeAssistant, mirror } = ctx;

  // Export (JSON or ZIP). A plain route for the same reason as the image routes: it streams a
  // file download. Documented here so it appears in the OpenAPI document.
  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/api/v1/export',
    tags: ['Backup & Export'],
    summary: 'Download every device as a backup',
    description:
      'Returns every device not in Trash, with areas, categories and tags, as an attachment. `format=json` (default) is the backup bundle accepted by `POST /api/v1/import`; `format=zip` wraps it as `vault.json` together with the photos under `uploads/`; `format=csv` is a spreadsheet with one row per code (Device, Area, Category, Protocol, Code, PIN, QR text, …), for spreadsheets, password managers and scripts. CSV is export-only.',
    request: {
      query: z.object({
        format: z.enum(['json', 'zip', 'csv']).optional().openapi({ description: 'Defaults to json' }),
      }),
    },
    responses: {
      200: {
        description: 'Export file (Content-Disposition: attachment)',
        content: {
          'application/json': { schema: ExportBundleSchema },
          'application/zip': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
          'text/csv': { schema: z.string().openapi({ type: 'string' }) },
        },
      },
    },
  });
  app.get('/api/v1/export', async (c) => {
    const requested = c.req.query('format');
    const format = requested === 'zip' || requested === 'csv' ? requested : 'json';
    const bundle = buildExportBundle(sqlite, config.appVersion);
    const dateSlug = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      return c.body(buildCodesCsv(bundle), 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="pairbasket-codes-${dateSlug}.csv"`,
      });
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(bundle, null, 2) + '\n');

    if (format === 'json') {
      return c.body(jsonBytes, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="pairbasket-export-${dateSlug}.json"`,
      });
    }

    const sources: ZipSource[] = [{ name: 'vault.json', read: async () => jsonBytes, compress: true }];
    const imageRows = sqlite
      .prepare(
        'SELECT sticker_image_path AS sticker, device_image_path AS device FROM devices WHERE deleted_at IS NULL AND (sticker_image_path IS NOT NULL OR device_image_path IS NOT NULL)'
      )
      .all() as { sticker: string | null; device: string | null }[];
    const names = new Set<string>();
    for (const row of imageRows) {
      for (const rel of [row.sticker, row.device]) {
        const imgPath = rel ? uploads.tryFile(rel) : null;
        const name = rel ? `uploads/${path.basename(rel)}` : '';
        if (!imgPath || names.has(name)) continue;
        names.add(name);
        sources.push({
          name,
          read: async () => (fs.existsSync(imgPath) ? new Uint8Array(await fsp.readFile(imgPath)) : null),
          compress: false,
        });
      }
    }

    return c.body(zipStream(sources), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="pairbasket-export-${dateSlug}.zip"`,
    });
  });

  // Import (with dry-run preview & deduplication)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/import',
      tags: ['Backup & Export'],
      summary: 'Import a PairBasket JSON export bundle',
      description:
        'Accepts current exports (schemaVersion 2) and older ones (schemaVersion 1, one Matter code per device). Home Assistant devices ignored in the export (`homeAssistantIgnored`) are added to the ignore list.',
      request: {
        query: z.object({
          dryRun: z.enum(['true', 'false']).optional().default('false'),
          strategy: z.enum(['skip', 'overwrite']).optional().default('skip'),
        }),
        body: jsonBody(ImportBundleSchema),
      },
      responses: {
        200: jsonResponse('Import summary', ImportSummarySchema),
      },
    }),
    (c) => {
      const { dryRun, strategy } = c.req.valid('query');
      const bundle = c.req.valid('json');
      const summary = store.importBundle(bundle, {
        dryRun: dryRun === 'true',
        strategy,
      });
      // Home Assistant devices set aside in the backup are set aside here too, alongside any
      // already ignored.
      if (dryRun !== 'true' && bundle.schemaVersion === 2 && bundle.homeAssistantIgnored?.length) {
        homeAssistant.settings.updateIgnored(bundle.homeAssistantIgnored, []);
        mirror.schedule();
      }
      return c.json(summary, 200);
    }
  );

  // Backups
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/backups',
      tags: ['Backup & Export'],
      summary: 'List recent SQLite + JSON snapshots',
      responses: {
        200: jsonResponse('Backup logs', z.array(BackupLogItemSchema)),
      },
    }),
    (c) => {
      return c.json(backup.listLogs(), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/backups/now',
      tags: ['Backup & Export'],
      summary: 'Trigger an immediate WAL-safe SQLite + JSON snapshot',
      responses: {
        200: jsonResponse('Backup result', BackupLogItemSchema),
      },
    }),
    async (c) => {
      const log = await backup.runSnapshot('manual');
      return c.json(log, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/backups/{id}/download',
      tags: ['Backup & Export'],
      summary: 'Download a stored SQLite or JSON snapshot by backup log ID',
      request: {
        params: IdParams,
        query: z.object({ format: z.enum(['db', 'json']).default('json') }),
      },
      responses: {
        200: { description: 'Snapshot file attachment' },
        403: errorResponse('The database copy, asked for with a phone key'),
        404: errorResponse('Snapshot file not found'),
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { format } = c.req.valid('query');
      // The database copy holds the main API key, so it isn't a phone's to take. The .json
      // backup has only the vault (devices and lists).
      if (format === 'db' && fromPhoneKey(c)) {
        return c.json(
          jsonError('FORBIDDEN', 'The database copy holds the server’s API key, so it downloads only in the web app.'),
          403
        );
      }
      const resolved = backup.resolveSnapshotFile(id, format);
      if (!resolved) {
        return c.json(jsonError('NOT_FOUND', 'Snapshot file not found'), 404);
      }
      // Stream rather than read: a .db snapshot is the largest file the app serves, and a
      // synchronous read would stall every other request (healthcheck included) meanwhile.
      const stat = await fsp.stat(resolved.fullPath);
      const stream = Readable.toWeb(fs.createReadStream(resolved.fullPath)) as ReadableStream<Uint8Array>;
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'application/x-sqlite3',
          'Content-Length': String(stat.size),
          'Content-Disposition': `attachment; filename="${resolved.filename}"`,
        },
      });
    }
  );
}
