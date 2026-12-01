import { forwardRef, useImperativeHandle, useRef, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { fixed } from '@/theme';

import { CodeLabel, type LabelCode } from './CodeLabel';
import { QrCode } from './QrCode';

export interface LabelExportHandle {
  /** The label card (sticker + device name) as a PNG file; returns its temporary path. */
  captureLabel: () => Promise<string>;
  /** Just the QR code with a white margin, as a PNG. Null when the code has no QR. */
  captureQr: () => Promise<string | null>;
}

/**
 * Off-screen copies of the label and QR, drawn white on white like the web app's
 * downloads (the sticker, a divider, the device's name), then captured to PNG.
 */
export const LabelExport = forwardRef<LabelExportHandle, { code: LabelCode; title: string }>(function LabelExport(
  { code, title },
  ref,
) {
  const card = useRef<ComponentRef<typeof View>>(null);
  const qr = useRef<ComponentRef<typeof View>>(null);

  useImperativeHandle(ref, () => ({
    captureLabel: () => captureRef(card, { format: 'png', quality: 1, result: 'tmpfile' }),
    captureQr: async () => (code.qrPayload ? captureRef(qr, { format: 'png', quality: 1, result: 'tmpfile' }) : null),
  }));

  return (
    <View
      style={styles.offscreen}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <View ref={card} collapsable={false} style={styles.card}>
        <CodeLabel code={code} />
        <View style={styles.divider} />
        <Text style={styles.name} numberOfLines={2}>
          {title}
        </Text>
      </View>
      {code.qrPayload ? (
        <View ref={qr} collapsable={false} style={styles.qr}>
          <QrCode value={code.qrPayload} size={512} margin={4} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Rendered but out of sight, so it can be captured at full size.
  offscreen: { position: 'absolute', left: -10000, top: 0 },
  card: { width: 240, backgroundColor: fixed.paper, padding: 16, alignItems: 'center', gap: 10 },
  divider: { alignSelf: 'stretch', height: 1, backgroundColor: '#e2e8f0' },
  name: { color: fixed.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  qr: { backgroundColor: fixed.paper },
});
