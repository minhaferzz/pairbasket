import { PROTOCOL_LABELS, deviceTitle, type Device, type PairingCode } from '@pairbasket/shared';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CodeLabel, zwavePin } from '@/components/CodeLabel';
import { readable } from '@/components/Layout';
import { Chip } from '@/components/ui';
import { type Colors, DarkTheme, palettes } from '@/theme';
import { useVault } from '@/vault';

const colors = palettes.dark;

interface Step {
  key: string;
  device: Device;
  code: PairingCode;
}

/**
 * Flip through: the codes on screen, one at a time and large, for pairing a batch of devices
 * in a row. Mark paired only tracks progress for this session; nothing is saved.
 */
export default function FlipScreen() {
  useKeepAwake();
  const router = useRouter();
  const { ids, scope, protocol } = useLocalSearchParams<{ ids: string; scope?: string; protocol?: string }>();
  const { snapshot } = useVault();
  const [index, setIndex] = useState(0);
  const [paired, setPaired] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const touchX = useRef<number | null>(null);

  const steps = useMemo<Step[]>(() => {
    const byId = new Map(snapshot.devices.map((d) => [d.id, d]));
    return (ids ?? '')
      .split(',')
      .map((id) => byId.get(id))
      .filter((d): d is Device => !!d)
      .flatMap((device) =>
        device.codes
          .filter((c) => !protocol || protocol.split(',').includes(c.protocol))
          .map((code) => ({ key: code.id, device, code }))
      );
  }, [ids, protocol, snapshot.devices]);

  const step = steps[Math.min(index, steps.length - 1)];
  const go = (delta: number) => {
    setCopied(false);
    setIndex((i) => Math.min(steps.length - 1, Math.max(0, i + delta)));
  };
  const isPaired = step ? paired.has(step.key) : false;
  const togglePaired = () => {
    if (!step) return;
    void Haptics.selectionAsync();
    setPaired((prev) => {
      const next = new Set(prev);
      if (next.has(step.key)) next.delete(step.key);
      else next.add(step.key);
      return next;
    });
  };
  const copy = async () => {
    if (!step) return;
    const c = step.code;
    await Clipboard.setStringAsync(c.protocol === 'zwave' ? zwavePin(c) : c.manualCode);
    setCopied(true);
  };

  const onTouchEnd = (e: GestureResponderEvent) => {
    const start = touchX.current;
    touchX.current = null;
    const end = e.nativeEvent.pageX;
    if (start == null || Math.abs(end - start) < 50) return;
    go(end < start ? 1 : -1);
  };

  const area = step?.device.areaId ? snapshot.areas.find((a) => a.id === step.device.areaId) : undefined;
  const title = step ? deviceTitle(step.device) : '';
  const maker = step ? [step.device.manufacturer, step.device.model].filter(Boolean).join(' · ') : '';

  return (
    <DarkTheme>
      <SafeAreaView style={styles.screen}>
        <View style={styles.top}>
          <View style={{ flex: 1 }}>
            <Text style={styles.count} accessibilityLiveRegion="polite">
              {steps.length ? `${index + 1} of ${steps.length}` : 'No codes'}
              {paired.size ? <Text style={{ color: colors.green }}> · {paired.size} paired</Text> : null}
            </Text>
            <Text style={styles.scope} numberOfLines={1}>
              {scope || 'All devices'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() => router.back()}
            style={styles.close}>
            <Text style={styles.closeText}>✕</Text>
          </Pressable>
        </View>
        {steps.length > 1 ? (
          <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {steps.map((s, i) => (
              <View
                key={s.key}
                style={[
                  styles.segment,
                  {
                    backgroundColor: paired.has(s.key) ? colors.green : i === index ? colors.accentText : colors.border,
                  },
                ]}
              />
            ))}
          </View>
        ) : null}

        <View
          style={styles.middle}
          onTouchStart={(e) => (touchX.current = e.nativeEvent.pageX)}
          onTouchEnd={onTouchEnd}>
          {step ? (
            <>
              <CodeLabel key={step.key} code={step.code} size="lg" />
              <View style={{ alignItems: 'center', gap: 6 }}>
                <Text style={styles.title}>{title}</Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {area ? <Chip label={area.name} tone="area" /> : null}
                  <Chip label={PROTOCOL_LABELS[step.code.protocol]} />
                </View>
                {maker ? <Text style={styles.maker}>{maker}</Text> : null}
              </View>
              <Pressable accessibilityRole="button" onPress={() => void copy()} style={styles.copy}>
                <Text style={styles.copyText}>
                  {copied ? 'Copied' : step.code.protocol === 'zwave' ? 'Copy PIN' : 'Copy code'}
                </Text>
              </Pressable>
            </>
          ) : (
            <Text style={styles.maker}>No codes match the current filter.</Text>
          )}
        </View>

        {step ? (
          <View style={styles.bar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous code"
              disabled={index === 0}
              onPress={() => go(-1)}
              style={[styles.arrow, index === 0 && { opacity: 0.35 }]}>
              <Text style={styles.arrowText}>‹</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: isPaired }}
              onPress={togglePaired}
              style={[styles.mark, isPaired && styles.markOn]}>
              <Text style={[styles.markText, isPaired && { color: colors.green }]}>
                {isPaired ? '✓ Paired' : 'Mark paired'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next code"
              disabled={index >= steps.length - 1}
              onPress={() => go(1)}
              style={[styles.arrow, styles.next, index >= steps.length - 1 && { opacity: 0.35 }]}>
              <Text style={[styles.arrowText, { color: '#fff' }]}>›</Text>
            </Pressable>
          </View>
        ) : null}
      </SafeAreaView>
    </DarkTheme>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.backgroundDeep },
    top: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 10,
    },
    count: { color: colors.text, fontSize: 16, fontWeight: '700' },
    scope: { color: colors.textMuted, fontSize: 13 },
    close: {
      width: 44,
      height: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: { color: colors.textMuted, fontSize: 18 },
    progress: { flexDirection: 'row', gap: 4, paddingHorizontal: 16 },
    segment: { flex: 1, height: 4, borderRadius: 4 },
    middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 16 },
    title: { color: colors.text, fontSize: 20, fontWeight: '700', textAlign: 'center' },
    maker: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
    copy: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.menu,
      justifyContent: 'center',
    },
    copyText: { color: colors.text, fontWeight: '600', fontSize: 15 },
    // A readable width on a tablet, so the arrows stay within reach of the label above them.
    bar: { ...readable, flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingBottom: 12 },
    arrow: {
      width: 56,
      height: 54,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.menu,
      alignItems: 'center',
      justifyContent: 'center',
    },
    next: { backgroundColor: colors.accent, borderColor: colors.accent },
    arrowText: { color: colors.text, fontSize: 30, lineHeight: 32 },
    mark: {
      flex: 1,
      height: 54,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.menu,
      alignItems: 'center',
      justifyContent: 'center',
    },
    markOn: { borderColor: colors.green, backgroundColor: colors.greenTint },
    markText: { color: colors.text, fontWeight: '600', fontSize: 16 },
  });

const styles = makeStyles(colors);
