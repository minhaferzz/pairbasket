import { Redirect } from 'expo-router';

import { useVault } from '@/vault';

/** The app's start: Devices once this phone is linked to a vault, Connect before that. */
export default function Index() {
  const { status } = useVault();
  return <Redirect href={status === 'ready' ? '/devices' : '/connect'} />;
}
