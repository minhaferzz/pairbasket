/** Small wording and naming rules the web app and the phone app share, so both say the same thing. */

/** Where PairBasket's source code lives (Settings › About, in both apps). */
export const SOURCE_URL = 'https://github.com/minhaferzz/pairbasket';

/** "1 device", "3 devices". Give `many` for words that don't just add an s: "categories". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * A safe file name from a device's title: letters, digits, - and _ only, so it works on every
 * system and in a download. "Desk Lamp (Hall)" becomes "Desk_Lamp_Hall".
 */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-z0-9-_]+/gi, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'device';
}

/** Concise elapsed time from an ISO timestamp: "just now", "5m ago", "2h ago", "3d ago". */
export function formatRelativeAge(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const mins = Math.max(0, Math.floor((now - ts) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
