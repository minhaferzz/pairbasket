import { Stack } from 'expo-router';

import { colors } from '@/theme';

export const unstable_settings = { anchor: 'index' };

export default function DevicesLayout() {
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.blueText,
        headerTitleStyle: { color: colors.text },
        headerLargeTitleStyle: { color: colors.text },
        contentStyle: { backgroundColor: colors.background },
        headerUserInterfaceStyle: 'dark',
      }}>
      <Stack.Screen name="index" options={{ title: 'Devices', headerLargeTitleEnabled: true }} />
      <Stack.Screen name="[id]" options={{ title: '', headerBackTitle: 'Devices' }} />
    </Stack>
  );
}
