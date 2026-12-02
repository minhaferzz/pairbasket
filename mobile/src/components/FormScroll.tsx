import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, type StyleProp, type ViewStyle } from 'react-native';

/**
 * A scrolling form that keeps the field being typed in clear of the keyboard.
 *
 * iOS: the scroll view's own keyboard insets. These forms open as sheets, where a
 * KeyboardAvoidingView misjudges how far the keyboard reaches and leaves the lower fields
 * under it. Android: the app draws edge to edge, so the window isn't resized for the
 * keyboard; padding makes room instead.
 */
export function FormScroll({
  contentContainerStyle,
  children,
}: {
  contentContainerStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const scroll = (
    <ScrollView
      contentContainerStyle={contentContainerStyle}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      automaticallyAdjustKeyboardInsets>
      {children}
    </ScrollView>
  );
  if (Platform.OS === 'ios') return scroll;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      {scroll}
    </KeyboardAvoidingView>
  );
}
