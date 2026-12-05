import { createRoute, z } from '@hono/zod-openapi';
import { ZWaveJsUiImportRequestSchema, ZWaveJsUiImportResultSchema } from '@pairbasket/shared';
import { jsonBody, jsonResponse } from '../http/openapi.js';
import type { App, RouteContext } from './context.js';

/** Bringing codes in from other smart-home tools (Settings › Integrations). */
export function registerIntegrationRoutes(app: App, ctx: RouteContext): void {
  const { config, store } = ctx;

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/import/zwave-js-ui',
      tags: ['Integrations'],
      summary: 'Import Z-Wave SmartStart entries exported from Z-Wave JS UI',
      description:
        'Takes the `provisioningEntries.json` that Z-Wave JS UI’s SmartStart page exports: an array of entries, each with a `dsk` and optionally `name`, `location`, `manufacturer` and `label`. Each entry becomes a device with one Z-Wave code (the DSK), named from `name` (else `label`), in the area named by `location` (matched by name, else created). An entry whose DSK is already saved, scanned or typed, is left as it is; one in Trash comes back. `dryRun=true` reports what would happen to each entry without saving. To import some entries only, send just those.',
      request: {
        query: z.object({
          dryRun: z.enum(['true', 'false']).optional().default('false'),
        }),
        body: jsonBody(ZWaveJsUiImportRequestSchema),
      },
      responses: {
        200: jsonResponse('What happened, or would happen, to each entry', ZWaveJsUiImportResultSchema),
      },
    }),
    (c) => {
      const { dryRun } = c.req.valid('query');
      const result = store.importZWaveJsUi(c.req.valid('json'), {
        dryRun: dryRun === 'true',
        appVersion: config.appVersion,
      });
      return c.json(result, 200);
    }
  );
}
