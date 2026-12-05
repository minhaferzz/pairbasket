import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Camera, ImageIcon, ImagePlus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { PickerSheet } from '@/components/PickerSheet';
import { fitWithin } from '@/lib/photos';
import { type Colors, useStyles, useTheme } from '@/theme';
import { useVault } from '@/vault';
import { here } from '@/lib/hardware';

/** JPEG quality for a kept photo: plenty for reading a sticker, a fraction of the size. */
const QUALITY = 0.7;

/**
 * A copy of a photo shrunk so its longest side is at most PHOTO_MAX_SIDE, saved once as JPEG
 * (in the cache folder). Its size is read from the image itself: a picker's width and height
 * can be before the photo's rotation.
 */
export async function shrinkPhoto(uri: string): Promise<string> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const size = fitWithin(original.width, original.height);
  const image = size ? await ImageManipulator.manipulate(original).resize(size).renderAsync() : original;
  return (await image.saveAsync({ compress: QUALITY, format: SaveFormat.JPEG })).uri;
}

/** Takes or chooses a photo. Resolves to its file uri, or null when cancelled or not allowed. */
export async function pickPhoto(source: 'camera' | 'library'): Promise<string | null> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        'Camera not allowed',
        `Allow PairBasket to use the camera in the ${here()}’s Settings to take a photo.`
      );
      return null;
    }
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    // Full quality here: it's compressed once, when shrunk.
    quality: 1,
    // JPEG rather than the library's HEIC on iPhone: the web app has to show it too.
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  };
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  return result.canceled ? null : (result.assets[0]?.uri ?? null);
}

/** A device's sticker photo, with ways to add, replace or remove it. */
export function StickerPhoto({ deviceId, title }: { deviceId: string; title: string }) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const { photos, setStickerPhoto, removeStickerPhoto } = useVault();
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const uri = photos[deviceId];

  const use = async (source: 'camera' | 'library') => {
    try {
      const picked = await pickPhoto(source);
      if (!picked) return;
      setBusy(true);
      const small = await shrinkPhoto(picked);
      try {
        await setStickerPhoto(deviceId, small);
      } finally {
        // The kept copy is in the app's photo folder now.
        const temp = new File(small);
        if (temp.exists) temp.delete();
      }
    } catch (err) {
      Alert.alert('Couldn’t save the photo', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const confirmRemove = () =>
    Alert.alert('Remove the sticker photo?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void removeStickerPhoto(deviceId) },
    ]);

  return (
    <>
      {uri ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sticker photo"
          accessibilityHint="Replace or remove the photo"
          onPress={() => setMenu(true)}
          disabled={busy}
          style={styles.card}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Sticker photo</Text>
            {busy ? (
              <ActivityIndicator size="small" color={colors.textMuted} accessibilityLabel="Saving the photo" />
            ) : null}
          </View>
          <Image
            source={{ uri }}
            style={[styles.photo, busy && { opacity: 0.5 }]}
            contentFit="contain"
            transition={150}
          />
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setMenu(true)}
          disabled={busy}
          style={({ pressed }) => [styles.add, pressed && { backgroundColor: colors.menuPressed }]}>
          {busy ? <ActivityIndicator color={colors.accentText} /> : <ImagePlus size={20} color={colors.accentText} />}
          <Text style={styles.addText}>Add sticker photo</Text>
        </Pressable>
      )}
      <PickerSheet
        visible={menu}
        title={uri ? 'Sticker photo' : `Sticker photo for ${title}`}
        selected={null}
        options={[
          {
            value: 'camera',
            label: uri ? 'Take a new photo' : 'Take photo',
            icon: <Camera size={20} color={colors.textMuted} />,
          },
          {
            value: 'library',
            label: uri ? 'Choose a new photo' : 'Choose photo',
            icon: <ImageIcon size={20} color={colors.textMuted} />,
          },
          ...(uri
            ? [
                {
                  value: 'remove',
                  label: 'Remove photo',
                  destructive: true,
                  icon: <Trash2 size={20} color={colors.red} />,
                },
              ]
            : []),
        ]}
        onSelect={(v) => {
          // Let the sheet close before the camera, library or confirmation opens.
          if (v === 'remove') setTimeout(confirmRemove, 350);
          else if (v) setTimeout(() => void use(v as 'camera' | 'library'), 350);
        }}
        onClose={() => setMenu(false)}
      />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 12,
      gap: 10,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    title: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
    photo: { width: '100%', height: 240, borderRadius: 10, backgroundColor: colors.surfaceRaised },
    add: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      minHeight: 48,
      borderRadius: 14,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: colors.borderStrong,
    },
    addText: { color: colors.accentText, fontSize: 16, fontWeight: '600' },
  });
