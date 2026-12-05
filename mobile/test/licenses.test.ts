import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import notices from '../src/generated/licenses.json';

const lock = fs.readFileSync(path.join(__dirname, '../package-lock.json'));
const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

describe('open-source notices', () => {
  it('were generated from the current dependencies (run npm run licenses after changing them)', () => {
    expect(notices.lockHash).toBe(crypto.createHash('sha256').update(lock).digest('hex'));
  });

  it('carry a license text for every JavaScript package and embedded library', () => {
    expect(notices.javascript.length).toBeGreaterThan(30);
    for (const p of [...notices.javascript, ...notices.native]) {
      expect(p.text, `${p.name} has no license text`).toBeTruthy();
    }
  });

  it('name a license for every Android library', () => {
    for (const lib of notices.android) expect(lib.license, lib.name).not.toBe('UNKNOWN');
  });

  it('carry a license text for every open-source Android library', () => {
    const texts: Record<string, string> = notices.texts;
    for (const lib of notices.android) {
      if ('google' in lib && lib.google) continue;
      const shared = 'textKey' in lib && lib.textKey ? texts[lib.textKey] : undefined;
      expect(lib.text ?? shared, `${lib.name} has no license text`).toBeTruthy();
    }
  });

  it('list Google’s own SDKs apart, with a link to their terms', () => {
    const google = notices.android.filter((lib) => 'google' in lib && lib.google);
    expect(google.map((lib) => lib.name)).toContain('com.google.mlkit:barcode-scanning');
    for (const lib of google) {
      expect(lib.license, lib.name).toMatch(/ML Kit Terms of Service|Android Software Development Kit License/);
      expect(lib.licenseUrl, lib.name).toMatch(/^https:\/\//);
    }
    // And nothing else is flagged.
    for (const lib of notices.android.filter((l) => !('google' in l && l.google))) {
      expect(lib.license, lib.name).not.toMatch(/Terms of Service|Development Kit License/);
    }
  });

  it('carry the notices of the open-source code inside Google’s SDKs, read on demand', () => {
    const google: { components: { name: string; texts: number[] }[]; texts: string[] } = JSON.parse(
      read('src/generated/google-notices.txt')
    );
    expect(google.components.length).toBe(notices.googleComponents);
    expect(google.components.length).toBeGreaterThan(50);
    expect(new Set(google.components.map((c) => c.name)).size).toBe(google.components.length);
    for (const c of google.components) {
      expect(c.texts.length, c.name).toBeGreaterThan(0);
      for (const i of c.texts) expect(google.texts[i], c.name).toBeTruthy();
    }
    // Kept out of the JavaScript bundle (an asset), and out of the iOS app altogether.
    expect(read('metro.config.js')).toMatch(/assetExts\.push\('txt'\)/);
    expect(read('src/lib/googleNotices.android.ts')).toContain("from '@/generated/google-notices.txt'");
    expect(read('src/lib/googleNotices.ts')).not.toMatch(/from '@\/generated\/google-notices/);
  });
});
