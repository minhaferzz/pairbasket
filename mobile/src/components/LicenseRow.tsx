import * as WebBrowser from 'expo-web-browser';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { type Colors, fonts, useStyles, useTheme } from '@/theme';

export interface Entry {
  key: string;
  name: string;
  version: string;
  license: string;
  url: string | null;
  /** Where the library is included, for code compiled into another package. */
  via?: string;
  text: string | null;
  notice: string | null;
  /** For a library that only names its license: where to read it. */
  licenseUrl?: string | null;
}

/**
 * One package or library on the open-source licenses screens: tap to read its license, or,
 * when it only names one, to open it in the browser.
 */
export function LicenseRow({ entry, open, onToggle }: { entry: Entry; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const text = entry.text;
  const link = entry.licenseUrl ?? entry.url;
  const expandable = Boolean(text);

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={expandable ? { expanded: open } : undefined}
        accessibilityHint={
          expandable ? 'Shows the license text' : link ? 'Opens the license in the browser' : undefined
        }
        onPress={() => {
          if (expandable) onToggle();
          else if (link) void WebBrowser.openBrowserAsync(link);
        }}
        style={({ pressed }) => [styles.rowHead, pressed && { backgroundColor: colors.menuPressed }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.name}>
            {entry.name}
            {entry.version ? <Text style={styles.version}> {entry.version}</Text> : null}
          </Text>
          <Text style={styles.license}>
            {entry.license}
            {entry.via ? ` · in ${entry.via}` : ''}
          </Text>
        </View>
        {expandable ? (
          open ? (
            <ChevronDown size={18} color={colors.textFaint} />
          ) : (
            <ChevronRight size={18} color={colors.textFaint} />
          )
        ) : link ? (
          <ExternalLink size={16} color={colors.textFaint} />
        ) : null}
      </Pressable>
      {open && text ? (
        <View style={styles.body}>
          {entry.url ? (
            <Pressable accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(entry.url!)}>
              <Text style={styles.link}>{entry.url}</Text>
            </Pressable>
          ) : null}
          <Text style={styles.text} selectable>
            {text}
          </Text>
          {entry.notice ? (
            <Text style={styles.text} selectable>
              {entry.notice}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** The row that opens another screen, such as the notices inside Google's libraries. */
export function LinkRow({ title, detail, onPress }: { title: string; detail: string; onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.rowHead, pressed && { backgroundColor: colors.menuPressed }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.name}>{title}</Text>
          <Text style={styles.license}>{detail}</Text>
        </View>
        <ChevronRight size={18} color={colors.textFaint} />
      </Pressable>
    </View>
  );
}

export const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, paddingBottom: 48 },
    intro: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginBottom: 8 },
    sectionTitle: {
      color: colors.textMuted,
      fontSize: 13,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginTop: 18,
      marginBottom: 6,
      marginLeft: 4,
    },
    row: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      marginBottom: 6,
      overflow: 'hidden',
    },
    rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
    name: { color: colors.text, fontSize: 15, fontWeight: '600' },
    version: { color: colors.textMuted, fontSize: 13, fontWeight: '400' },
    license: { color: colors.textMuted, fontSize: 13 },
    body: {
      gap: 10,
      paddingHorizontal: 14,
      paddingBottom: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      paddingTop: 12,
    },
    link: { color: colors.accentText, fontSize: 13 },
    text: { color: colors.textSoft, fontSize: 11, lineHeight: 16, fontFamily: fonts.mono },
  });
