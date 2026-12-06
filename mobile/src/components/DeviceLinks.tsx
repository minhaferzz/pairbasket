import {
  HOME_ASSISTANT_SOURCE,
  externalSourceLabel,
  homeAssistantDashboardCard,
  homeAssistantDevicePage,
  shortExternalId,
  type ExternalRef,
} from '@pairbasket/shared';
import * as Clipboard from 'expo-clipboard';
import { Check, Copy, Ellipsis, EllipsisVertical, ExternalLink, SquareCode } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';
import { PickerSheet } from './PickerSheet';

/**
 * In a device's details, its ids in other systems, as on the web: a slim card for each with the
 * system's name, its id (cut in the middle) with a copy button, and for Home Assistant a ⋯ menu:
 * Open in Home Assistant, once its address is saved, and Copy dashboard card. Home Assistant
 * first, then the others by name. The phone can't read Home Assistant's own device names.
 */
export function DeviceLinks({ links, deviceName }: { links: readonly ExternalRef[]; deviceName: string }) {
  const styles = useStyles(makeStyles);
  const haUrl = useHomeAssistantUrl(links.some((l) => l.source === HOME_ASSISTANT_SOURCE));
  if (!links.length) return null;
  const sorted = [...links].sort(
    (a, b) =>
      Number(b.source === HOME_ASSISTANT_SOURCE) - Number(a.source === HOME_ASSISTANT_SOURCE) ||
      a.source.localeCompare(b.source)
  );
  return (
    <View style={styles.section}>
      <Text style={styles.heading} accessibilityRole="header">
        Linked to
      </Text>
      {sorted.map((link) => (
        <LinkCard key={link.source} link={link} deviceName={deviceName} haUrl={haUrl} />
      ))}
    </View>
  );
}

/** Home Assistant's saved address, read from the server's settings when there's a link to open. */
function useHomeAssistantUrl(wanted: boolean): string | null {
  const { mode, getServerSettings } = useVault();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || mode !== 'server') return;
    let live = true;
    // Offline, or an older server: no Open, and nothing worth an error.
    getServerSettings()
      .then((s) => live && setUrl(s.homeAssistant?.url ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [wanted, mode, getServerSettings]);
  return url;
}

function LinkCard({ link, deviceName, haUrl }: { link: ExternalRef; deviceName: string; haUrl: string | null }) {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const { connection } = useVault();
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState<'id' | 'card' | null>(null);
  const { source, id } = link;
  const name = source ? externalSourceLabel(source) : 'An import';
  const isHa = source === HOME_ASSISTANT_SOURCE;

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async (what: 'id' | 'card') => {
    const origin = connection?.serverUrl;
    if (what === 'card' && !origin) return;
    await Clipboard.setStringAsync(what === 'id' ? id : homeAssistantDashboardCard(origin!, id, deviceName));
    setCopied(what);
  };

  const actions = isHa
    ? [
        ...(haUrl
          ? [
              {
                value: 'open',
                label: 'Open in Home Assistant',
                icon: <ExternalLink size={20} color={colors.textMuted} />,
              },
            ]
          : []),
        ...(connection
          ? [
              {
                value: 'card',
                label: 'Copy dashboard card',
                icon: <SquareCode size={20} color={colors.textMuted} />,
              },
            ]
          : []),
      ]
    : [];

  return (
    <View style={styles.card}>
      <View style={styles.text}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        <View style={styles.idLine}>
          <Text style={styles.id} numberOfLines={1} selectable>
            {shortExternalId(id)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copied === 'id' ? 'Copied' : `Copy ${name} id`}
            onPress={() => void copy('id')}
            hitSlop={10}>
            {copied === 'id' ? (
              <Check size={15} color={colors.accentText} />
            ) : (
              <Copy size={15} color={colors.textMuted} />
            )}
          </Pressable>
        </View>
      </View>
      {actions.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied === 'card' ? 'Copied the dashboard card' : `More for ${name}`}
          onPress={() => setMenu(true)}
          hitSlop={10}
          style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
          {copied === 'card' ? (
            <Check size={20} color={colors.accentText} />
          ) : Platform.OS === 'android' ? (
            <EllipsisVertical size={20} color={colors.textMuted} />
          ) : (
            <Ellipsis size={20} color={colors.textMuted} />
          )}
        </Pressable>
      ) : null}
      {actions.length ? (
        <PickerSheet
          visible={menu}
          title={name}
          selected={null}
          options={actions}
          onSelect={(v) => {
            if (v === 'open' && haUrl) void Linking.openURL(homeAssistantDevicePage(haUrl, id));
            else if (v === 'card') void copy('card');
          }}
          onClose={() => setMenu(false)}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 8 },
    heading: {
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: colors.textMuted,
      paddingHorizontal: 4,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      paddingVertical: 10,
      paddingLeft: 14,
      paddingRight: 8,
    },
    text: { flex: 1, minWidth: 0, gap: 2 },
    name: { color: colors.text, fontSize: 15, fontWeight: '600' },
    idLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    id: { flexShrink: 1, color: colors.textMuted, fontSize: 13, fontFamily: fonts.mono },
    more: { padding: 6 },
  });
