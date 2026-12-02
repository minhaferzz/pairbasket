import type { Protocol } from '@pairbasket/shared';
import { StyleSheet, Text, View } from 'react-native';

import { type Colors, fixed, fonts, useStyles } from '@/theme';

import { QrCode } from './QrCode';

export interface LabelCode {
  protocol: Protocol;
  manualCode: string;
  qrPayload: string | null;
  decoded?: unknown;
}

/** A Z-Wave code's S2 PIN: decoded when known, else the DSK's first group. */
export function zwavePin(code: LabelCode): string {
  const d = code.decoded as { pin?: unknown } | null | undefined;
  return typeof d?.pin === 'string' ? d.pin : code.manualCode.slice(0, 5);
}

const SIZES = {
  lg: { width: 290, qr: 236, code: 25, digits: 36, pin: 40, dsk: 11, pad: 22 },
  md: { width: 206, qr: 174, code: 19, digits: 26, pin: 30, dsk: 9.5, pad: 16 },
} as const;

/**
 * A code drawn the way its sticker prints it, matching the web app:
 * Matter: the QR with the code under it. HomeKit: 4+4 digits, then the QR.
 * Z-Wave: the QR, then the S2 PIN, then the full DSK with the PIN underlined.
 */
export function CodeLabel({ code, size = 'md' }: { code: LabelCode; size?: keyof typeof SIZES }) {
  const styles = useStyles(makeStyles);
  const s = SIZES[size];
  const qr = code.qrPayload ? <QrCode value={code.qrPayload} size={s.qr} margin={2} /> : null;
  const noQrHint = !code.qrPayload ? (
    <Text style={styles.hint}>
      {code.protocol === 'homekit'
        ? 'No QR code saved. In the Home app: Add Accessory › More options, then type the code.'
        : 'No QR code saved. Type this code where your app asks for a setup code.'}
    </Text>
  ) : null;

  let body;
  if (code.protocol === 'homekit') {
    const digits = code.manualCode.replace(/\D/g, '');
    body = (
      <>
        <View accessible accessibilityLabel={`HomeKit setup code ${code.manualCode}`} style={styles.center}>
          <Text style={[styles.mono, { fontSize: s.digits, lineHeight: s.digits * 1.0, fontWeight: '600' }]}>
            {digits.slice(0, 4)}
          </Text>
          <Text style={[styles.mono, { fontSize: s.digits, lineHeight: s.digits * 1.0, fontWeight: '600' }]}>
            {digits.slice(4, 8)}
          </Text>
        </View>
        {qr}
      </>
    );
  } else if (code.protocol === 'zwave') {
    const pin = zwavePin(code);
    const groups = code.manualCode.split('-');
    body = (
      <>
        {qr}
        <View style={[styles.center, { gap: 4 }]}>
          <Text style={styles.pinLabel}>S2 PIN</Text>
          <Text style={[styles.mono, { fontSize: s.pin, fontWeight: '700', letterSpacing: 4 }]}>{pin}</Text>
          <Text style={[styles.mono, styles.dsk, { fontSize: s.dsk }]}>
            <Text style={{ fontWeight: '700', textDecorationLine: 'underline' }}>{groups[0]}</Text>-
            {groups.slice(1, 4).join('-')}
            {'\n'}
            {groups.slice(4).join('-')}
          </Text>
        </View>
      </>
    );
  } else {
    body = (
      <>
        {qr}
        <Text style={[styles.mono, { fontSize: s.code, fontWeight: '700', letterSpacing: 0.8 }]}>
          {code.manualCode}
        </Text>
      </>
    );
  }

  return (
    <View style={[styles.label, { width: s.width, padding: s.pad, paddingBottom: s.pad - 4 }]}>
      {body}
      {noQrHint}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    label: {
      alignSelf: 'center',
      backgroundColor: fixed.paper,
      borderRadius: 20,
      alignItems: 'center',
      gap: 12,
    },
    center: { alignItems: 'center' },
    mono: { fontFamily: fonts.mono, color: fixed.ink },
    pinLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1.4, color: '#475569' },
    dsk: { color: '#334155', textAlign: 'center' },
    hint: { fontSize: 11, lineHeight: 15, color: '#64748b', textAlign: 'center' },
  });
