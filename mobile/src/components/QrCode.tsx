import QRCode from 'qrcode';
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

import { colors } from '@/theme';

/**
 * A QR code drawn as one SVG path, from the same `qrcode` library and settings as the web
 * app (error correction M), so both apps draw the identical pattern for a code.
 */
export function QrCode({ value, size, margin = 0 }: { value: string; size: number; margin?: number }) {
  const { path, count } = useMemo(() => {
    try {
      const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
      let d = '';
      for (let row = 0; row < modules.size; row++) {
        for (let col = 0; col < modules.size; col++) {
          if (modules.get(row, col)) d += `M${col + margin} ${row + margin}h1v1h-1z`;
        }
      }
      return { path: d, count: modules.size + margin * 2 };
    } catch {
      return { path: '', count: 1 };
    }
  }, [value, margin]);

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${count} ${count}`} accessibilityLabel="QR code">
      <Rect width={count} height={count} fill={colors.paper} />
      <Path d={path} fill={colors.ink} />
    </Svg>
  );
}
