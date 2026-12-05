import { ApiClientError } from '@pairbasket/shared';
import { Directory, File, Paths } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';

import { NetworkError, type Api } from './api';
import { imageType, type PhotoFiles, type PhotoTransport } from './photos';

/**
 * How long a photo transfer may take before it's given up, to be tried again at the next
 * sync. Longer than an API call: a photo is up to a few hundred KB over home Wi-Fi or a
 * phone network away from home.
 */
export const PHOTO_TIMEOUT_MS = 60_000;

/** A fetch that gives up after `ms`, as a NetworkError: a stalled transfer can't hold up sync. */
async function fetchWithin(url: string, init: Parameters<typeof expoFetch>[1], ms = PHOTO_TIMEOUT_MS) {
  // AbortController and a timer, as elsewhere in the app (AbortSignal.timeout isn't everywhere).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await expoFetch(url, { ...init, signal: controller.signal });
  } catch {
    throw new NetworkError();
  } finally {
    clearTimeout(timer);
  }
}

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
      const res = await fetchWithin(url, {
        method: 'POST',
        headers: {
          ...headers,
          Accept: 'application/json',
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body,
      });
      let text: string;
      try {
        text = await res.text();
      } catch {
        throw new NetworkError();
      }
      if (res.status === 404) return null;
      if (res.status < 200 || res.status >= 300) {
        throw new ApiClientError(res.status, 'HTTP_ERROR', `Couldn’t upload the photo (${res.status}).`);
      }
      return (JSON.parse(text) as { path: string }).path;
    },
    remove: (deviceId) => api.deletePhoto(deviceId),
    async download(deviceId, name) {
      const dir = photoDir();
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const { url, headers } = api.authorized(`/api/v1/devices/${encodeURIComponent(deviceId)}/images/sticker`);
      const res = await fetchWithin(url, { headers });
      // A device whose photo went missing on the server is left without one.
      if (res.status === 404) return false;
      // Anything else that isn't the photo (signed out, server trouble) stops this sync, to
      // try again next time.
      if (res.status < 200 || res.status >= 300) {
        throw new ApiClientError(res.status, 'HTTP_ERROR', `Couldn’t download the photo (${res.status}).`);
      }
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        throw new NetworkError();
      }
      // Only an image is kept: not a proxy's error page served with a 200.
      if (!imageType(bytes)) return false;
      const file = new File(dir, name);
      if (file.exists) file.delete();
      file.create();
      await file.write(bytes);
      return true;
    },
  };
}
