import { Redirect } from 'expo-router';
import { useAuthStore } from '~/lib/session';

export default function Index() {
  const status = useAuthStore((s) => s.status);
  return <Redirect href={status === 'signedIn' ? '/billing' : '/login'} />;
}
