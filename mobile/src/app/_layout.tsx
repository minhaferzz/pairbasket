import * as DeviceInfo from 'expo-device';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppLock } from '@/components/AppLock';
import { BrandMark } from '@/components/BrandMark';
import { readable } from '@/components/Layout';
import { Button } from '@/components/ui';
import { hardwareFor, here, setHardware } from '@/lib/hardware';
import { ThemeProvider, useTheme } from '@/theme';
import { VaultProvider, useVault } from '@/vault';

void SplashScreen.preventAutoHideAsync();

// Messages say "this iPhone", "this iPad", "this phone" or "this tablet" (see lib/hardware).
setHardware(
  hardwareFor(
    Platform.OS,
    Platform.OS === 'ios' ? Platform.isPad : DeviceInfo.deviceType === DeviceInfo.DeviceType.TABLET
  )
);

/** Native headers, tab bars and the status bar follow the app's theme. */
function NavigationChrome({ children }: { children: ReactNode }) {
  const { colors, scheme } = useTheme();
  const theme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accentText,
        background: colors.background,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
      },
    };
  }, [colors, scheme]);
  return (
    <NavigationTheme value={theme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {children}
    </NavigationTheme>
  );
}

function RootStack() {
  const { colors, scheme } = useTheme();
  const { status } = useVault();
  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync();
  }, [status]);
  if (status === 'loading') return null;
  if (status === 'error') return <OpenError />;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        // Every screen says its status bar style, so closing Flip through (always light) puts
        // the theme's back; on Android nothing else would.
        statusBarStyle: scheme === 'dark' ? 'light' : 'dark',
      }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(tabs)" />
      {/* Flip through is always on black, so its status bar is light in either theme. */}
      <Stack.Screen
        name="flip"
        options={{ presentation: 'fullScreenModal', animation: 'fade', statusBarStyle: 'light' }}
      />
      {/*
        Form sheets with Cancel and Save in their header. On iOS the header must be on from the
        start: a modal that turns its header on from inside the screen (as these do, to add their
        buttons) gets none, and react-native-screens warns it would remount the screen.
      */}
      <Stack.Screen name="new" options={{ presentation: 'modal', headerShown: true }} />
      <Stack.Screen name="edit/[id]" options={{ presentation: 'modal', headerShown: true }} />
      <Stack.Screen name="bulk-edit" options={{ presentation: 'modal', headerShown: true }} />
      <Stack.Screen name="merge" options={{ presentation: 'modal', headerShown: true }} />
      <Stack.Screen name="add-code/[id]" options={{ presentation: 'modal', headerShown: true }} />
      <Stack.Screen name="trash" options={{ headerShown: true, title: 'Trash' }} />
      <Stack.Screen name="nearby" options={{ headerShown: true, title: 'Find this device', headerBackTitle: 'Scan' }} />
      <Stack.Screen name="lists/[kind]" options={{ headerShown: true, title: '', headerBackTitle: 'Settings' }} />
      <Stack.Screen name="backups" options={{ headerShown: true, title: 'Backups', headerBackTitle: 'Settings' }} />
      <Stack.Screen
        name="licenses"
        options={{ headerShown: true, title: 'Open source licenses', headerBackTitle: 'Settings' }}
      />
      <Stack.Screen
        name="google-notices"
        options={{ headerShown: true, title: 'In Google’s libraries', headerBackTitle: 'Licenses' }}
      />
      {/* Opened from Settings: the app works without a server, so this is never in the way. */}
      <Stack.Screen name="connect" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    // Keeps typed-in fields clear of the keyboard (see FormScroll).
    <KeyboardProvider>
      <ThemeProvider>
        <NavigationChrome>
          <VaultProvider>
            <AppLock>
              <RootStack />
            </AppLock>
          </VaultProvider>
        </NavigationChrome>
      </ThemeProvider>
    </KeyboardProvider>
  );
}

/** The phone's vault couldn't be opened: say so, keep the reason, and offer to try again. */
function OpenError() {
  const { colors } = useTheme();
  const { openError, retryOpen } = useVault();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={[errorStyles.content, readable]}>
        <View style={[errorStyles.icon, { backgroundColor: colors.accent }]}>
          <BrandMark size={44} color="#ffffff" />
        </View>
        <Text style={[errorStyles.title, { color: colors.text }]} accessibilityRole="header">
          PairBasket couldn’t open your codes
        </Text>
        <Text style={[errorStyles.body, { color: colors.textMuted }]}>
          They’re still on this {here()}. Try again; if it keeps happening, restart the {here()}, or report it with the
          details below.
        </Text>
        <Button title="Try again" tone="primary" onPress={retryOpen} style={{ alignSelf: 'stretch' }} />
        {openError ? (
          <Text selectable style={[errorStyles.detail, { color: colors.textMuted, borderColor: colors.border }]}>
            {openError}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const errorStyles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 16 },
  icon: { width: 72, height: 72, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  detail: { fontSize: 12, lineHeight: 17, borderWidth: 1, borderRadius: 10, padding: 10, alignSelf: 'stretch' },
});
