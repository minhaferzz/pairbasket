import { Stack, useLocalSearchParams } from 'expo-router';
import { Check, Trash2, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Button } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault, type ListKind } from '@/vault';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const COPY: Record<ListKind, { title: string; one: string; intro?: string; placeholder?: string }> = {
  areas: { title: 'Areas', one: 'area', placeholder: 'New area (e.g., Kitchen)' },
  categories: { title: 'Categories', one: 'category', placeholder: 'New category (e.g., Lighting)' },
  tags: {
    title: 'Tags',
    one: 'tag',
    intro: 'Tags are added on a device. Rename one to fix it everywhere; renaming onto another tag merges the two.',
  },
};

interface Item {
  id: string;
  name: string;
  count: number;
}

/** Settings › Areas, Categories or Tags, as on the web app: add, rename and delete. */
export default function ListScreen() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { kind: rawKind } = useLocalSearchParams<{ kind: string }>();
  const kind: ListKind = rawKind === 'categories' || rawKind === 'tags' ? rawKind : 'areas';
  const copy = COPY[kind];
  const { snapshot, online, createArea, createCategory, renameListItem, deleteListItem } = useVault();
  const [adding, setAdding] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const offline = online === false;

  const items = useMemo<Item[]>(() => {
    const source = kind === 'areas' ? snapshot.areas : kind === 'categories' ? snapshot.categories : snapshot.tags;
    const count = (id: string) =>
      snapshot.devices.filter((d) =>
        kind === 'areas' ? d.areaId === id : kind === 'categories' ? d.categoryId === id : d.tags.some((t) => t.id === id),
      ).length;
    return source
      .map((x) => ({ id: x.id, name: x.name, count: count(x.id) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [kind, snapshot]);

  const run = async (key: string, failure: string, action: () => Promise<void>) => {
    setBusy(key);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      Alert.alert(failure, err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const add = () => {
    const name = adding.trim();
    if (!name) return;
    void run('add', `Couldn’t add the ${copy.one}`, async () => {
      await (kind === 'areas' ? createArea(name) : createCategory(name));
      setAdding('');
      setMessage(`Added “${name}”.`);
    });
  };

  const rename = (item: Item, raw: string) => {
    const name = raw.trim();
    if (!name || name === item.name) {
      setEditing(null);
      return;
    }
    const save = () =>
      void run(item.id, `Couldn’t rename the ${copy.one}`, async () => {
        const result = await renameListItem(kind, item.id, name);
        setEditing(null);
        setMessage(result.merged ? `Merged “${item.name}” into “${result.name}”.` : `Renamed “${item.name}” to “${result.name}”.`);
      });
    const target =
      kind === 'tags' ? items.find((t) => t.id !== item.id && t.name.toLowerCase() === name.toLowerCase()) : undefined;
    if (!target) return save();
    Alert.alert(
      `Merge “${item.name}” into “${target.name}”?`,
      `${plural(item.count, 'device')} tagged “${item.name}” will be tagged “${target.name}” instead, and “${item.name}” goes away.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Merge', onPress: save },
      ],
    );
  };

  const remove = (item: Item) => {
    const detail =
      kind === 'areas'
        ? item.count
          ? `${plural(item.count, 'device')} in it will have no area. The devices themselves are kept.`
          : 'No devices are in this area.'
        : kind === 'categories'
          ? item.count
            ? `${plural(item.count, 'device')} will lose this category. The devices themselves are kept.`
            : 'No devices use this category.'
          : item.count
            ? `It will be removed from ${plural(item.count, 'device')}.`
            : 'No devices have this tag.';
    Alert.alert(`Delete “${item.name}”?`, detail, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void run(item.id, `Couldn’t delete the ${copy.one}`, async () => {
            await deleteListItem(kind, item.id);
            setMessage(`Deleted “${item.name}”.`);
          }),
      },
    ]);
  };

  const header = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      {copy.intro ? <Text style={styles.note}>{copy.intro}</Text> : null}
      {offline ? <Text style={styles.warning}>Offline. Changes need PairBasket to be reachable.</Text> : null}
      {copy.placeholder ? (
        <View style={styles.addRow}>
          <TextInput
            value={adding}
            onChangeText={setAdding}
            placeholder={copy.placeholder}
            placeholderTextColor={colors.textFaint}
            style={styles.input}
            returnKeyType="done"
            onSubmitEditing={add}
            editable={!offline}
            accessibilityLabel={copy.placeholder}
          />
          <Button
            title="Add"
            tone="primary"
            busy={busy === 'add'}
            disabled={offline || !adding.trim() || busy === 'add'}
            onPress={add}
          />
        </View>
      ) : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ title: copy.title }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          contentInsetAdjustmentBehavior="automatic"
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={header}
          ListEmptyComponent={<Text style={styles.note}>No {copy.title.toLowerCase()} yet.</Text>}
          renderItem={({ item, index }) => {
            const first = index === 0;
            const last = index === items.length - 1;
            const shape = [styles.row, first && styles.rowFirst, last && styles.rowLast, !last && styles.rowDivider];
            if (editing?.id === item.id) {
              return (
                <View style={shape}>
                  <TextInput
                    value={editing.name}
                    onChangeText={(name) => setEditing({ id: item.id, name })}
                    autoFocus
                    selectTextOnFocus
                    style={[styles.input, { flex: 1 }]}
                    returnKeyType="done"
                    onSubmitEditing={() => rename(item, editing.name)}
                    accessibilityLabel={`New name for ${item.name}`}
                  />
                  {busy === item.id ? (
                    <ActivityIndicator color={colors.accentText} />
                  ) : (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Save"
                        hitSlop={8}
                        onPress={() => rename(item, editing.name)}
                        style={styles.icon}>
                        <Check size={20} color={colors.accentText} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Cancel"
                        hitSlop={8}
                        onPress={() => setEditing(null)}
                        style={styles.icon}>
                        <X size={20} color={colors.textMuted} />
                      </Pressable>
                    </>
                  )}
                </View>
              );
            }
            return (
              <View style={shape}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Rename ${item.name}`}
                  accessibilityHint={plural(item.count, 'device')}
                  disabled={offline}
                  onPress={() => setEditing({ id: item.id, name: item.name })}
                  style={styles.rowMain}>
                  <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.count}>{item.count}</Text>
                </Pressable>
                {busy === item.id ? (
                  <ActivityIndicator color={colors.textMuted} />
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${item.name}`}
                    hitSlop={8}
                    disabled={offline}
                    onPress={() => remove(item)}
                    style={[styles.icon, offline && { opacity: 0.4 }]}>
                    <Trash2 size={18} color={colors.red} />
                  </Pressable>
                )}
              </View>
            );
          }}
          ListFooterComponent={
            items.length ? <Text style={[styles.note, { marginTop: 10 }]}>Tap a name to rename it.</Text> : undefined
          }
        />
      </KeyboardAvoidingView>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    content: { padding: 16, paddingBottom: 48 },
    note: { color: colors.textMuted, fontSize: 14, lineHeight: 19 },
    warning: { color: colors.amber, fontSize: 14, lineHeight: 19 },
    message: { color: colors.green, fontSize: 14, lineHeight: 19 },
    addRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    input: {
      flex: 1,
      minHeight: 46,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.surfaceRaised,
      color: colors.text,
      fontSize: 16,
    },
    row: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingLeft: 14,
      paddingRight: 8,
      paddingVertical: 6,
      backgroundColor: colors.surface,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: colors.border,
    },
    rowFirst: { borderTopWidth: 1, borderTopLeftRadius: 14, borderTopRightRadius: 14 },
    rowLast: { borderBottomWidth: 1, borderBottomLeftRadius: 14, borderBottomRightRadius: 14 },
    rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 40 },
    name: { flex: 1, color: colors.text, fontSize: 16 },
    count: { color: colors.textMuted, fontSize: 15, fontVariant: ['tabular-nums'] },
    icon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  });
