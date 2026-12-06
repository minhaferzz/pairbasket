import { createRoute, z } from '@hono/zod-openapi';
import {
  CreateDeviceSchema,
  DeviceSchema,
  PairingCodeError,
  PairingCodeInputSchema,
  ParseRequestSchema,
  ParseResponseSchema,
  UpdateDeviceSchema,
  lookupIdsFor,
  parsePairingInput,
  ProtocolSchema,
  type ParsedPairingCode,
} from '@pairbasket/shared';
import { jsonError, errorResponse, jsonResponse, jsonBody, IdParams, OkSchema } from '../http/openapi.js';
import { type App, type RouteContext } from './context.js';

/** Reading a pairing code, and devices with their codes: list, create, edit, delete, bulk and merge. */
export function registerDeviceRoutes(app: App, ctx: RouteContext): void {
  const { store, dcl, trash, copyPhoto } = ctx;

  // Stateless parse of any pairing code + DCL enrichment (Matter) + duplicate check
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/parse',
      tags: ['Codes'],
      summary: 'Parse a Matter, HomeKit or Z-Wave pairing code',
      description:
        'Accepts a scanned QR payload (MT:, X-HM://, or a Z-Wave code starting 90) or typed digits. ' +
        'Typed digits are read by length (8 HomeKit, 11/21 Matter, 40 Z-Wave DSK) unless `protocol` says otherwise.',
      request: {
        body: jsonBody(ParseRequestSchema),
      },
      responses: {
        200: jsonResponse('Parsed pairing code', ParseResponseSchema),
        422: errorResponse('Not a valid pairing code (INVALID_PAIRING_CODE)'),
      },
    }),
    async (c) => {
      const { payload, protocol } = c.req.valid('json');
      let parsed: ParsedPairingCode;
      try {
        parsed = parsePairingInput(payload, protocol);
      } catch (err) {
        if (err instanceof PairingCodeError) return c.json(invalidCodeError(err), 422);
        throw err;
      }

      const owner = store.findCodeOwner(parsed);
      let dclResult = null;
      let allPayloads: z.infer<typeof ParseResponseSchema>['allPayloads'] = [];
      if (parsed.protocol === 'matter') {
        const vid = parsed.decoded.vendorId ?? null;
        const pid = parsed.decoded.productId ?? null;
        dclResult = vid != null && pid != null ? await dcl.lookup(vid, pid) : null;
        allPayloads = parsed.matterPayloads.map((item) => ({
          qrPayload: item.kind === 'qr' ? item.qrPayload : null,
          manualCode: item.manualCode,
          vendorId: item.vendorId ?? null,
          productId: item.productId ?? null,
          discriminator: item.kind === 'qr' ? item.discriminator : null,
          shortDiscriminator: item.shortDiscriminator,
          passcode: item.passcode,
          serialNumber: item.kind === 'qr' ? (item.serialNumber ?? null) : null,
        }));
      }

      const { inputType, protocol: p, qrPayload, manualCode, decoded } = parsed;
      return c.json(
        {
          inputType,
          code: { protocol: p, qrPayload, manualCode, decoded } as z.infer<typeof ParseResponseSchema>['code'],
          allPayloads,
          dcl: dclResult,
          duplicateDeviceId: owner?.deviceId ?? null,
          duplicateBlocking: owner?.blocking ?? false,
        },
        200
      );
    }
  );

  const invalidCodeError = (err: PairingCodeError) =>
    jsonError('INVALID_PAIRING_CODE', err.message, err.protocol ? { protocol: err.protocol } : undefined);

  /** Live devices only, unless includeDeleted: a trashed device is "not found" to every write path. */
  const getDeviceById = (id: string, opts: { includeDeleted?: boolean } = {}) => store.getDevice(id, opts);

  // List devices
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/devices',
      tags: ['Devices'],
      summary: 'List devices with optional filters and delta sync',
      request: {
        query: z.object({
          updatedSince: z.string().optional(),
          unsorted: z.string().optional(),
          areaId: z.string().optional(),
          categoryId: z.string().optional(),
          tag: z.string().optional(),
          status: z.enum(['active', 'storage', 'retired']).optional(),
          /** Devices with at least one code for this protocol. */
          protocol: ProtocolSchema.optional(),
          q: z.string().optional(),
        }),
      },
      responses: {
        200: jsonResponse('List of devices', z.array(DeviceSchema)),
      },
    }),
    (c) => {
      const query = c.req.valid('query');
      const devices = store.listDevices({
        updatedSince: query.updatedSince,
        unsorted: query.unsorted === 'true',
        areaId: query.areaId,
        categoryId: query.categoryId,
        tag: query.tag,
        status: query.status,
        protocol: query.protocol,
        q: query.q,
      });
      return c.json(devices, 200);
    }
  );

  // Create device
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices',
      tags: ['Devices'],
      summary: 'Create a device with one or more pairing codes',
      request: {
        body: jsonBody(CreateDeviceSchema),
      },
      responses: {
        201: jsonResponse('Created device', DeviceSchema),
        409: errorResponse('Duplicate pairing code'),
        422: errorResponse('A code is not valid (INVALID_PAIRING_CODE), or an area/category no longer exists'),
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      // The maker and model come from the DCL when they weren't typed and the codes say who made it.
      const ids = lookupIdsFor(body.codes);
      const lookup =
        ids && (!body.manufacturer?.trim() || !body.model?.trim())
          ? await dcl.lookup(ids.vendorId, ids.productId)
          : null;
      const device = store.createDevice(body, { lookup });
      return c.json(device, 201);
    }
  );

  // Get single device
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/devices/{id}',
      tags: ['Devices'],
      summary: 'Get a single device by ID',
      request: { params: IdParams },
      responses: {
        200: jsonResponse('Device found', DeviceSchema),
        404: errorResponse('Not found'),
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const device = getDeviceById(id);
      if (!device) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
      return c.json(device, 200);
    }
  );

  // Update device
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/devices/{id}',
      tags: ['Devices'],
      summary: 'Update device metadata, area, category, tags, or notes',
      description:
        'Only the fields sent change. `external` sets the device’s id in one other system, `{ "source": "hubitat", "id": "42" }`, replacing the id it had from that source, or forgets it with `{ "source": "hubitat", "id": null }`. Its ids from other systems stay. An id another device has from that source is refused with `409 EXTERNAL_ID_TAKEN`, and more than 20 systems on one device with `422 TOO_MANY_EXTERNAL_IDS`.',
      request: {
        params: IdParams,
        body: jsonBody(UpdateDeviceSchema),
      },
      responses: {
        200: jsonResponse('Updated device', DeviceSchema),
        404: errorResponse('Not found'),
        409: errorResponse(
          'Another device already has this pairing code (DUPLICATE_PAYLOAD), or already has that id from that source (EXTERNAL_ID_TAKEN)'
        ),
        422: errorResponse('Invalid payload, or linked to more systems than a device can be (TOO_MANY_EXTERNAL_IDS)'),
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const device = store.updateDevice(id, c.req.valid('json'));
      return c.json(device, 200);
    }
  );

  // Add one code to a device (the Re-pair view's "Add a code")
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/{id}/codes',
      tags: ['Codes'],
      summary: 'Add a pairing code to a device',
      request: {
        params: IdParams,
        body: jsonBody(PairingCodeInputSchema),
      },
      responses: {
        201: jsonResponse('The device, with the new code last', DeviceSchema),
        404: errorResponse('Not found'),
        409: errorResponse('Another device (or this one) already has this code'),
        422: errorResponse('Not a valid pairing code, or the device already has the maximum number of codes'),
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      const device = store.addCode(id, c.req.valid('json'));
      return c.json(device, 201);
    }
  );

  // Remove one code from a device
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/devices/{id}/codes/{codeId}',
      tags: ['Codes'],
      summary: 'Remove a pairing code from a device',
      description:
        'A device keeps at least one code: removing the last one is refused (LAST_CODE). Delete the device instead.',
      request: { params: z.object({ id: z.string(), codeId: z.string() }) },
      responses: {
        200: jsonResponse('The device without that code', DeviceSchema),
        404: errorResponse('Device or code not found'),
        422: errorResponse("That is the device's only code"),
      },
    }),
    (c) => {
      const { id, codeId } = c.req.valid('param');
      const device = store.removeCode(id, codeId);
      return c.json(device, 200);
    }
  );

  // Delete device
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/devices/{id}',
      tags: ['Devices'],
      summary: 'Move a device to Trash (restorable until purged)',
      description:
        'Soft delete: the device and its photos are kept in Trash for TRASH_RETENTION_DAYS, then purged. ' +
        'Use POST /api/v1/trash/{id}/restore to undo, or DELETE /api/v1/trash/{id} to purge immediately.',
      request: { params: IdParams },
      responses: {
        200: jsonResponse('Moved to Trash', OkSchema),
        404: errorResponse('Not found'),
      },
    }),
    (c) => {
      const { id } = c.req.valid('param');
      if (trash.softDelete([id]).length === 0) {
        return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
      }
      return c.json({ ok: true as const }, 200);
    }
  );

  // Bulk update devices
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/bulk',
      tags: ['Devices'],
      summary: 'Bulk update area, category, status, or append tags on multiple devices',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                ids: z.array(z.string()).min(1),
                areaId: z.string().nullable().optional(),
                categoryId: z.string().nullable().optional(),
                status: z.enum(['active', 'storage', 'retired']).optional(),
                addTags: z.array(z.string().trim().min(1).max(60)).optional(),
              }),
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated count',
          content: { 'application/json': { schema: z.object({ updated: z.number().int() }) } },
        },
        422: errorResponse('Referenced area or category does not exist'),
      },
    }),
    (c) => {
      const { ids, ...changes } = c.req.valid('json');
      const updated = store.bulkUpdate(ids, changes);
      return c.json({ updated }, 200);
    }
  );

  // Bulk delete devices
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/bulk-delete',
      tags: ['Devices'],
      summary: 'Move multiple devices to Trash (restorable until purged)',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                ids: z.array(z.string()).min(1),
              }),
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Deleted count',
          content: { 'application/json': { schema: z.object({ deleted: z.number().int() }) } },
        },
      },
    }),
    (c) => {
      const { ids } = c.req.valid('json');
      const deleted = trash.softDelete(ids).length;
      return c.json({ deleted }, 200);
    }
  );

  // Merge: one device with every sticker's code (e.g. a device scanned twice while scanning several)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/devices/merge',
      tags: ['Devices'],
      summary: 'Merge devices into one, keeping every code',
      description:
        "Moves the other devices' codes onto `targetId`, fills its empty fields from them, combines notes and " +
        'tags, copies a photo it lacks, then moves the other devices to Trash as a backup.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                targetId: z.string().min(1),
                sourceIds: z.array(z.string().min(1)).min(1).max(20),
              }),
            },
          },
        },
      },
      responses: {
        200: jsonResponse('The merged device', DeviceSchema),
        404: errorResponse('A device was not found'),
        422: errorResponse('Nothing to merge, or more codes than a device can hold (TOO_MANY_CODES)'),
      },
    }),
    (c) => {
      const { targetId, sourceIds } = c.req.valid('json');
      const merged = store.mergeDevices(targetId, sourceIds, copyPhoto);
      return c.json(merged, 200);
    }
  );
}
