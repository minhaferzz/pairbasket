import { homeAssistantSummaryParts, type HomeAssistantSummaryResponse } from '@pairbasket/shared';
import { useFocusEffect } from 'expo-router';
import { ArrowUpRight, X } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { type Colors, useStyles, useTheme } from '@/theme';
import { useSyncStatus, useVault } from '@/vault';

/** Where Match & sync is in the web app. */
const SYNC_PAGE = '/#settings/integrations/home-assistant/sync';

/** Asked once each time the app runs, before the first trip to the browser. */
let explained = false;

/**
 * Above the device list, as on the web: how linking to Home Assistant stands, in numbers the
 * server works out (the phone can't read Home Assistant's devices). Match & sync is in the web
 * app, so the button opens it in the browser. Hidden when Home Assistant isn't connected, when
 * the server can't be reached, and once closed until the app runs again.
 */
export function IntegrationsStrip() {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const { mode, getHomeAssistantSummary } = useVault();
  const { route } = useSyncStatus();
  const [summary, setSummary] = useState<HomeAssistantSummaryResponse | null>(null);
  const [dismissed, setDismissed] = useState(false);

  // Read again each time the list comes back into view: a link made in the web app shows here.
  useFocusEffect(
    useCallback(() => {
      if (mode !== 'server') {
        setSummary(null);
        return;
      }
      let live = true;
      getHomeAssistantSummary()
        .then((s) => live && setSummary(s))
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }, [mode, getHomeAssistantSummary])
  );

  if (dismissed || !summary?.connected || !route) return null;
  const { text, attention, hasAction } = homeAssistantSummaryParts(summary, { compact: true });
  const url = `${route.url}${SYNC_PAGE}`;

  const open = () => {
    if (explained) {
      void Linking.openURL(url);
      return;
    }
    Alert.alert(
      'Match & sync is in the web app',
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

  return (
    <View style={styles.strip} accessibilityLabel="Home Assistant">
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          Home Assistant
        </Text>
        {/* One line, what needs attention first so it's never the part cut off with "…". */}
        <Text style={styles.summary} numberOfLines={1}>
          {attention ? <Text style={styles.attention}>{`${attention} · `}</Text> : null}
          {text}
        </Text>
      </View>
      <Pressable
        accessibilityRole="link"
        accessibilityHint="Opens the web app in your browser"
        onPress={open}
        hitSlop={8}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
        <Text style={styles.actionText}>{hasAction ? 'Match & sync' : 'Sync'}</Text>
        <ArrowUpRight size={15} color={colors.accentText} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close the Home Assistant summary"
        onPress={() => setDismissed(true)}
        hitSlop={10}>
        <X size={16} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      paddingVertical: 10,
      paddingHorizontal: 14,
    },
    text: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontSize: 14, fontWeight: '600' },
    summary: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
    attention: { color: colors.amber, fontWeight: '600' },
    action: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    actionText: { color: colors.accentText, fontSize: 14, fontWeight: '600' },
  });
