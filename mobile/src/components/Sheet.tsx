import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PANEL_WIDTH, WIDE } from '@/lib/layout';
import { type Colors, useStyles } from '@/theme';

/**
 * A panel that rises from the bottom over a dimmed screen: Filters, a picker, typing a code.
 * It keeps above the keyboard (react-native-keyboard-controller, which measures the keyboard
 * correctly on Android, where React Native's own KeyboardAvoidingView is off by the system
 * bars), clears the home indicator, and is at most 85% of the screen tall. A tap on the dimmed
 * area or the Android back button closes it.
 *
 * On a tablet (a window at least `WIDE` across) it's a card in the middle of the screen
 * instead, at most `PANEL_WIDTH` wide: a panel stretched along the bottom of an iPad is a long
 * way from where the eye is, and mostly empty.
 *
 * `padded` (the default) gives it the usual padding and spacing between its children; a sheet
 * with its own header and scrolling list sets it false and lays itself out.
 */
export function Sheet({
  visible,
  onClose,
  onShow,
  padded = true,
  grabber = false,
  style,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** Runs each time it opens, to reset what it shows. */
  onShow?: () => void;
  padded?: boolean;
  /** The small bar at the top that says it's a sheet (for a tall one). */
  grabber?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const wide = width >= WIDE;
  // Above the keyboard there's no home indicator to clear, only the usual margin. A card in
  // the middle is clear of it anyway.
  const keyboardUp = useKeyboardState((state) => state.isVisible);
  const bottom = (keyboardUp || wide ? 0 : insets.bottom) + (padded ? 16 : 12);
  return (
    <Modal
      visible={visible}
      transparent
      animationType={wide ? 'fade' : 'slide'}
      supportedOrientations={ALL_ORIENTATIONS}
      onRequestClose={onClose}
      onShow={onShow}>
      <KeyboardAvoidingView behavior="padding" automaticOffset style={[styles.fill, wide && styles.centre]}>
        <Pressable
          style={wide ? styles.backdropBehind : styles.backdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.sheet,
            wide && styles.card,
            padded && styles.padded,
            { paddingBottom: bottom, maxHeight: height * 0.85 },
            style,
          ]}>
          {grabber && !wide ? <View style={styles.grabber} /> : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * A React Native Modal on iOS only turns with the screen in the orientations it lists, which
 * default to portrait: without this, opening a sheet on an iPad held sideways flips the app
 * upright. Phones stay in portrait anyway (app.json).
 */
const ALL_ORIENTATIONS = ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'] as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    centre: { alignItems: 'center', justifyContent: 'center', padding: 24 },
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    backdropBehind: { ...StyleSheet.absoluteFill, backgroundColor: colors.backdrop },
    sheet: { backgroundColor: colors.menu, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8 },
    card: { width: '100%', maxWidth: PANEL_WIDTH, borderRadius: 22 },
    // paddingTop too: React Native lets the sheet's own paddingTop win over padding.
    padded: { padding: 18, paddingTop: 18, gap: 12 },
    grabber: {
      alignSelf: 'center',
      width: 40,
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.borderStrong,
      marginBottom: 4,
    },
  });
