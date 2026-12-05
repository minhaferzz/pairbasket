import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';

import { readable } from '@/components/Layout';
import { type Entry, LicenseRow, makeStyles } from '@/components/LicenseRow';
import { Button } from '@/components/ui';
import { type GoogleNotices, loadGoogleNotices } from '@/lib/googleNotices';
import { useStyles, useTheme } from '@/theme';

/** A component's license, named by its text's first line ("Apache License", a copyright line). */
function heading(text: string): string {
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  const t = line.trim();
  return t.length > 70 ? `${t.slice(0, 69)}…` : t;
}

function entries(notices: GoogleNotices): Entry[] {
  return notices.components.map((c) => {
    const texts = c.texts.map((i) => notices.texts[i] ?? '');
    return {
      key: c.name,
      name: c.name,
      version: '',
      license: texts.length > 1 ? `${texts.length} licenses` : heading(texts[0] ?? ''),
      url: null,
      text: texts.join('\n\n――――――――\n\n'),
      notice: null,
    };
  });
}

/**
 * Open source licenses › Open-source code in Google's libraries (Android): the third-party
 * components ML Kit and Play services carry, and their licenses. About 1 MB, so it's read
 * from a file when this opens rather than kept in the app's JavaScript.
 */
export default function GoogleNoticesScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const [data, setData] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    loadGoogleNotices().then(
      (notices) => live && setData(notices ? entries(notices) : []),
      () => live && setFailed(true)
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (!data) {
    return (
      <View style={[styles.content, readable, { alignItems: 'center', gap: 12, paddingTop: 48 }]}>
        {failed ? (
          <>
            <Text style={styles.intro}>The licenses couldn’t be read.</Text>
            <Button
              title="Try again"
              onPress={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            />
          </>
        ) : (
          <ActivityIndicator color={colors.accentText} accessibilityLabel="Loading licenses" />
        )}
      </View>
    );
  }

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={data}
      keyExtractor={(item) => item.key}
      contentContainerStyle={[styles.content, readable]}
      initialNumToRender={30}
      ListHeaderComponent={
        <Text style={styles.intro}>
          Google’s ML Kit and Play services libraries aren’t open source, but include the open-source components below.
          Tap one for its license.
        </Text>
      }
      renderItem={({ item }) => (
        <LicenseRow
          entry={item}
          open={open === item.key}
          onToggle={() => setOpen(open === item.key ? null : item.key)}
        />
      )}
    />
  );
}
