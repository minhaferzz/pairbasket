import { createRoute, z } from '@hono/zod-openapi';
import { DeviceSchema, RestoreResponseSchema, TrashedDeviceSchema } from '@pairbasket/shared';
import { jsonError, errorResponse, jsonResponse, IdParams, OkSchema } from '../http/openapi.js';
import { type App, type RouteContext } from './context.js';

/** Trash: list, restore, purge. */
export function registerTrashRoutes(app: App, ctx: RouteContext): void {
  const { store, trash } = ctx;

  // Trash (soft-deleted devices): list, restore, purge

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/trash',
      tags: ['Trash'],
      summary: 'List devices in Trash, most recently deleted first',
      responses: {
        200: jsonResponse('Trashed devices', z.array(TrashedDeviceSchema)),
      },
    }),
    (c) => {
      const items = store.listTrash().map((d) => ({
        ...d,
        deletedAt: d.deletedAt!,
        purgeAt: trash.purgeAt(d.deletedAt!),
      }));
      return c.json(items, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/trash/{id}/restore',
      tags: ['Trash'],
      summary: 'Restore a device from Trash',
      request: { params: IdParams },
      responses: {
        200: jsonResponse('Restored device', DeviceSchema),
        404: errorResponse('Not in Trash'),
        409: errorResponse('A live device already uses this pairing code'),
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const result = trash.restore(id);
      if (!result.ok) {
        if (result.reason === 'duplicate') {
          return c.json(
            jsonError(
              'DUPLICATE_PAYLOAD',
              'Another device already uses this pairing code, so this one cannot be restored. Delete or edit that device first.',
              { existingDeviceId: result.existingDeviceId }
            ),
            409
          );
        }
        return c.json(jsonError('NOT_FOUND', 'Device is not in Trash'), 404);
      }
      return c.json(store.getDevice(id)!, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/trash/restore',
      tags: ['Trash'],
      summary: 'Restore several devices from Trash (e.g. undo a bulk delete)',
      request: {
        body: {
          content: { 'application/json': { schema: z.object({ ids: z.array(z.string()).min(1) }) } },
        },
      },
      responses: {
        200: jsonResponse('Restore outcome', RestoreResponseSchema),
      },
    }),
    (c) => {
      const { ids } = c.req.valid('json');
      const { restored, conflicts } = store.restoreMany(ids);
      return c.json({ restored, conflicts }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/trash/{id}',
      tags: ['Trash'],
      summary: 'Permanently delete one device from Trash, including its photos',
      request: { params: IdParams },
      responses: {
        200: jsonResponse('Purged', OkSchema),
        404: errorResponse('Not in Trash'),
      },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      if ((await trash.purge([id])) === 0) {
        return c.json(jsonError('NOT_FOUND', 'Device is not in Trash'), 404);
      }
      return c.json({ ok: true as const }, 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/trash',
      tags: ['Trash'],
      summary: 'Empty the Trash (permanently delete every trashed device)',
      responses: {
        200: {
          description: 'Purged count',
          content: { 'application/json': { schema: z.object({ purged: z.number().int() }) } },
        },
      },
    }),
    async (c) => {
      const purged = await trash.purge();
      return c.json({ purged }, 200);
    }
  );
}
