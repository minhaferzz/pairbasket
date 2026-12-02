import { Redirect } from 'expo-router';

/** The app's start: the devices in the vault, on this phone or a connected server. */
export default function Index() {
  return <Redirect href="/devices" />;
}
