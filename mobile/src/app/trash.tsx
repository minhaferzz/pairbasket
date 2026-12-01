import { Stack, useRouter } from 'expo-router';
import { RotateCcw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { Button, HeaderButton, ProtocolChip } from '@/components/ui';
import { ApiClientError, NetworkError, type TrashedDevice } from '@/lib/api';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

function describe(d: TrashedDevice): string {
  return d.name?.trim() || d.model || d.manufacturer || d.codes[0]?.manualCode || 'Unnamed device';
}

function day(iso: string): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The server's Trash, as in the web app's Settings › Trash: restore, delete for good, or empty it. */
export default function TrashScreen() {
  const { colors, scheme } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { listTrash, restoreDevice, purgeDevice, emptyTrash, snapshot } = useVault();
  const [items, setItems] = useState<TrashedDevice[] | null>(null);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await listTrash();
      setItems(result.items);
      setRetentionDays(result.retentionDays);
      setError(null);
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? 'Trash lives on your server, and it can’t be reached right now.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t load Trash.',
      );
    }
  }, [listTrash]);

  useEffect(() => {
    // Loading on open is the point of this screen; the state is set after the request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const restore = async (item: TrashedDevice) => {
    setBusyId(item.id);
    setMessage(null);
    try {
      await restoreDevice(item.id);
      setItems((list) => list?.filter((d) => d.id !== item.id) ?? null);
      setMessage(`Restored ${describe(item)}.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'DUPLICATE_PAYLOAD') {
        const existingId = typeof err.details.existingDeviceId === 'string' ? err.details.existingDeviceId : null;
        const existing = existingId ? snapshot.devices.find((d) => d.id === existingId) : undefined;
        Alert.alert(
          'Can’t restore',
          `Another device in your vault${existing ? `, ${existing.name || 'unnamed'},` : ''} already uses this pairing code. Delete or edit that device first.`,
          existing
            ? [
                { text: 'OK', style: 'cancel' },
                {
                  text: 'Show it',
                  onPress: () => router.push({ pathname: '/devices/[id]', params: { id: existing.id } }),
                },
              ]
            : undefined,
        );
      } else {
        Alert.alert('Couldn’t restore', err instanceof Error ? err.message : 'Try again.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const confirmPurge = (item: TrashedDevice) =>
    Alert.alert(
      `Permanently delete ${describe(item)}?`,
      'Its pairing code and photos will be gone for good. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusyId(item.id);
            setMessage(null);
            try {
              await purgeDevice(item.id);
              setItems((list) => list?.filter((d) => d.id !== item.id) ?? null);
            } catch (err) {
              Alert.alert('Couldn’t delete', err instanceof Error ? err.message : 'Try again.');
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );

  const confirmEmpty = () => {
    const count = items?.length ?? 0;
    Alert.alert(
      `Permanently delete all ${plural(count, 'device')} in Trash?`,
      'Their pairing codes and photos will be gone for good. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Empty Trash',
          style: 'destructive',
          onPress: async () => {
            setBusyId('all');
            try {
              const purged = await emptyTrash();
              setItems([]);
              setMessage(`Permanently deleted ${plural(purged, 'device')}.`);
            } catch (err) {
              Alert.alert('Couldn’t empty Trash', err instanceof Error ? err.message : 'Try again.');
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  const header = (
    <View style={styles.intro}>
      <Text style={styles.introText}>
        {retentionDays
          ? `Deleted devices stay here for ${plural(retentionDays, 'day')}, with their photos, then are removed for good.`
          : 'Deleted devices stay here for a while, with their photos, then are removed for good.'}
      </Text>
      {message ? (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Trash',
          headerTintColor: colors.blueText,
          headerTitleStyle: { color: colors.text },
          headerStyle: { backgroundColor: colors.background },
          headerShadowVisible: false,
          headerBackTitle: 'Settings',
          headerUserInterfaceStyle: scheme,
          headerRight: () =>
            items?.length ? (
              <HeaderButton onPress={confirmEmpty} disabled={busyId !== null}>
                <Text style={styles.emptyAction}>Empty</Text>
              </HeaderButton>
            ) : null,
        }}
      />
      {items === null && !error ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.textMuted} />
        </View>
      ) : error && !items ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <Button title="Try again" onPress={() => void load()} />
        </View>
      ) : (
        <FlatList
          data={items ?? []}
          keyExtractor={(d) => d.id}
          contentContainerStyle={styles.content}
          ListHeaderComponent={header}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.textMuted} />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Trash2 size={28} color={colors.textFaint} />
              <Text style={styles.emptyText}>Trash is empty.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const protocols = [...new Set(item.codes.map((c) => c.protocol))];
            const busy = busyId === item.id || busyId === 'all';
            return (
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={{ flex: 1, gap: 6 }}>
                    <View style={styles.chips}>
                      {protocols.map((p) => (
                        <ProtocolChip key={p} protocol={p} />
                      ))}
                    </View>
                    <Text style={styles.title} numberOfLines={2}>
                      {describe(item)}
                    </Text>
                    {item.codes[0] ? <Text style={styles.code}>{item.codes[0].manualCode}</Text> : null}
                    <Text style={styles.dates}>
                      Deleted {day(item.deletedAt)} · removed for good {day(item.purgeAt)}
                    </Text>
                  </View>
                </View>
                <View style={styles.actions}>
                  <Button
                    title="Restore"
                    tone="primary"
                    icon={<RotateCcw size={16} color="#ffffff" />}
                    busy={busy && busyId === item.id}
                    disabled={busy}
                    onPress={() => void restore(item)}
                    style={{ flex: 1 }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${describe(item)} permanently`}
                    disabled={busy}
                    onPress={() => confirmPurge(item)}
                    style={({ pressed }) => [styles.purge, pressed && { backgroundColor: colors.redTint }]}>
                    <Trash2 size={20} color={colors.red} />
                  </Pressable>
                </View>
              </View>
            );
          }}
        />
      )}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, paddingBottom: 40 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
    intro: { gap: 10, marginBottom: 14 },
    introText: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
    message: { color: colors.green, fontSize: 14, fontWeight: '600' },
    errorText: { color: colors.textMuted, fontSize: 15, textAlign: 'center', lineHeight: 21 },
    emptyAction: { color: colors.red, fontSize: 16, fontWeight: '600' },
    emptyBox: {
      alignItems: 'center',
      gap: 10,
      paddingVertical: 40,
      borderRadius: 14,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: colors.borderStrong,
    },
    emptyText: { color: colors.textMuted, fontSize: 15 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 12,
    },
    cardTop: { flexDirection: 'row', gap: 12 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    title: { color: colors.text, fontSize: 17, fontWeight: '600' },
    code: { color: colors.textSoft, fontSize: 15, fontFamily: fonts.mono },
    dates: { color: colors.textMuted, fontSize: 13 },
    actions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
    purge: {
      width: 48,
      height: 48,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
  });
