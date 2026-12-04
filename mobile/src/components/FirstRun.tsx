import { useRouter } from 'expo-router';
import { Keyboard, QrCode } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandMark } from '@/components/BrandMark';
import { readable } from '@/components/Layout';
import { Button } from '@/components/ui';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';

/**
 * What Devices shows before anything is saved: what the app is for, and the two ways to add
 * a first code. Below them, the ways back for someone who already has codes elsewhere: a
 * backup file, or (with the vault on the phone) their own PairBasket server.
 */
export function FirstRun() {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { mode } = useVault();

  return (
    <View style={styles.wrap}>
      <View style={styles.icon}>
        <BrandMark size={44} color="#ffffff" />
      </View>
      <Text style={styles.title} accessibilityRole="header">
        Save your first pairing code
      </Text>
      <Text style={styles.lead}>
        Scan the QR sticker on a device or its box, or type the code printed under it. It’s kept here for when the
        device needs pairing again, long after the sticker is gone.
      </Text>

      <View style={styles.actions}>
        <Button
          title="Scan a sticker"
          tone="primary"
          icon={<QrCode size={18} color={colors.onAccent} />}
          onPress={() => router.navigate('/scan')}
        />
        <Button
          title="Type a code"
          icon={<Keyboard size={18} color={colors.text} />}
          onPress={() => router.navigate({ pathname: '/scan', params: { type: '1' } })}
        />
      </View>
      <Text style={styles.note}>Matter, HomeKit and Z-Wave codes.</Text>

      <View style={styles.links}>
        <Text style={styles.linksLabel}>Already have codes saved?</Text>
        <Link label="Restore from a backup" onPress={() => router.push('/backups')} />
        {mode === 'local' ? (
          <Link label="Connect your PairBasket server" onPress={() => router.push('/connect')} />
        ) : null}
      </View>
    </View>
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={6} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // Readable width: on a tablet the device list is much wider than the welcome should be.
    wrap: { ...readable, alignItems: 'center', paddingTop: 32, paddingHorizontal: 8, gap: 14 },
    icon: {
      width: 72,
      height: 72,
      borderRadius: 18,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 4,
    },
    title: { color: colors.text, fontSize: 24, fontWeight: '700', textAlign: 'center' },
    lead: { color: colors.textMuted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
    actions: { alignSelf: 'stretch', gap: 10, marginTop: 10 },
    note: { color: colors.textFaint, fontSize: 13, textAlign: 'center' },
    links: { alignItems: 'center', gap: 2, marginTop: 18 },
    linksLabel: { color: colors.textMuted, fontSize: 14, marginBottom: 4 },
    link: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
    linkText: { color: colors.accentText, fontSize: 16, fontWeight: '600' },
  });
