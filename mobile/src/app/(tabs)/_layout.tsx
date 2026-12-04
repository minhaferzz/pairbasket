import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { LayoutGrid, ScanQrCode, Settings } from 'lucide-react-native';

import { useAndroidTablet } from '@/components/Layout';
import { useTheme } from '@/theme';

export default function TabsLayout() {
  const { colors } = useTheme();
  const rail = useAndroidTablet();

  if (rail) return <TabletRail />;
  return (
    <NativeTabs
      backgroundColor={colors.surface}
      indicatorColor={colors.accentTint}
      labelStyle={{ selected: { color: colors.accentText } }}>
      <NativeTabs.Trigger name="devices">
        <NativeTabs.Trigger.Label>Devices</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="square.grid.2x2" md="grid_view" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="scan">
        <NativeTabs.Trigger.Label>Scan</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="qrcode.viewfinder" md="qr_code_scanner" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="gearshape" md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

/**
 * Android tablets: the same three tabs as a Material navigation rail down the left edge (see
 * `useAndroidTablet`), with the native tabs' colours, so the screen keeps its full height.
 */
function TabletRail() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarPosition: 'left',
        tabBarVariant: 'material',
        // Icon above label: a narrow rail rather than a wide sidebar.
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: colors.accentText,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarActiveBackgroundColor: colors.accentTint,
        tabBarStyle: { backgroundColor: colors.surface, borderRightColor: colors.border },
        sceneStyle: { backgroundColor: colors.background },
      }}>
      <Tabs.Screen
        name="devices"
        options={{ title: 'Devices', tabBarIcon: ({ color, size }) => <LayoutGrid color={color} size={size} /> }}
      />
      <Tabs.Screen
        name="scan"
        options={{ title: 'Scan', tabBarIcon: ({ color, size }) => <ScanQrCode color={color} size={size} /> }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: 'Settings', tabBarIcon: ({ color, size }) => <Settings color={color} size={size} /> }}
      />
    </Tabs>
  );
}
