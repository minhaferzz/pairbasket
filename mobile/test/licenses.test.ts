import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import notices from '../src/generated/licenses.json';

const lock = fs.readFileSync(path.join(__dirname, '../package-lock.json'));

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
});
