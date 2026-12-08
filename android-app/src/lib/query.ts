import { AppState, type AppStateStatus } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api-client';

import { RESTAURANT_SYNC_INTERVAL_MS } from '@/features/restaurant/lib/sync';

/** How often live restaurant data (floor layout, the open order, kitchen tickets) is re-read —
 * the very same constant the web Tables/Order/Kitchen pages poll at, so both sides stay in step.
 * (The backend runs on serverless functions that can't push over WebSockets.) */
export const SYNC_INTERVAL_MS = RESTAURANT_SYNC_INTERVAL_MS;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2_000,
      gcTime: 10 * 60_000,
      // Don't hammer a 4xx: it won't fix itself. Network blips (status 0) and 5xx get retried.
      retry: (failureCount, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
        return failureCount < 3;
      },
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8_000),
      refetchOnReconnect: true,
      refetchOnWindowFocus: true,
    },
    mutations: {
      // A mutation started offline waits for the connection instead of failing instantly, then
      // runs once the network is back (onlineManager below).
      networkMode: 'online',
      retry: false,
    },
  },
});

let wired = false;

/** Connects React Query to Android: polling pauses while the app is in the background, and
 * queries/mutations pause offline and resume when the network returns. */
export function wireQueryLifecycle(): () => void {
  if (wired) return () => undefined;
  wired = true;
  const appStateSub = AppState.addEventListener('change', (status: AppStateStatus) => {
    focusManager.setFocused(status === 'active');
  });
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      setOnline(state.isConnected !== false && state.isInternetReachable !== false);
    }),
  );
  return () => {
    appStateSub.remove();
    wired = false;
  };
}
