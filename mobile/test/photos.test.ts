import { beforeEach, describe, expect, it } from 'vitest';

import { ApiClientError } from '@pairbasket/shared';

import { fitWithin, imageType } from '../src/lib/photos';
import { makePhone, makeServer } from './harness';

const CHIP_QR = 'MT:Y.K9042C00KA0648G00';

let server: ReturnType<typeof makeServer>;
let phone: ReturnType<typeof makePhone>;

/** The server's photo endpoints, writing downloads into this phone's folder as the app does. */
const photosFor = (p: typeof phone) => ({
  ...server.photos,
  async download(deviceId: string, name: string) {
    await server.photos.download(deviceId, name);
    p.files.contents.set(name, `download of ${deviceId}`);
    return true;
  },
});

/** A full sync, as the app runs it: the vault, then photos. */
async function sync(p = phone) {
  await p.sync.run(server.transport);
  await p.photos.sync(photosFor(p));
}

/** The server's sticker photo path for a device. */
const onServer = (id: string) => server.store.getDevice(id, { includeDeleted: true })?.stickerImagePath ?? null;

beforeEach(() => {
  server = makeServer();
  phone = makePhone();
});

describe('sticker photos on the phone alone', () => {
  it('are kept, replaced and removed, files and all', async () => {
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.photos.set(lamp.id, 'file:///picked/one.jpg', false);
    expect(Object.keys(phone.photos.all())).toEqual([lamp.id]);
    expect([...phone.files.contents.values()]).toEqual(['copy of file:///picked/one.jpg']);

    await phone.photos.set(lamp.id, 'file:///picked/two.jpg', false);
    expect([...phone.files.contents.values()]).toEqual(['copy of file:///picked/two.jpg']);

    phone.photos.remove(lamp.id, false);
    expect(phone.photos.all()).toEqual({});
    expect(phone.files.contents.size).toBe(0);
  });

  it('go with a device purged from Trash, and to the kept device of a merge', async () => {
    const a = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    const b = await phone.createDevice({ codes: [{ payload: '482-91-357', protocol: 'homekit' }] });
    await phone.photos.set(b.id, 'file:///picked/b.jpg', false);
    await phone.mergeDevices(a.id, [b.id]);
    expect(Object.keys(phone.photos.all())).toContain(a.id);

    await phone.emptyTrash();
    expect(Object.keys(phone.photos.all())).toEqual([a.id]);
    expect(phone.files.contents.size).toBe(1);
  });
});

describe('sticker photos with a server', () => {
  it('go up when a server is connected, and aren’t downloaded back', async () => {
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.photos.set(lamp.id, 'file:///picked/lamp.jpg', false);

    phone.sync.begin(phone.store, true);
    phone.photos.begin();
    await sync();
    expect(onServer(lamp.id)).toMatch(/^server-/);
    // The next pull carries the server's path for the photo the phone already has.
    await sync();
    expect(server.downloaded).toEqual([]);
    expect([...phone.files.contents.values()]).toEqual(['copy of file:///picked/lamp.jpg']);
  });

  it('come down when added or changed on the server, and go when removed there', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = server.store.createDevice({ codes: [{ payload: CHIP_QR }] });
    server.store.setPhotoPath(lamp.id, 'sticker', 'web-upload.jpg');
    await sync();
    expect(server.downloaded.map((d) => d.path)).toEqual(['web-upload.jpg']);
    expect(Object.keys(phone.photos.all())).toEqual([lamp.id]);

    server.store.setPhotoPath(lamp.id, 'sticker', 'web-upload-2.jpg');
    await sync();
    expect(server.downloaded.map((d) => d.path)).toEqual(['web-upload.jpg', 'web-upload-2.jpg']);
    expect(phone.files.contents.size).toBe(1);

    server.store.setPhotoPath(lamp.id, 'sticker', null);
    await sync();
    expect(phone.photos.all()).toEqual({});
    expect(phone.files.contents.size).toBe(0);
  });

  it('send a photo taken or removed on the phone', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.photos.set(lamp.id, 'file:///camera/1.jpg', true);
    await sync();
    expect(onServer(lamp.id)).toMatch(/^server-/);

    phone.photos.remove(lamp.id, true);
    await sync();
    expect(onServer(lamp.id)).toBeNull();
    expect(phone.photos.all()).toEqual({});
  });

  it('keep the server’s photo when both sides have one for a device', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = server.store.createDevice({ codes: [{ payload: CHIP_QR }] });
    await sync();
    server.store.setPhotoPath(lamp.id, 'sticker', 'web.jpg');
    // The phone adds one before it has seen the server's.
    await phone.photos.set(lamp.id, 'file:///camera/phone.jpg', true);
    await phone.sync.run(server.transport);
    await phone.photos.sync(photosFor(phone));
    expect(onServer(lamp.id)).toBe('web.jpg');
    expect(server.downloaded.map((d) => d.path)).toEqual(['web.jpg']);
  });

  it('wait on the phone while the server can’t be reached', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.sync.run(server.transport);
    await phone.photos.set(lamp.id, 'file:///camera/1.jpg', true);
    server.setDown(true);
    await expect(phone.photos.sync(photosFor(phone))).rejects.toThrow('Couldn’t reach');
    server.setDown(false);
    await sync();
    expect(onServer(lamp.id)).toMatch(/^server-/);
  });

  it('aren’t sent again once the server refuses the photo itself', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.sync.run(server.transport);
    await phone.photos.set(lamp.id, 'file:///camera/huge.jpg', true);
    let tries = 0;
    const refusing = {
      ...photosFor(phone),
      async upload() {
        tries += 1;
        throw new ApiClientError(413, 'PAYLOAD_TOO_LARGE', 'Too big');
      },
    };
    await phone.photos.sync(refusing);
    await phone.photos.sync(refusing);
    expect(tries).toBe(1);
    expect(Object.keys(phone.photos.all())).toEqual([lamp.id]);
  });

  it.each([
    [500, 'server trouble'],
    [401, 'signed out'],
    [503, 'a proxy in between'],
  ])('wait on the phone after a %i (%s), and go up at the next sync', async (status) => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.sync.run(server.transport);
    await phone.photos.set(lamp.id, 'file:///camera/1.jpg', true);
    const failing = {
      ...photosFor(phone),
      async upload(): Promise<string | null> {
        throw new ApiClientError(status, 'HTTP_ERROR', `Failed (${status})`);
      },
    };
    await expect(phone.photos.sync(failing)).rejects.toThrow(`Failed (${status})`);
    await sync();
    expect(onServer(lamp.id)).toMatch(/^server-/);
  });

  it('stay on the phone after Stop syncing, ready to go to the next server', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.photos.set(lamp.id, 'file:///camera/1.jpg', true);
    await sync();
    phone.sync.stop();
    phone.photos.stop();
    expect(Object.keys(phone.photos.all())).toEqual([lamp.id]);
    expect(phone.store.getDevice(lamp.id)!.stickerImagePath).toBeNull();

    const next = makeServer();
    server = next;
    phone.sync.begin(phone.store, true);
    phone.photos.begin();
    await sync();
    expect(onServer(lamp.id)).toMatch(/^server-/);
  });

  it('rejects invalid deviceIds with path traversal segments', async () => {
    await expect(phone.photos.set('../evil', 'file:///camera/1.jpg', false)).rejects.toThrow();
  });

  it('keeps a photo added while an older delete was in flight', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.photos.set(lamp.id, 'file:///camera/old.jpg', true);
    await sync();

    phone.photos.remove(lamp.id, true);
    await phone.photos.sync({
      ...photosFor(phone),
      async remove(id) {
        await server.photos.remove(id);
        await phone.photos.set(lamp.id, 'file:///camera/new.jpg', true);
      },
    });
    expect(Object.keys(phone.photos.all())).toEqual([lamp.id]);
    await sync();
    expect(onServer(lamp.id)).toMatch(/^server-/);
  });

  it('keeps a replacement photo and uploads it when the user swaps during an upload', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.sync.run(server.transport);
    await phone.photos.set(lamp.id, 'file:///camera/first.jpg', true);

    await phone.photos.sync({
      ...photosFor(phone),
      async upload(id, uri) {
        const res = await server.photos.upload(id, uri);
        await phone.photos.set(lamp.id, 'file:///camera/second.jpg', true);
        return res;
      },
    });
    // Replacing did not mark the second photo as already on the server.
    expect(onServer(lamp.id)).toMatch(/^server-.*-1\.jpg$/);
    await phone.photos.sync(photosFor(phone));
    expect(onServer(lamp.id)).toMatch(/^server-.*-2\.jpg$/);
  });

  it('queues a server removal if the user deletes a photo while its upload is in flight', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = await phone.createDevice({ codes: [{ payload: CHIP_QR }] });
    await phone.sync.run(server.transport);
    await phone.photos.set(lamp.id, 'file:///camera/first.jpg', true);

    await phone.photos.sync({
      ...photosFor(phone),
      async upload(id, uri) {
        const res = await server.photos.upload(id, uri);
        phone.photos.remove(lamp.id, true);
        return res;
      },
    });
    expect(phone.photos.all()).toEqual({});
    expect(onServer(lamp.id)).not.toBeNull();
    await phone.photos.sync(photosFor(phone));
    expect(onServer(lamp.id)).toBeNull();
  });

  it('discards an in-flight download when a local change happens concurrently', async () => {
    phone.sync.begin(phone.store, false);
    const lamp = server.store.createDevice({ codes: [{ payload: CHIP_QR }] });
    server.store.setPhotoPath(lamp.id, 'sticker', 'web.jpg');
    await phone.sync.run(server.transport);

    let downloadedName = '';
    await phone.photos.sync({
      ...photosFor(phone),
      async download(id, name) {
        downloadedName = name;
        await photosFor(phone).download(id, name);
        await phone.photos.set(lamp.id, 'file:///camera/local.jpg', true);
        return true;
      },
    });
    expect(phone.files.contents.has(downloadedName)).toBe(false);
    expect([...phone.files.contents.values()]).toEqual(['copy of file:///camera/local.jpg']);
  });
});

describe('imageType', () => {
  it('knows JPEG, PNG and WebP by their first bytes, and nothing else', () => {
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('image/png');
    const webp = new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ');
    expect(imageType(webp)).toBe('image/webp');
    // HEIC: an ISO media box ("ftypheic").
    expect(imageType(new TextEncoder().encode('\u0000\u0000\u0000\u0018ftypheic'))).toBeNull();
    expect(imageType(new Uint8Array([]))).toBeNull();
  });
});

describe('fitWithin', () => {
  it('shrinks the longest side to the limit, keeping the shape', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(4000, 4000, 1000)).toEqual({ width: 1000, height: 1000 });
  });

  it('leaves a photo that’s already small enough, or has no size', () => {
    expect(fitWithin(1600, 900)).toBeNull();
    expect(fitWithin(800, 600)).toBeNull();
    expect(fitWithin(0, 0)).toBeNull();
    expect(fitWithin(Number.NaN, 100)).toBeNull();
  });
});
