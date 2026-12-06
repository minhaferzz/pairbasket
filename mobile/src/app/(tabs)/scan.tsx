import {
  HOME_ASSISTANT_SOURCE,
  PROTOCOL_LABELS,
  externalIdFor,
  PairingCodeError,
  readAppScanRequest,
  type AppScanRequest,
  type Protocol,
} from '@pairbasket/shared';
import { scanFromURLAsync } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronRight, ImageIcon, Keyboard, Link2, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PickerSheet } from '@/components/PickerSheet';
import { Scanner } from '@/components/Scanner';
import { shrinkPhoto } from '@/components/StickerPhoto';
import { TypeCodeSheet } from '@/components/TypeCodeSheet';
import { Button, ProtocolBadge } from '@/components/ui';
import { homeAssistantLink, linkFailedMessage, newDeviceParams } from '@/lib/homeAssistantScan';
import { pairingCodesIn, type PhotoCode } from '@/lib/photoCodes';
import { quickSaveInput, requestIncompleteReview, savedLine } from '@/lib/scanSeveral';
import { type Colors, fonts, useStyles, useTheme } from '@/theme';
import { useVault, type CheckedCode } from '@/vault';

export default function ScanScreen() {
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const router = useRouter();
  const focused = useIsFocused();
  const { checkCode, snapshot, mode, saveNewDevice, createArea, setStickerPhoto, updateDevice } = useVault();
  const [found, setFound] = useState<CheckedCode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  // `?type=1` (from the first-run screen's "Type a code") opens the code sheet straight away.
  const params = useLocalSearchParams<{ type?: string; ha?: string }>();
  const { type } = params;
  useEffect(() => {
    if (type !== '1' || !focused) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opening the sheet is the point of the param
    setTyping(true);
    router.setParams({ type: undefined });
  }, [type, focused, router]);
  // Choosing a photo: the live scanner pauses meanwhile, so it can't read a code behind the picker.
  const [picking, setPicking] = useState(false);
  const [photoCodes, setPhotoCodes] = useState<PhotoCode[] | null>(null);
  // The photo a code was read from (Choose photo), kept as the device's sticker photo.
  const [pickedPhoto, setPickedPhoto] = useState<string | null>(null);
  // Scan several devices: each sticker is saved as soon as it's read, into the chosen area.
  const [several, setSeveral] = useState(false);
  const [areaId, setAreaId] = useState<string | null>(null);
  const [areaPicker, setAreaPicker] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  // The panel's height, so the scanner keeps its frame in the camera space above it.
  const [sheetHeight, setSheetHeight] = useState(0);
  // An area deleted elsewhere since it was chosen counts as none.
  const area = snapshot.areas.find((a) => a.id === areaId) ?? null;
  // `?ha=<id>&name=…` (the web app's "Scan in the PairBasket app"): the device scanned next is
  // saved linked to that Home Assistant device. Kept here, and the address tidied, so it's for
  // one device and isn't picked up again.
  const [haRequest, setHaRequest] = useState<AppScanRequest | null>(null);
  useEffect(() => {
    if (!params.ha) return;
    const request = readAppScanRequest(params);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- taking the link's request is the point of the param
    setHaRequest(request);
    if (request) {
      setSeveral(false);
      setFound(null);
    }
    router.setParams({ ha: undefined, name: undefined, manufacturer: undefined, model: undefined, area: undefined });
    // Only a new link: the request's other parameters come with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.ha, router]);
  // Done once a device here is linked to it: saved from New device, or linked with Link it. Until
  // then it stays, so cancelling New device comes back to scanning for it.
  const haDone =
    haRequest !== null &&
    snapshot.devices.some((d) => externalIdFor(d, HOME_ASSISTANT_SOURCE) === haRequest.haDeviceId);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request is finished
    if (haDone) setHaRequest(null);
  }, [haDone]);

  /** Saves a code straight away (Scan several). A code already saved is skipped. */
  const quickSave = async (code: CheckedCode) => {
    if (code.duplicateDeviceId && code.duplicateBlocking) {
      const owner = snapshot.devices.find((d) => d.id === code.duplicateDeviceId);
      setStatus(`Already saved${owner?.name?.trim() ? ` as ${owner.name.trim()}` : ''} (skipped).`);
      return;
    }
    const device = await saveNewDevice(quickSaveInput(code, area?.id ?? null));
    if (pickedPhoto) await setStickerPhoto(device.id, pickedPhoto).catch(() => undefined);
    setSavedCount((n) => n + 1);
    setStatus(savedLine(code, area?.name ?? null));
  };

  /** Checks a code. A typed code always opens the found sheet; scanned and photo codes are saved straight away when scanning several. */
  const check = async (payload: string, protocol?: Protocol, typed = false, photo: string | null = null) => {
    setPickedPhoto(photo);
    try {
      setProblem(null);
      const code = await checkCode(payload, protocol);
      if (several && !typed) {
        setStatus(null);
        await quickSave(code);
      } else {
        setFound(code);
      }
    } catch (err) {
      if (payload.trim().startsWith('{') && payload.includes('apiKey')) {
        setProblem(
          mode === 'server'
            ? 'That’s the connection QR. You’re already connected; scan a device’s sticker instead.'
            : 'That’s the connection QR. To connect your server, go to Settings › Connect a server.'
        );
      } else {
        setProblem(err instanceof PairingCodeError || err instanceof Error ? err.message : 'Not a pairing code.');
      }
      throw err;
    }
  };

  /** Reads the pairing code from a photo already on the phone: a sticker photographed before
   * the device was installed, or a screenshot. Only QR codes can be read from a photo. */
  const choosePhoto = async () => {
    setProblem(null);
    setPicking(true);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        // Android reads a QR from a photo only when it fills most of the image, so offer a crop.
        allowsEditing: Platform.OS === 'android',
        // JPEG rather than HEIC on iPhone, so the web app can show it.
        quality: 0.8,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      const uri = picked.canceled ? null : picked.assets[0]?.uri;
      if (!uri) return;
      const results = await scanFromURLAsync(uri, ['qr']);
      const codes = pairingCodesIn(results.map((r) => r.data));
      // The code is read from the full photo; the one kept is shrunk like any sticker photo.
      const kept = codes.length ? await shrinkPhoto(uri).catch(() => uri) : uri;
      if (codes.length === 1) {
        await check(codes[0]!.payload, undefined, false, kept).catch(() => undefined);
      } else if (codes.length > 1) {
        setPickedPhoto(kept);
        setPhotoCodes(codes);
      } else if (results.length) {
        setProblem('That photo has a QR code, but it isn’t a pairing code. Choose a photo of the device’s sticker.');
      } else {
        setProblem(
          Platform.OS === 'android'
            ? 'No QR code found in that photo. Try again and crop close around the QR code.'
            : 'No QR code found in that photo. Make sure the QR code is sharp and not cut off. Printed digits can’t be read from a photo; type them instead.'
        );
      }
    } catch (err) {
      setProblem(`Couldn’t read that photo. ${err instanceof Error ? err.message : ''}`.trim());
    } finally {
      setPicking(false);
    }
  };

  const existing = found?.duplicateDeviceId ? snapshot.devices.find((d) => d.id === found.duplicateDeviceId) : null;
  const existingName = existing?.name?.trim() || existing?.model || 'a saved device';
  const blocked = !!found?.duplicateDeviceId && found.duplicateBlocking;
  // Already saved, for the Home Assistant device being scanned for: offer to link it, unless it's
  // linked to another Home Assistant device, which Link it would quietly replace.
  const linkedElsewhere = !!existing && externalIdFor(existing, HOME_ASSISTANT_SOURCE) !== null;
  const offerLink = blocked && !!existing && !!haRequest && !linkedElsewhere;
  const haName = `Home Assistant’s ${haRequest?.name || 'device'}`;

  const sheet = found ? (
    <View style={styles.sheet} onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height + SHEET_BOTTOM)}>
      <View style={styles.sheetTop}>
        <ProtocolBadge protocol={found.protocol} />
      </View>
      <View style={{ gap: 3 }}>
        <Text style={styles.code} selectable>
          {found.manualCode}
        </Text>
        <Text style={styles.sub}>
          {found.duplicateDeviceId
            ? blocked
              ? offerLink
                ? `Already saved as ${existingName}. Link it to ${haName}?`
                : haRequest && linkedElsewhere
                  ? `Already saved as ${existingName}, linked to another Home Assistant device.`
                  : `Already saved as ${existingName}.`
              : `${existingName} has this setup code too. Some devices share a default code.`
            : haRequest
              ? `New code, for ${haName}`
              : [found.manufacturer, found.suggestedName].filter(Boolean).join(' · ') || 'New code'}
        </Text>
      </View>
      <View style={styles.row}>
        <Button title="Scan another" style={{ flex: 1 }} onPress={() => setFound(null)} />
        {offerLink && existing && haRequest ? (
          <Button
            title="Link it"
            tone="primary"
            style={{ flex: 1 }}
            onPress={() => {
              const request = haRequest;
              setFound(null);
              void updateDevice(existing.id, homeAssistantLink(request.haDeviceId))
                .then(() => {
                  router.push({ pathname: '/devices/[id]', params: { id: existing.id } });
                })
                .catch((err: unknown) => Alert.alert('Couldn’t link it', linkFailedMessage(err)));
            }}
          />
        ) : blocked && existing ? (
          <Button
            title="Open it"
            tone="primary"
            style={{ flex: 1 }}
            onPress={() => {
              setFound(null);
              router.push({ pathname: '/devices/[id]', params: { id: existing.id } });
            }}
          />
        ) : (
          <Button
            title="Save device"
            tone="primary"
            style={{ flex: 1 }}
            onPress={() => {
              const code = found;
              setFound(null);
              router.push({ pathname: '/new', params: newDeviceParams(code, haRequest, pickedPhoto) });
            }}
          />
        )}
      </View>
    </View>
  ) : (
    <View style={styles.sheet} onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height + SHEET_BOTTOM)}>
      {haRequest ? (
        <View style={styles.haBanner}>
          <Link2 size={17} color={colors.accentText} />
          <Text style={styles.haText} numberOfLines={2}>
            {`Linked to ${haName} when saved`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Don’t link to Home Assistant"
            hitSlop={10}
            onPress={() => setHaRequest(null)}>
            <X size={18} color={colors.textMuted} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.modes} accessibilityRole="radiogroup">
          {([false, true] as const).map((on) => (
            <Pressable
              key={String(on)}
              accessibilityRole="radio"
              accessibilityState={{ selected: several === on }}
              accessibilityHint={on ? 'Each sticker is saved as soon as it’s read' : undefined}
              onPress={() => {
                if (several === on) return;
                setSeveral(on);
                setStatus(null);
                setProblem(null);
                if (!on) setSavedCount(0);
              }}
              style={[styles.mode, several === on && styles.modeOn]}>
              <Text style={[styles.modeText, several === on && styles.modeTextOn]}>
                {on ? 'Several' : 'One device'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {several ? (
        <>
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Put them in: ${area?.name ?? 'No area'}`}
              onPress={() => setAreaPicker(true)}
              style={styles.areaButton}>
              <Text style={styles.areaLabel}>Put in</Text>
              <Text style={styles.areaName} numberOfLines={1}>
                {area?.name ?? 'No area'}
              </Text>
              <ChevronRight size={16} color={colors.textMuted} />
            </Pressable>
            {savedCount ? (
              <Button
                title={`${savedCount} saved · Review`}
                tone="primary"
                style={{ flex: 1 }}
                onPress={() => {
                  setSavedCount(0);
                  setStatus(null);
                  requestIncompleteReview();
                  router.navigate('/devices');
                }}
              />
            ) : null}
          </View>
          {/* One line that changes in place, so the panel keeps its height from sticker to sticker. */}
          <Text
            style={[styles.line, problem ? styles.problem : status ? styles.status : styles.sub]}
            numberOfLines={2}
            accessibilityLiveRegion="polite">
            {problem ?? status ?? 'Each sticker is saved as soon as it’s read. Name them later under Incomplete.'}
          </Text>
        </>
      ) : problem ? (
        <Text style={styles.problem}>{problem}</Text>
      ) : null}
      <View style={styles.row}>
        <Button
          title="Type code"
          icon={<Keyboard size={17} color={colors.text} />}
          style={{ flex: 1 }}
          onPress={() => setTyping(true)}
        />
        <Button
          title="Choose photo"
          icon={
            picking ? (
              <ActivityIndicator size="small" color={colors.text} />
            ) : (
              <ImageIcon size={17} color={colors.text} />
            )
          }
          style={{ flex: 1 }}
          disabled={picking}
          onPress={() => void choosePhoto()}
        />
      </View>
    </View>
  );

  return (
    // The bottom edge too: on iOS 26 the tab bar floats over the screen, and its height is part of
    // the bottom safe area, so the panel's buttons sit above it instead of under it.
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      {focused ? (
        <Scanner
          hint="Point at the QR on the sticker or box"
          paused={!!found || picking || !!photoCodes || areaPicker}
          onCode={(d) => check(d).catch(() => undefined)}
          overlay={sheet}
          overlayHeight={sheetHeight}
        />
      ) : (
        <View style={{ flex: 1 }} />
      )}
      <PickerSheet
        visible={!!photoCodes}
        title="Which code?"
        selected={null}
        options={(photoCodes ?? []).map((c) => ({
          value: c.payload,
          label: `${PROTOCOL_LABELS[c.protocol]} · ${c.manualCode}`,
        }))}
        onSelect={(payload) => {
          setPhotoCodes(null);
          if (payload) void check(payload, undefined, false, pickedPhoto).catch(() => undefined);
        }}
        onClose={() => setPhotoCodes(null)}
      />
      <PickerSheet
        visible={areaPicker}
        title="Put them in"
        selected={area?.id ?? null}
        options={[{ value: null, label: 'No area' }, ...snapshot.areas.map((a) => ({ value: a.id, label: a.name }))]}
        onSelect={(v) => setAreaId(v)}
        onClose={() => setAreaPicker(false)}
        createLabel="New area"
        onCreate={async (name) => setAreaId(await createArea(name))}
      />
      <TypeCodeSheet
        visible={typing}
        onClose={() => setTyping(false)}
        onSubmit={async (payload, protocol) => {
          await check(payload, protocol, true);
          setTyping(false);
        }}
      />
    </SafeAreaView>
  );
}

/** The panel's gap above the bottom of the camera. */
const SHEET_BOTTOM = 12;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: '#000' },
    sheet: {
      position: 'absolute',
      left: 8,
      right: 8,
      bottom: SHEET_BOTTOM,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: 22,
      padding: 14,
      gap: 10,
    },
    sheetTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    code: { color: colors.text, fontSize: 22, fontWeight: '600', fontFamily: fonts.mono },
    sub: { color: colors.textMuted, fontSize: 14, lineHeight: 19 },
    row: { flexDirection: 'row', gap: 8 },
    problem: { color: colors.amber, fontSize: 14, lineHeight: 19 },
    status: { color: colors.green, fontSize: 14, lineHeight: 19 },
    modes: { flexDirection: 'row', backgroundColor: colors.surfaceRaised, borderRadius: 12, padding: 3 },
    mode: { flex: 1, minHeight: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
    modeOn: { backgroundColor: colors.accent },
    modeText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
    modeTextOn: { color: colors.onAccent },
    // Two lines tall whatever it says, so the panel doesn't jump as stickers are saved.
    line: { minHeight: 38 },
    areaButton: {
      flex: 1,
      minHeight: 46,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: 12,
      paddingHorizontal: 12,
    },
    areaLabel: { color: colors.textMuted, fontSize: 14 },
    areaName: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '600' },
    haBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 42,
      borderRadius: 12,
      paddingHorizontal: 12,
      backgroundColor: colors.surfaceRaised,
    },
    haText: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 20 },
  });
