import { Redirect, Stack, usePathname } from 'expo-router';
import { useAuthStore } from '~/lib/session';
import { colors } from '~/theme';

/** Everything behind sign-in. Tabs live in (tabs); full-screen flows (an order, the bill, an
 * invoice, settings pages) are stacked on top of them. */
export default function SignedInLayout() {
  const status = useAuthStore((s) => s.status);
  const role = useAuthStore((s) => s.user?.role);
  const path = usePathname();
  if (status !== 'signedIn') return <Redirect href="/login" />;
  if (role === "waiter" && path !== "/waiter" && path !== "/settings/profile") return <Redirect href="/waiter" />;
  if (role !== "waiter" && path === "/waiter") return <Redirect href="/billing" />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }} />;
}
