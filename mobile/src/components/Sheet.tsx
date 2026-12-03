import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type Colors, useStyles } from '@/theme';

/**
 * A panel that rises from the bottom over a dimmed screen: Filters, a picker, typing a code.
 * It keeps above the keyboard (react-native-keyboard-controller, which measures the keyboard
 * correctly on Android, where React Native's own KeyboardAvoidingView is off by the system
 * bars), clears the home indicator, and is at most 85% of the screen tall. A tap on the dimmed
 * area or the Android back button closes it.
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
  const { height } = useWindowDimensions();
  // Above the keyboard there's no home indicator to clear, only the usual margin.
  const keyboardUp = useKeyboardState((state) => state.isVisible);
  const bottom = (keyboardUp ? 0 : insets.bottom) + (padded ? 16 : 12);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} onShow={onShow}>
      <KeyboardAvoidingView behavior="padding" automaticOffset style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View
          style={[styles.sheet, padded && styles.padded, { paddingBottom: bottom, maxHeight: height * 0.85 }, style]}>
          {grabber ? <View style={styles.grabber} /> : null}
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1 },
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: { backgroundColor: colors.menu, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8 },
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
