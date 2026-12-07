import {
  homeAssistantSummaryParts,
  zwaveJsServerSummaryParts,
  type HomeAssistantSummaryResponse,
  type ZWaveJsServerSummaryResponse,
} from '@pairbasket/shared';
import { useFocusEffect } from 'expo-router';
import { ArrowUpRight, Bell, House, Waves } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HeaderButton } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useSyncStatus, useVault } from '@/vault';
import { Sheet } from './Sheet';

/** Where Match & sync and Z-Wave JS UI SmartStart import live in the web app. */
const HA_SYNC_PAGE = '/#settings/integrations/home-assistant/sync';
const ZWJS_READ_PAGE = '/#settings/integrations/zwave-js-ui/read';

/** Asked once each time the app runs, before the first trip to the browser. */
let explained = false;

export interface NotificationRow {
  key: 'home-assistant' | 'zwave-js-ui';
  title: string;
  text: string | null;
  attention: string | null;
  actionLabel: string;
  path: string;
  alertTitle: string;
}

/**
 * Fetches integration summaries on focus (counts only, no codes) for the header bell and
 * notifications sheet. Returns an empty list when offline, local-only, or nothing needs action.
 */
export function useIntegrationNotifications() {
  const { mode, getHomeAssistantSummary, getZWaveJsServerSummary } = useVault();
  const { route } = useSyncStatus();
  const [haSummary, setHaSummary] = useState<HomeAssistantSummaryResponse | null>(null);
  const [zwaveSummary, setZwaveSummary] = useState<ZWaveJsServerSummaryResponse | null>(null);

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

  const items = useMemo<NotificationRow[]>(() => {
    if (!route) return [];
    const list: NotificationRow[] = [];
    if (haSummary?.connected) {
      const { text, attention, hasAction } = homeAssistantSummaryParts(haSummary, { compact: true });
      if (hasAction) {
        list.push({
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
        list.push({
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
    return list;
  }, [route, haSummary, zwaveSummary]);

  const openItem = useCallback(
    (item: NotificationRow) => {
      if (!route) return;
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
    },
    [route]
  );

  const hasAttention = items.some((i) => Boolean(i.attention));
  return { items, hasAttention, openItem };
}

/** Compact bell button with a status dot for the Devices header. */
export function NotificationsBellButton({
  count,
  hasAttention,
  onPress,
}: {
  count: number;
  hasAttention: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <HeaderButton onPress={onPress} accessibilityLabel={`Notifications (${count})`}>
      <View style={styles.bellWrap}>
        <Bell size={18} color={colors.accentText} />
        <View style={[styles.dot, { backgroundColor: hasAttention ? colors.amber : colors.accent }]} />
      </View>
    </HeaderButton>
  );
}

/** Bottom sheet listing integration notifications with direct links to the web app. */
export function NotificationsSheet({
  visible,
  items,
  onOpen,
  onClose,
}: {
  visible: boolean;
  items: NotificationRow[];
  onOpen: (item: NotificationRow) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);

  return (
    <Sheet visible={visible} onClose={onClose} padded={false}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Notifications</Text>
        <Pressable onPress={onClose} accessibilityRole="button" hitSlop={10}>
          <Text style={styles.done}>Done</Text>
        </Pressable>
      </View>
      <ScrollView style={{ maxHeight: 360 }}>
        {items.map((item, idx) => (
          <View key={item.key} style={[styles.row, idx > 0 && styles.rowDivider]}>
            <View style={styles.icon}>
              {item.key === 'home-assistant' ? (
                <House size={18} color={colors.textMuted} />
              ) : (
                <Waves size={18} color={colors.textMuted} />
              )}
            </View>
            <View style={styles.text}>
              <Text style={styles.title}>{item.title}</Text>
              {item.text ? <Text style={styles.summary}>{item.text}</Text> : null}
              {item.attention ? <Text style={styles.attention}>{item.attention}</Text> : null}
            </View>
            <Pressable
              accessibilityRole="link"
              accessibilityHint="Opens the web app in your browser"
              onPress={() => {
                onClose();
                onOpen(item);
              }}
              hitSlop={8}
              style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
              <Text style={styles.actionText}>{item.actionLabel}</Text>
              <ArrowUpRight size={15} color={colors.accentText} />
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bellWrap: { position: 'relative' },
    dot: {
      position: 'absolute',
      top: -1,
      right: -1,
      width: 7,
      height: 7,
      borderRadius: 4,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    headerTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
    done: { color: colors.accentText, fontSize: 15, fontWeight: '600' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    icon: { alignSelf: 'flex-start', marginTop: 2 },
    text: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: colors.text, fontSize: 14, fontWeight: '600' },
    summary: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
    attention: { color: colors.amber, fontSize: 13, fontWeight: '600' },
    action: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    actionText: { color: colors.accentText, fontSize: 14, fontWeight: '600' },
  });
