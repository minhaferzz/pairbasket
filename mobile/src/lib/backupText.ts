/** Plain-language wording for Settings › Backups. A copy of web/src/lib/backupText.ts; keep the two in step. */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function clock(hour: number, minute: number): string {
  const d = new Date(2000, 0, 1, hour, minute);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * When automatic backups run, from the server's AUTO_BACKUP_CRON. The common shapes (daily,
 * or one day a week, at a set time) are put into words; anything else is shown as written.
 */
export function describeSchedule(cron: string): string {
  const parts = cron.trim().split(/\s+/);
  if (parts.length === 5) {
    const [m, h, dom, mon, dow] = parts as [string, string, string, string, string];
    const minute = Number(m);
    const hour = Number(h);
    const timed = /^\d+$/.test(m) && /^\d+$/.test(h) && minute < 60 && hour < 24;
    if (timed && dom === '*' && mon === '*') {
      if (dow === '*') return `Every day at ${clock(hour, minute)}`;
      if (/^[0-7]$/.test(dow)) return `Every ${WEEKDAYS[Number(dow) % 7]} at ${clock(hour, minute)}`;
    }
  }
  return `On the schedule “${cron}”`;
}

/** "Today, 3:00 AM", "Yesterday, 3:00 AM", "Nov 30, 3:00 AM", or with the year when it isn't this one. */
export function formatWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  const date = d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${date}, ${time}`;
}

export function formatSize(bytes: number | null): string | null {
  if (bytes === null) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What an import would do, from its dry run, one plain sentence per outcome. */
export function describeImport(s: {
  added: number;
  updated: number;
  skipped: number;
  restored: number;
  invalid: number;
  areasCreated: number;
  categoriesCreated: number;
}): string[] {
  const lines: string[] = [];
  if (s.added) lines.push(`${plural(s.added, 'new device')} will be added.`);
  if (s.updated)
    lines.push(`${plural(s.updated, 'device')} you already have will be replaced with the file’s version.`);
  if (s.skipped)
    lines.push(
      `${plural(s.skipped, 'device')} you already have will be left as ${s.skipped === 1 ? 'it is' : 'they are'}.`
    );
  if (s.restored) lines.push(`${plural(s.restored, 'device')} will come back from Trash.`);
  if (s.invalid) lines.push(`${plural(s.invalid, 'device')} in the file can’t be read and will be skipped.`);
  const created = [
    s.areasCreated ? plural(s.areasCreated, 'area') : null,
    s.categoriesCreated ? (s.categoriesCreated === 1 ? '1 category' : `${s.categoriesCreated} categories`) : null,
  ].filter(Boolean);
  if (created.length) lines.push(`${created.join(' and ')} will be created.`);
  if (!lines.length) lines.push('Nothing in this file would change what you have.');
  return lines;
}
