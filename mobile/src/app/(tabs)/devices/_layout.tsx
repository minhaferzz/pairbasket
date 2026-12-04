import { Stack } from 'expo-router';

import { useTheme } from '@/theme';

export const unstable_settings = { anchor: 'index' };

export default function DevicesLayout() {
  const { colors, scheme } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.accentText,
        headerTitleStyle: { color: colors.text },
        headerLargeTitleStyle: { color: colors.text },
        contentStyle: { backgroundColor: colors.background },
        headerUserInterfaceStyle: scheme,
        statusBarStyle: scheme === 'dark' ? 'light' : 'dark',
      }}>
      <Stack.Screen name="index" options={{ title: 'Devices', headerLargeTitleEnabled: true }} />
      <Stack.Screen name="[id]" options={{ title: '', headerBackTitle: 'Devices' }} />
    </Stack>
  );
}
