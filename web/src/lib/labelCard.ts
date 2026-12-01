import QRCode from 'qrcode';

export interface LabelCardOptions {
  title: string;
  subtitle?: string;
  /** Which sticker to draw. Defaults to Matter. */
  protocol?: 'matter' | 'homekit' | 'zwave';
  qrPayload?: string | null;
  /** Matter manual code, HomeKit setup code, or the Z-Wave DSK, formatted. */
  manualCode?: string | null;
  /** Z-Wave only: the S2 PIN (the DSK's first group). */
  pin?: string | null;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncate(str: string, max: number): string {
  const trimmed = str.trim();
  // Slice by code point: cutting a surrogate pair in half (an emoji in a room name) would
  // produce a lone surrogate, which makes the SVG invalid XML and fails the PNG rasterize.
  const chars = [...trimmed];
  if (chars.length <= max) return trimmed;
  return `${chars.slice(0, max - 1).join('')}…`;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-z0-9-_]+/gi, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'device';
}

/**
 * Firefox only honours the `download` attribute when the anchor is in the document, so a
 * detached `.click()` silently does nothing there. Insert, click, remove.
 */
export function triggerDownload(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
  }
}

const SANS = 'system-ui, -apple-system, sans-serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

/** The QR as an SVG fragment placed at (x, y) and `size` square. */
async function qrFragment(payload: string, x: number, y: number, size: number): Promise<string> {
  const rawQrSvg = await QRCode.toString(payload, {
    type: 'svg',
    margin: 0,
    errorCorrectionLevel: 'M',
    color: { dark: '#000000', light: '#ffffff' },
  });
  const viewBoxMatch = rawQrSvg.match(/viewBox="([^"]+)"/i);
  const innerMatch = rawQrSvg.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  if (!viewBoxMatch || !innerMatch) {
    throw new Error('Unexpected SVG format from QRCode.toString');
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${escapeXml(viewBoxMatch[1])}">${innerMatch[1]}</svg>`;
}

/**
 * A printable replacement label, drawn the way each ecosystem's sticker looks (the same
 * layouts as the device screen): Matter is the QR with the manual code under it; HomeKit is
 * a house mark beside the 8 digits in two rows of four, with the QR below; Z-Wave is the QR,
 * then the S2 PIN and the full DSK. The device's name goes underneath, to tell labels apart.
 */
export async function buildLabelCardSvg(
  opts: LabelCardOptions
): Promise<{ svg: string; width: number; height: number }> {
  const width = 300;
  const cx = width / 2;
  const qrSize = 200;
  const protocol = opts.protocol ?? 'matter';
  const parts: string[] = [];
  let y = 28;

  if (protocol === 'homekit') {
    const digits = (opts.manualCode ?? '').replace(/\D/g, '');
    // House mark (a generic outline) beside the digits in two rows of four.
    const houseX = cx - 78;
    parts.push(
      `<g transform="translate(${houseX} ${y}) scale(2.4)" fill="none" stroke="#000" stroke-width="1.5" stroke-linejoin="round">` +
        '<path d="M2.5 11 12 3l9.5 8"/><path d="M4.5 9.5V21h15V9.5"/><path d="M8.5 21v-6.5L12 11.5l3.5 3V21"/></g>'
    );
    parts.push(
      `<text x="${cx - 10}" y="${y + 26}" font-family="${MONO}" font-size="30" font-weight="600" letter-spacing="2" fill="#000">${escapeXml(digits.slice(0, 4))}</text>`,
      `<text x="${cx - 10}" y="${y + 56}" font-family="${MONO}" font-size="30" font-weight="600" letter-spacing="2" fill="#000">${escapeXml(digits.slice(4, 8))}</text>`
    );
    y += 76;
    if (opts.qrPayload) {
      parts.push(await qrFragment(opts.qrPayload, cx - qrSize / 2, y, qrSize));
      y += qrSize + 18;
    }
  } else if (protocol === 'zwave') {
    if (opts.qrPayload) {
      parts.push(await qrFragment(opts.qrPayload, cx - qrSize / 2, y, qrSize));
      y += qrSize + 24;
    }
    const groups = (opts.manualCode ?? '').split('-');
    parts.push(
      `<text x="${cx}" y="${y}" text-anchor="middle" font-family="${SANS}" font-size="11" font-weight="700" letter-spacing="2" fill="#334155">S2 PIN</text>`,
      `<text x="${cx}" y="${y + 34}" text-anchor="middle" font-family="${MONO}" font-size="34" font-weight="700" letter-spacing="4" fill="#000">${escapeXml(opts.pin ?? groups[0] ?? '')}</text>`
    );
    y += 54;
    if (groups.length === 8) {
      parts.push(
        `<text x="${cx}" y="${y}" text-anchor="middle" font-family="${MONO}" font-size="11.5" fill="#000">${escapeXml(groups.slice(0, 4).join('-'))}</text>`,
        `<text x="${cx}" y="${y + 16}" text-anchor="middle" font-family="${MONO}" font-size="11.5" fill="#000">${escapeXml(groups.slice(4).join('-'))}</text>`
      );
      y += 30;
    }
  } else {
    if (opts.qrPayload) {
      parts.push(await qrFragment(opts.qrPayload, cx - qrSize / 2, y, qrSize));
      y += qrSize + 34;
    } else {
      y += 20;
    }
    parts.push(
      `<text x="${cx}" y="${y}" text-anchor="middle" font-family="${MONO}" font-size="24" font-weight="700" letter-spacing="1.5" fill="#000">${escapeXml(opts.manualCode ?? '')}</text>`
    );
    y += 22;
  }

  // The device's name, so a printed label says which device it belongs to.
  y += 8;
  parts.push(`<line x1="24" y1="${y}" x2="${width - 24}" y2="${y}" stroke="#cbd5e1" stroke-width="1.5" />`);
  y += 28;
  parts.push(
    `<text x="${cx}" y="${y}" text-anchor="middle" font-family="${SANS}" font-size="15" font-weight="700" fill="#0f172a">${escapeXml(truncate(opts.title || 'Device', 28))}</text>`
  );
  if (opts.subtitle) {
    y += 20;
    parts.push(
      `<text x="${cx}" y="${y}" text-anchor="middle" font-family="${SANS}" font-size="12" fill="#475569">${escapeXml(truncate(opts.subtitle, 34))}</text>`
    );
  }
  const height = y + 24;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
  <rect x="4" y="4" width="${width - 8}" height="${height - 8}" rx="16" ry="16" fill="#ffffff" stroke="#0f172a" stroke-width="2" />
  ${parts.join('\n  ')}
</svg>`;

  return { svg, width, height };
}

export async function downloadLabelSvg(
  opts: LabelCardOptions,
  filenameBase: string
): Promise<void> {
  const { svg } = await buildLabelCardSvg(opts);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    triggerDownload(url, `${sanitizeFilename(filenameBase)}-label.svg`);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function downloadLabelPng(
  opts: LabelCardOptions,
  filenameBase: string,
  scale = 3
): Promise<void> {
  const { svg, width, height } = await buildLabelCardSvg(opts);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to render label SVG into image'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const pngUrl = canvas.toDataURL('image/png');
    triggerDownload(pngUrl, `${sanitizeFilename(filenameBase)}-label.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Regenerates the device's own `MT:` QR as a standalone PNG. */
export async function downloadQrPng(qrPayload: string, filenameBase: string): Promise<void> {
  const dataUrl = await QRCode.toDataURL(qrPayload, {
    width: 600,
    margin: 4,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  triggerDownload(dataUrl, `${sanitizeFilename(filenameBase)}-qr.png`);
}
