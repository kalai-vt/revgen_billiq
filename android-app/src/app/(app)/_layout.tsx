import { Redirect, Stack } from 'expo-router';
import { useAuthStore } from '~/lib/session';
import { colors } from '~/theme';

/** Everything behind sign-in. Tabs live in (tabs); full-screen flows (an order, the bill, an
 * invoice, settings pages) are stacked on top of them. */
export default function SignedInLayout() {
  const status = useAuthStore((s) => s.status);
  if (status !== 'signedIn') return <Redirect href="/login" />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }} />;
}
