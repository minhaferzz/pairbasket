import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { panelInset } from '@/lib/layout';
import { type Colors, fixed, palettes } from '@/theme';

import { Button } from './ui';

const colors = palettes.dark;

const ULTRA_WIDE = 'AVCaptureDeviceTypeBuiltInUltraWideCamera';

/**
 * The native camera, reading QR codes. The ultra-wide lens (iPhone) focuses much closer,
 * which helps with tiny stickers; the torch helps under a device or in a cupboard.
 * Scanning pauses while `onCode` works, so one sticker is read once.
 */
export function Scanner({
  onCode,
  hint,
  overlay,
  overlayHeight = 0,
  paused,
  problem,
}: {
  onCode: (data: string) => Promise<void> | void;
  hint: string;
  /** What was wrong with the last code read: shown in place of the hint, with the frame in amber. */
  problem?: string | null;
  /**
   * Shown over the bottom of the camera, such as the found-code sheet. It's laid out in a box
   * as tall as the camera and at most `PANEL_WIDTH` (plus margins) wide, centred: on a tablet
   * the panel doesn't stretch across the whole screen.
   */
  overlay?: ReactNode;
  /** How much of the bottom the overlay covers: the frame stays centred in the space above it. */
  overlayHeight?: number;
  paused?: boolean;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [closeUp, setCloseUp] = useState(false);
  const [hasUltraWide, setHasUltraWide] = useState(false);
  const [found, setFound] = useState(false);
  // The frame shrinks when the space above the overlay is short, and the hint goes first. A
  // problem always shows, so the frame also leaves room for it (its height, plus the gap).
  const [room, setRoom] = useState(0);
  const [problemHeight, setProblemHeight] = useState(0);
  const reserve = problem ? Math.max(40, problemHeight + 16 + 16) : 40;
  const frameSize = room ? Math.max(120, Math.min(230, room - reserve)) : 230;
  const showHint = !room || room - frameSize >= 64;
  // The camera's own width, not the window's: in an iPad form sheet the two differ.
  const [width, setWidth] = useState(0);
  const inset = panelInset(width);
  const busy = useRef(false);
  const lastData = useRef<{ data: string; at: number } | null>(null);

  const handle = useCallback(
    async ({ data }: BarcodeScanningResult) => {
      if (busy.current || paused) return;
      // The same code stays in view for a while: ignore repeats for a couple of seconds.
      const now = Date.now();
      if (lastData.current && lastData.current.data === data && now - lastData.current.at < 2500) return;
      lastData.current = { data, at: now };
      busy.current = true;
      setFound(true);
      try {
        await onCode(data);
      } finally {
        busy.current = false;
        setTimeout(() => setFound(false), 600);
      }
    },
    [onCode, paused]
  );

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);

  if (!permission) return <View style={styles.camera} />;
  if (!permission.granted) {
    return (
      <View style={[styles.camera, styles.permission]}>
        <Text style={styles.permissionTitle}>Camera access is off</Text>
        <Text style={styles.permissionText}>PairBasket uses the camera only to read the QR on a sticker.</Text>
        <Button
          title={permission.canAskAgain ? 'Allow camera' : 'Open Settings'}
          tone="primary"
          onPress={() => (permission.canAskAgain ? void requestPermission() : void Linking.openSettings())}
        />
      </View>
    );
  }

  return (
    <View style={styles.camera} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        selectedLens={closeUp ? ULTRA_WIDE : undefined}
        onAvailableLensesChanged={({ lenses }) => setHasUltraWide(lenses.some((l) => l.deviceType === ULTRA_WIDE))}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={paused ? undefined : (r) => void handle(r)}
      />
      <View
        pointerEvents="none"
        style={[styles.frameWrap, { bottom: overlayHeight }]}
        onLayout={(e) => setRoom(e.nativeEvent.layout.height)}>
        <View
          style={[
            styles.frame,
            { width: frameSize, height: frameSize },
            problem ? styles.frameProblem : found && { borderColor: colors.green },
          ]}
        />
        {problem ? (
          // Shown even when the hint wouldn't fit: the frame shrinks to make room for it.
          <Text
            style={styles.problem}
            accessibilityLiveRegion="polite"
            onLayout={(e) => setProblemHeight(e.nativeEvent.layout.height)}>
            {problem}
          </Text>
        ) : showHint ? (
          <Text style={styles.hint}>{hint}</Text>
        ) : null}
      </View>
      <View style={styles.controls}>
        {Platform.OS === 'ios' && hasUltraWide ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close-up lens"
            accessibilityState={{ selected: closeUp }}
            onPress={() => setCloseUp((v) => !v)}
            style={[styles.control, closeUp && styles.controlOn]}>
            <Text style={[styles.controlText, closeUp && { color: fixed.ink }]}>Close-up</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Torch"
          accessibilityState={{ selected: torch }}
          onPress={() => setTorch((v) => !v)}
          style={[styles.control, torch && styles.controlOn]}>
          <Text style={[styles.controlText, torch && { color: fixed.ink }]}>Torch</Text>
        </Pressable>
      </View>
      {overlay ? (
        <View pointerEvents="box-none" style={[styles.overlay, { left: inset, right: inset }]}>
          {overlay}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    camera: { flex: 1, backgroundColor: '#000' },
    overlay: { position: 'absolute', top: 0, bottom: 0 },
    permission: { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 14 },
    permissionTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
    permissionText: { color: colors.textMuted, fontSize: 15, textAlign: 'center', lineHeight: 21 },
    frameWrap: {
      position: 'absolute',
      top: 56,
      left: 0,
      right: 0,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 16,
    },
    frame: { borderRadius: 24, borderWidth: 3, borderColor: 'rgba(255,255,255,0.85)' },
    frameProblem: { borderColor: colors.amber },
    hint: {
      color: '#e2e8f0',
      fontSize: 15,
      backgroundColor: 'rgba(0,0,0,0.55)',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      overflow: 'hidden',
    },
    problem: {
      maxWidth: '88%',
      color: colors.amber,
      fontSize: 15,
      lineHeight: 20,
      textAlign: 'center',
      backgroundColor: 'rgba(40,28,8,0.85)',
      borderWidth: 1,
      borderColor: 'rgba(251,191,36,0.45)',
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 16,
      overflow: 'hidden',
    },
    controls: { position: 'absolute', top: 16, right: 16, flexDirection: 'row', gap: 8 },
    control: {
      minHeight: 40,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: 'rgba(0,0,0,0.7)',
      justifyContent: 'center',
    },
    controlOn: { backgroundColor: colors.amber },
    controlText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  });

const styles = makeStyles(colors);
