import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

interface QrDisplayProps {
  value: string;
  size?: number;
  className?: string;
  /**
   * What screen readers say. Never the value itself: a pairing QR holds a one-time secret, and
   * a device's holds its setup code.
   */
  label?: string;
}

export function QrDisplay({ value, size = 180, className = '', label = 'QR code' }: QrDisplayProps) {
  const [svgMarkup, setSvgMarkup] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: 'svg',
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setSvgMarkup('');
      });
    return () => {
      active = false;
    };
  }, [value]);

  return (
    <div
      className={`bg-white rounded-xl inline-flex items-center justify-center overflow-hidden ${className}`}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
      role="img"
      aria-label={label}
    />
  );
}
