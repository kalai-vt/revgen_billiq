import { useEffect } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClientProvider } from '@tanstack/react-query';
import { useCartStore } from '@/features/pos/store/cartStore';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFonts, Geist_400Regular, Geist_500Medium, Geist_600SemiBold, Geist_700Bold } from '@expo-google-fonts/geist';
import { queryClient, wireQueryLifecycle } from '~/lib/query';
import { useAuthStore } from '~/lib/session';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { flushActivity, isSessionHeld, lastActivity, noteActivity, shouldLock } from '~/lib/sessionLock';
import { ToastHost } from '~/components/toast';
import { SubscriptionBlockedOverlay } from '~/components/chrome';
import { colors } from '~/theme';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Icon fonts load with the text fonts, so tab and screen icons never pop in after first paint.
  const [fontsLoaded, fontError] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
    ...Feather.font,
    ...MaterialCommunityIcons.font,
  });
  const status = useAuthStore((s) => s.status);
  const tenantId = useAuthStore((s) => s.tenant?.id ?? null);

  useEffect(() => {
    const unwire = wireQueryLifecycle();
    void useAuthStore.getState().bootstrap();
    void useDevicePrinters.getState().load();
    return unwire;
  }, []);

  // 10-minute lock: sign out after 10 minutes without use — app closed, in the background, or open
  // with nobody touching it. Every touch counts as use (the capture handler on the root view below);
  // a screen that's watched rather than touched (the kitchen display) holds the session while shown.
  useEffect(() => {
    const lockIfIdle = () => {
      if (useAuthStore.getState().status === 'signedIn' && shouldLock(lastActivity(), Date.now())) {
        void useAuthStore.getState().lock();
        return true;
      }
      return false;
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        // Android may kill a backgrounded app without warning; the next start checks this time.
        void flushActivity();
        return;
      }
      if (!lockIfIdle()) void useAuthStore.getState().refreshProfile();
      noteActivity(); // coming back is a use
    });
    const tick = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      if (isSessionHeld()) noteActivity();
      else lockIfIdle();
    }, 30_000);
    return () => {
      sub.remove();
      clearInterval(tick);
    };
  }, []);

  // Nothing cached for one account may ever render for the next one on a shared till.
  useEffect(() => {
    if (status === 'signedOut') {
      queryClient.clear();
      useCartStore.getState().clear();
    }
  }, [status, tenantId]);

  const ready = (fontsLoaded || !!fontError) && status !== 'booting';
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        {/* Sees every touch start (sheets and dialogs included) on its way down, and returns false
            so the touch still goes to whatever was pressed. */}
        <View style={styles.root} onStartShouldSetResponderCapture={onAnyTouch}>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }} />
          <SubscriptionBlockedOverlay />
          <ToastHost />
        </View>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

function onAnyTouch(): boolean {
  noteActivity();
  return false;
}

const styles = StyleSheet.create({ root: { flex: 1 } });
