import { NativeTabs } from 'expo-router/native-tabs';

import { useTheme } from '@/theme';
import { useVault } from '@/vault';

export default function TabsLayout() {
  const { colors } = useTheme();
  const { queue } = useVault();
  const waiting = queue.filter((q) => q.state === 'waiting').length;
  return (
    <NativeTabs
      backgroundColor={colors.surface}
      indicatorColor={colors.accentTint}
      labelStyle={{ selected: { color: colors.accentText } }}>
      <NativeTabs.Trigger name="devices">
        <NativeTabs.Trigger.Label>Devices</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="square.grid.2x2" md="grid_view" />
        {waiting ? <NativeTabs.Trigger.Badge>{String(waiting)}</NativeTabs.Trigger.Badge> : null}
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
