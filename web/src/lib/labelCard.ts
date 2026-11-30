import QRCode from 'qrcode';

export interface LabelCardOptions {
  title: string;
  subtitle?: string;
  qrPayload?: string | null;
  manualCode?: string | null;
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
  return cleaned || 'matter-device';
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

export async function buildLabelCardSvg(
  opts: LabelCardOptions
): Promise<{ svg: string; width: number; height: number }> {
  const width = 360;
  const hasQr = Boolean(opts.qrPayload);
  const height = hasQr ? 450 : 200;

  const titleText = escapeXml(truncate(opts.title || 'Matter Device', 32));
  const subtitleText = opts.subtitle ? escapeXml(truncate(opts.subtitle, 36)) : '';
  const manualText = opts.manualCode ? escapeXml(opts.manualCode) : '';

  let qrSection = '';
  if (opts.qrPayload) {
    const rawQrSvg = await QRCode.toString(opts.qrPayload, {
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
    qrSection = `<svg x="60" y="64" width="240" height="240" viewBox="${escapeXml(viewBoxMatch[1])}">${innerMatch[1]}</svg>`;
  }

  const topSub = subtitleText
    ? `<text x="336" y="37" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="#475569">${escapeXml(truncate(opts.subtitle ?? '', 24))}</text>`
    : '';

  let bodyAndFooter = '';
  if (hasQr) {
    const manualMarkup = manualText
      ? `<text x="180" y="344" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="24" font-weight="700" letter-spacing="1.5" fill="#0f172a">${manualText}</text>`
      : '';
    const subMarkup = subtitleText
      ? `<text x="180" y="422" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" fill="#475569">${subtitleText}</text>`
      : '';

    bodyAndFooter = `
      ${qrSection}
      ${manualMarkup}
      <line x1="24" y1="366" x2="336" y2="366" stroke="#cbd5e1" stroke-width="1.5" />
      <text x="180" y="398" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="#0f172a">${titleText}</text>
      ${subMarkup}
    `;
  } else {
    const manualMarkup = manualText
      ? `<text x="180" y="102" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="28" font-weight="700" letter-spacing="1.5" fill="#0f172a">${manualText}</text>`
      : '';
    const subMarkup = subtitleText
      ? `<text x="180" y="178" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" fill="#475569">${subtitleText}</text>`
      : '';

    bodyAndFooter = `
      ${manualMarkup}
      <line x1="24" y1="128" x2="336" y2="128" stroke="#cbd5e1" stroke-width="1.5" />
      <text x="180" y="156" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="#0f172a">${titleText}</text>
      ${subMarkup}
    `;
  }

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
  <rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="18" ry="18" fill="#ffffff" stroke="#0f172a" stroke-width="3" />
  <text x="24" y="38" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="800" letter-spacing="2" fill="#0f172a">MATTER</text>
  ${topSub}
  <line x1="24" y1="50" x2="336" y2="50" stroke="#e2e8f0" stroke-width="1.5" />
  ${bodyAndFooter}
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
