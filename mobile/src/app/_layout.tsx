import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, type ReactNode } from 'react';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { AppLock } from '@/components/AppLock';
import { ThemeProvider, useTheme } from '@/theme';
import { VaultProvider, useVault } from '@/vault';

void SplashScreen.preventAutoHideAsync();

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
  const { colors } = useTheme();
  const { status } = useVault();
  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync();
  }, [status]);
  if (status === 'loading') return null;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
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
      <Stack.Screen name="lists/[kind]" options={{ headerShown: true, title: '', headerBackTitle: 'Settings' }} />
      <Stack.Screen name="backups" options={{ headerShown: true, title: 'Backups', headerBackTitle: 'Settings' }} />
      <Stack.Screen
        name="licenses"
        options={{ headerShown: true, title: 'Open source licenses', headerBackTitle: 'Settings' }}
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
