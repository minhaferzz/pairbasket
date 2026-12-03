import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { z } from '@hono/zod-openapi';
import { ApiErrorSchema, IMAGE_EXTENSIONS, imageType } from '@pairbasket/shared';
import { jsonError, jsonResponse, OkSchema } from '../http/openapi.js';
import { type App, type RouteContext } from './context.js';

/** Device photos: upload, download (with an ETag) and delete. */
export function registerImageRoutes(app: App, ctx: RouteContext): void {
  const { store, uploads } = ctx;

  // Device Images (upload / serve with ETag / delete)
  //
  // These three handlers stay plain Hono routes because they take multipart uploads and
  // return raw bytes, which zod request validation adds nothing to. They are still described
  // in the OpenAPI document so generated clients, such as the mobile app's photo sync, can
  // see them.
  const imageParams = z.object({
    id: z.string().openapi({ param: { name: 'id', in: 'path' }, description: 'Device ID' }),
    kind: z.enum(['sticker', 'device']).openapi({
      param: { name: 'kind', in: 'path' },
      description: 'Which photo: the pairing sticker or the device itself',
    }),
  });
  const jsonErr = (description: string) => ({
    description,
    content: { 'application/json': { schema: ApiErrorSchema } },
  });
  app.openAPIRegistry.registerPath({
    method: 'post',
    path: '/api/v1/devices/{id}/images/{kind}',
    tags: ['Images'],
    summary: 'Upload or replace a device photo',
    description:
      "Multipart upload with a single `file` field (PNG, WebP or JPEG, up to 10 MB). Replaces and deletes any previous photo of the same kind, and bumps the device's `updatedAt`.",
    request: {
      params: imageParams,
      body: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: z.object({ file: z.string().openapi({ type: 'string', format: 'binary' }) }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Stored',
        content: {
          'application/json': { schema: z.object({ ok: z.literal(true), path: z.string() }) },
        },
      },
      400: jsonErr('Bad kind, missing file, or file empty or over 10 MB'),
      404: jsonErr('Device not found (or in Trash)'),
    },
  });
  app.openAPIRegistry.registerPath({
    method: 'get',
    path: '/api/v1/devices/{id}/images/{kind}',
    tags: ['Images'],
    summary: 'Download a device photo',
    description:
      'Returns the image bytes with a content-hash `ETag`. Send it back as `If-None-Match` to get a 304 when the photo has not changed. Photos of devices in Trash stay readable until purged.',
    request: {
      params: imageParams,
      headers: z.object({
        'if-none-match': z.string().optional().openapi({ description: 'ETag from an earlier download' }),
      }),
    },
    responses: {
      200: {
        description: 'Image bytes',
        headers: {
          ETag: { description: 'Content hash of the image', schema: { type: 'string' } },
          'Cache-Control': { description: 'private, max-age=3600', schema: { type: 'string' } },
        },
        content: {
          'image/jpeg': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
          'image/png': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
          'image/webp': { schema: z.string().openapi({ type: 'string', format: 'binary' }) },
        },
      },
      304: { description: 'Not modified since the ETag given in If-None-Match' },
      400: jsonErr('Bad kind'),
      404: jsonErr('Device has no photo of this kind, or the file is missing'),
    },
  });
  app.openAPIRegistry.registerPath({
    method: 'delete',
    path: '/api/v1/devices/{id}/images/{kind}',
    tags: ['Images'],
    summary: 'Remove a device photo',
    request: { params: imageParams },
    responses: {
      200: jsonResponse('Removed (also when there was no photo)', OkSchema),
      400: jsonErr('Bad kind'),
      404: jsonErr('Device not found (or in Trash)'),
    },
  });
  app.post('/api/v1/devices/:id/images/:kind', async (c) => {
    const id = c.req.param('id');
    const kind = c.req.param('kind');
    if (kind !== 'sticker' && kind !== 'device') {
      return c.json(jsonError('BAD_REQUEST', 'Image kind must be "sticker" or "device"'), 400);
    }
    const existing = store.getDevice(id);
    if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);

    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return c.json(jsonError('BAD_REQUEST', 'Missing "file" field in multipart form-data'), 400);
    }

    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) {
      return c.json(jsonError('BAD_REQUEST', 'Image must be between 1 byte and 10 MB'), 400);
    }
    // The type comes from the file's own bytes, not the name or Content-Type it was sent with.
    const type = imageType(buf);
    if (!type) {
      return c.json(jsonError('UNSUPPORTED_IMAGE', 'Photos must be JPEG, PNG or WebP.'), 415);
    }
    const ext = IMAGE_EXTENSIONS[type];
    // A random name: the device id comes from the client (sync lets an app choose it).
    const filename = uploads.newName(kind, ext);
    await fsp.writeFile(uploads.file(filename), buf);

    const prevPath = store.setPhotoPath(id, kind, filename);
    if (prevPath) {
      await uploads.remove(prevPath);
    }
    return c.json({ ok: true, path: filename }, 200);
  });

  app.get('/api/v1/devices/:id/images/:kind', async (c) => {
    const id = c.req.param('id');
    const kind = c.req.param('kind');
    if (kind !== 'sticker' && kind !== 'device') {
      return c.json(jsonError('BAD_REQUEST', 'Image kind must be "sticker" or "device"'), 400);
    }
    const existing = store.getDevice(id, { includeDeleted: true });
    const relPath = kind === 'sticker' ? existing?.stickerImagePath : existing?.deviceImagePath;
    if (!existing || !relPath) return c.json(jsonError('NOT_FOUND', 'Image not found'), 404);

    const fullPath = uploads.tryFile(relPath);
    if (!fullPath || !fs.existsSync(fullPath)) return c.json(jsonError('NOT_FOUND', 'Image file missing'), 404);

    const data = await fsp.readFile(fullPath);
    const etag = `"${crypto.createHash('sha1').update(data).digest('hex')}"`;
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304);
    }
    const contentType = relPath.endsWith('.png')
      ? 'image/png'
      : relPath.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';

    return c.body(data, 200, {
      'Content-Type': contentType,
      ETag: etag,
      'Cache-Control': 'private, max-age=3600',
    });
  });

  app.delete('/api/v1/devices/:id/images/:kind', async (c) => {
    const id = c.req.param('id');
    const kind = c.req.param('kind');
    if (kind !== 'sticker' && kind !== 'device') {
      return c.json(jsonError('BAD_REQUEST', 'Image kind must be "sticker" or "device"'), 400);
    }
    const existing = store.getDevice(id);
    if (!existing) return c.json(jsonError('NOT_FOUND', 'Device not found'), 404);
    const relPath = store.setPhotoPath(id, kind, null);
    await uploads.remove(relPath);
    return c.json({ ok: true }, 200);
  });
}
