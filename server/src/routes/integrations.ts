import { createRoute, z } from '@hono/zod-openapi';
import {
  ScriptImportQuerySchema,
  ScriptImportRequestSchema,
  ScriptImportResultSchema,
  ZWaveJsUiImportRequestSchema,
  ZWaveJsUiImportResultSchema,
} from '@pairbasket/shared';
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
        'Takes the `provisioningEntries.json` that Z-Wave JS UI’s SmartStart page exports: an array of entries, each with a `dsk` and optionally `name`, `location`, `manufacturer` and `label`. Each entry becomes a device with one Z-Wave code (the DSK), named from `name` (else `label`), in the area named by `location` (matched by name, else created). An entry whose DSK is already saved, scanned or typed, is left as it is; one in Trash comes back, unless another of that device’s codes is on a live device now (`trashBlocked`, left in Trash). Of several devices in Trash with the DSK, the one deleted last comes back. `dryRun=true` reports what would happen to each entry without saving. To import some entries only, send just those.',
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

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/import/devices',
      tags: ['Integrations'],
      summary: 'Import devices from a script',
      description:
        'Takes an array of devices. Only `codes` is required; `area`, `category` and `tags` are names, matched (any case) or created. Each device is matched to a saved one by its `id` (your id, kept apart from PairBasket’s and from other sources’; a device’s own `source`, else the query’s), then by code; a typed HomeKit code counts only when one saved device has it. `strategy=skip` leaves a saved device as it is, and one deleted in PairBasket stays in Trash; `strategy=overwrite` writes the fields sent, keeps the ones left out, only adds codes, and brings a device back from Trash. When PairBasket can’t tell which device one is, it changes nothing and reports `check` with the reason. `dryRun=true` reports what would happen to each device without saving.',
      request: {
        query: ScriptImportQuerySchema.extend({
          dryRun: z.enum(['true', 'false']).optional().default('false'),
        }),
        body: jsonBody(ScriptImportRequestSchema),
      },
      responses: {
        200: jsonResponse('What happened, or would happen, to each device', ScriptImportResultSchema),
      },
    }),
    (c) => {
      const { dryRun, strategy, source } = c.req.valid('query');
      return c.json(store.importDevices(c.req.valid('json'), { dryRun: dryRun === 'true', strategy, source }), 200);
    }
  );
}
