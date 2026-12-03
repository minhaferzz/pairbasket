import { ApiClientError } from '@pairbasket/shared';
import { Directory, File, Paths } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';

import { NetworkError, type Api } from './api';
import { imageType, type PhotoFiles, type PhotoTransport } from './photos';

/** The app's photo folder: Documents/photos, which only this app can read. */
const photoDir = () => new Directory(Paths.document, 'photos');

export function appPhotoFiles(): PhotoFiles {
  const dir = photoDir();
  const ensure = () => {
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  };
  return {
    async save(sourceUri, name) {
      ensure();
      const target = new File(dir, name);
      if (target.exists) target.delete();
      new File(sourceUri).copy(target);
    },
    remove(name) {
      const file = new File(dir, name);
      if (file.exists) file.delete();
    },
    uri: (name) => new File(dir, name).uri,
    list: () =>
      dir.exists
        ? dir
            .list()
            .filter((e) => e instanceof File)
            .map((f) => f.name)
        : [],
  };
}

/** The server's photo endpoints, downloading into the app's photo folder. */
export function photoTransport(api: Api): PhotoTransport {
  return {
    // The multipart body is built here from the file's bytes. React Native's fetch doesn't send
    // a file from its uri here, and both native uploads (File.upload, uploadAsync) crash the app
    // on iOS (Expo SDK 58, a Swift trap).
    async upload(deviceId, fileUri) {
      const { url, headers } = api.authorized(`/api/v1/devices/${encodeURIComponent(deviceId)}/images/sticker`);
      const bytes = await new File(fileUri).bytes();
      const type = imageType(bytes);
      if (!type) {
        // HEIC and the like: the web app couldn't show it. It stays on the phone (not resent).
        throw new ApiClientError(415, 'UNSUPPORTED_IMAGE', 'Only JPEG, PNG and WebP photos go to PairBasket.');
      }
      const boundary = `pairbasket-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const encoder = new TextEncoder();
      const head = encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="sticker"\r\nContent-Type: ${type}\r\n\r\n`
      );
      const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
      const body = new Uint8Array(head.length + bytes.length + tail.length);
      body.set(head, 0);
      body.set(bytes, head.length);
      body.set(tail, head.length + bytes.length);
      let result: { status: number; body: string };
      try {
        const res = await expoFetch(url, {
          method: 'POST',
          headers: {
            ...headers,
            Accept: 'application/json',
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
          },
          body,
        });
        result = { status: res.status, body: await res.text() };
      } catch {
        throw new NetworkError();
      }
      if (result.status === 404) return null;
      if (result.status < 200 || result.status >= 300) {
        throw new ApiClientError(result.status, 'HTTP_ERROR', `Couldn’t upload the photo (${result.status}).`);
      }
      return (JSON.parse(result.body) as { path: string }).path;
    },
    remove: (deviceId) => api.deletePhoto(deviceId),
    async download(deviceId, name) {
      const dir = photoDir();
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const { url, headers } = api.authorized(`/api/v1/devices/${encodeURIComponent(deviceId)}/images/sticker`);
      try {
        await File.downloadFileAsync(url, new File(dir, name), { headers, idempotent: true });
        return true;
      } catch (err) {
        // A device whose photo went missing on the server is left without one; anything else
        // (no connection) stops this sync, to try again next time.
        if (err instanceof Error && /404/.test(err.message)) return false;
        throw new NetworkError();
      }
    },
  };
}
