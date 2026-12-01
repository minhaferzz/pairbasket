import { describe, expect, it } from 'vitest';

import { describeImport, describeSchedule, formatSize, formatWhen } from '../src/lib/backupText.js';

const time = (h: number, m: number) =>
  new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

describe('backup wording', () => {
  it('puts common schedules into words and shows the rest as written', () => {
    expect(describeSchedule('0 3 * * *')).toBe(`Every day at ${time(3, 0)}`);
    expect(describeSchedule('30 2 * * 0')).toBe(`Every Sunday at ${time(2, 30)}`);
    expect(describeSchedule('0 */6 * * *')).toBe('On the schedule “0 */6 * * *”');
  });

  it('dates backups relative to today', () => {
    const now = new Date(2026, 11, 1, 12, 0);
    expect(formatWhen(new Date(2026, 11, 1, 3, 0).toISOString(), now)).toMatch(/^Today, /);
    expect(formatWhen(new Date(2026, 10, 30, 3, 0).toISOString(), now)).toMatch(/^Yesterday, /);
    expect(formatWhen(new Date(2026, 10, 20, 3, 0).toISOString(), now)).not.toMatch(/2026/);
    expect(formatWhen(new Date(2025, 10, 20, 3, 0).toISOString(), now)).toMatch(/2025/);
  });

  it('sizes in KB or MB', () => {
    expect(formatSize(null)).toBeNull();
    expect(formatSize(200)).toBe('1 KB');
    expect(formatSize(48 * 1024)).toBe('48 KB');
    expect(formatSize(3.4 * 1024 * 1024)).toBe('3.4 MB');
  });

  it('says what an import would do, one line per outcome', () => {
    const none = { added: 0, updated: 0, skipped: 0, restored: 0, invalid: 0, areasCreated: 0, categoriesCreated: 0 };
    expect(describeImport({ ...none, added: 3, skipped: 1, areasCreated: 2, categoriesCreated: 1 })).toEqual([
      '3 new devices will be added.',
      '1 device already in your vault will be left as it is.',
      '2 areas and 1 category will be created.',
    ]);
    expect(describeImport(none)).toEqual(['Nothing in this file would change your vault.']);
  });
});
