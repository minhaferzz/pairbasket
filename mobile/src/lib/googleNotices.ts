/**
 * The open-source components compiled into Google's SDKs, with their license texts
 * (src/generated/google-notices.txt, from scripts/licenses.mjs). Only the Android app has
 * those SDKs; googleNotices.android.ts loads them there.
 */
export interface GoogleNotices {
  /** By name; `texts` index into the notices' texts. */
  components: { name: string; texts: number[] }[];
  texts: string[];
}

export function loadGoogleNotices(): Promise<GoogleNotices | null> {
  return Promise.resolve(null);
}
