import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

/** Space kept between the field being typed in and the top of the keyboard. */
export const KEYBOARD_GAP = 24;

/**
 * A scrolling form that keeps the field being typed in clear of the keyboard, on both
 * platforms. React Native's own KeyboardAvoidingView misjudges the keyboard in two places
 * here: inside iOS sheets, and on Android, where the app draws edge to edge and the keyboard
 * events it gets are off by the status and navigation bars. react-native-keyboard-controller
 * reads the real keyboard size from the system and scrolls the focused field into view.
 */
export function FormScroll({
  contentContainerStyle,
  children,
}: {
  contentContainerStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <KeyboardAwareScrollView
      contentContainerStyle={contentContainerStyle}
      bottomOffset={KEYBOARD_GAP}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive">
      {children}
    </KeyboardAwareScrollView>
  );
}
