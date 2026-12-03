import { createRoute, z } from '@hono/zod-openapi';
import { PullResponseSchema, PushRequestSchema, PushResponseSchema } from '@pairbasket/shared';
import { jsonResponse, jsonBody } from '../http/openapi.js';
import { type App, type RouteContext } from './context.js';

/** Sync, for clients that keep their own copy of the vault (the mobile app). */
export function registerSyncRoutes(app: App, ctx: RouteContext): void {
  const { config, sync, uploads, copyPhoto } = ctx;

  // Sync, for clients that keep their own copy of the vault (the mobile app)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/sync/pull',
      tags: ['Sync'],
      summary: 'Changes after a cursor',
      description:
        'Every device, area, category and tag changed after `since`, and the ones deleted for good (tombstones), ' +
        'oldest first. Save `nextSeq` and pull again from it while `hasMore`. Start with `since=0`. When ' +
        '`resetRequired` is true, deletions newer than the cursor were dropped: pull again from 0, keeping any ' +
        'changes not yet pushed.',
      request: {
        query: z.object({
          since: z.coerce.number().int().min(0).optional().default(0),
          limit: z.coerce.number().int().min(1).max(1000).optional().default(500),
        }),
      },
      responses: {
        200: jsonResponse('A page of changes', PullResponseSchema),
      },
    }),
    (c) => {
      const { since, limit } = c.req.valid('query');
      return c.json(sync.pull(since, limit), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/sync/push',
      tags: ['Sync'],
      summary: "Apply a client's changes",
      description:
        'Applies operations in order, each on its own, and answers each: `applied`; `merged` into the existing ' +
        'record whose id is returned (the same pairing code saved elsewhere, or a name already in use; later ops ' +
        'in the push use that id); `gone` (deleted for good); or `invalid` with a code and message. An op id ' +
        'already handled for this `clientId` gets its first answer again, so a push can be retried safely. ' +
        '`dryRun=true` answers without saving anything.',
      request: {
        query: z.object({ dryRun: z.enum(['true', 'false']).optional().default('false') }),
        body: jsonBody(PushRequestSchema),
      },
      responses: {
        200: jsonResponse('One result per operation', PushResponseSchema),
      },
    }),
    async (c) => {
      const dryRun = c.req.valid('query').dryRun === 'true';
      const { results, purged } = sync.push(c.req.valid('json'), { dryRun, copyPhoto });
      if (!dryRun) {
        // Files go after the rows, as with Trash: a crash leaves an orphaned photo, never a
        // device pointing at a missing file.
        for (const row of purged) {
          for (const rel of [row.sticker, row.device]) {
            await uploads.remove(rel);
          }
        }
        sync.capTombstones(config.syncTombstoneMax);
      }
      return c.json({ results, dryRun }, 200);
    }
  );
}
