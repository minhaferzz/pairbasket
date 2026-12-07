import {
  homeAssistantSummaryParts,
  zwaveJsServerSummaryParts,
  type HomeAssistantSummaryResponse,
  type ZWaveJsServerSummaryResponse,
} from '@pairbasket/shared';
import { useFocusEffect } from 'expo-router';
import { ArrowUpRight, X } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { type Colors, useStyles, useTheme } from '@/theme';
import { useSyncStatus, useVault } from '@/vault';

/** Where Match & sync and Z-Wave JS UI SmartStart import live in the web app. */
const HA_SYNC_PAGE = '/#settings/integrations/home-assistant/sync';
const ZWJS_READ_PAGE = '/#settings/integrations/zwave-js-ui/read';

/** Asked once each time the app runs, before the first trip to the browser. */
let explained = false;

interface StripRow {
  key: 'home-assistant' | 'zwave-js-ui';
  title: string;
  text: string | null;
  attention: string | null;
  actionLabel: string;
  path: string;
  alertTitle: string;
}

/**
 * Above the device list, as on the web: connected integrations in numbers the server works out
 * (the phone can't read Home Assistant or Z-Wave JS UI directly). Actions open the web app in
 * the browser. Hidden when no row has anything to show, when the server can't be reached, and
 * once closed until the app runs again.
 */
export function IntegrationsStrip() {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const { mode, getHomeAssistantSummary, getZWaveJsServerSummary } = useVault();
  const { route } = useSyncStatus();
  const [haSummary, setHaSummary] = useState<HomeAssistantSummaryResponse | null>(null);
  const [zwaveSummary, setZwaveSummary] = useState<ZWaveJsServerSummaryResponse | null>(null);
  const [dismissed, setDismissed] = useState(false);

  // Read again each time the list comes back into view: links or imports made in the web app show here.
  useFocusEffect(
    useCallback(() => {
      if (mode !== 'server') {
        setHaSummary(null);
        setZwaveSummary(null);
        return;
      }
      let live = true;
      getHomeAssistantSummary()
        .then((s) => live && setHaSummary(s))
        .catch(() => undefined);
      getZWaveJsServerSummary()
        .then((s) => live && setZwaveSummary(s))
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }, [mode, getHomeAssistantSummary, getZWaveJsServerSummary])
  );

  if (dismissed || !route) return null;

  const items: StripRow[] = [];
  if (haSummary?.connected) {
    const { text, attention, hasAction } = homeAssistantSummaryParts(haSummary, { compact: true });
    if (hasAction) {
      items.push({
        key: 'home-assistant',
        title: 'Home Assistant',
        text,
        attention,
        actionLabel: 'Match & sync',
        path: HA_SYNC_PAGE,
        alertTitle: 'Match & sync is in the web app',
      });
    }
  }
  if (zwaveSummary?.connected) {
    const { text, attention, hasRow } = zwaveJsServerSummaryParts(zwaveSummary, { compact: true });
    if (hasRow) {
      items.push({
        key: 'zwave-js-ui',
        title: 'Z-Wave JS UI',
        text,
        attention,
        actionLabel: attention ? 'Check' : 'Import',
        path: ZWJS_READ_PAGE,
        alertTitle: 'SmartStart import is in the web app',
      });
    }
  }

  if (items.length === 0) return null;

  const open = (item: StripRow) => {
    const url = `${route.url}${item.path}`;
    if (explained) {
      void Linking.openURL(url);
      return;
    }
    Alert.alert(
      item.alertTitle,
      'It opens in your browser. If PairBasket asks you to sign in there, use the API key from Settings › API key in the web app on your computer.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Open',
          onPress: () => {
            explained = true;
            void Linking.openURL(url);
          },
        },
      ]
    );
  };

  const multi = items.length > 1;
  const dismissButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Close the integrations summary"
      onPress={() => setDismissed(true)}
      hitSlop={10}>
      <X size={16} color={colors.textMuted} />
    </Pressable>
  );

  return (
    <View style={styles.strip} accessibilityLabel="Connected integrations">
      {multi ? (
        <View style={styles.header}>
          <Text style={styles.headerText}>Integrations</Text>
          {dismissButton}
        </View>
      ) : null}
      {items.map((item, idx) => (
        <View key={item.key} style={[styles.row, (multi || idx > 0) && styles.rowDivider]}>
          <View style={styles.text}>
            <Text style={styles.title} numberOfLines={1}>
              {item.title}
            </Text>
            {/* One line, what needs attention first so it's never the part cut off with "…". */}
            <Text style={styles.summary} numberOfLines={1}>
              {item.attention ? (
                <Text style={styles.attention}>{item.text ? `${item.attention} · ` : item.attention}</Text>
              ) : null}
              {item.text}
            </Text>
          </View>
          <Pressable
            accessibilityRole="link"
            accessibilityHint="Opens the web app in your browser"
            onPress={() => open(item)}
            hitSlop={8}
            style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
            <Text style={styles.actionText}>{item.actionLabel}</Text>
            <ArrowUpRight size={15} color={colors.accentText} />
          </Pressable>
          {!multi ? dismissButton : null}
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strip: {
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 7,
      paddingHorizontal: 14,
    },
    headerText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 14,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    text: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontSize: 14, fontWeight: '600' },
    summary: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
    attention: { color: colors.amber, fontWeight: '600' },
    action: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    actionText: { color: colors.accentText, fontSize: 14, fontWeight: '600' },
  });
