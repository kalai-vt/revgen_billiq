import type { ComponentProps, ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { useAuthStore } from '~/lib/session';
import { APP_ENV } from '~/lib/serverConfig';
import { useOnline } from '~/lib/useOnline';
import { useLayout } from '~/lib/layout';
import { SYNC_INTERVAL_MS } from '~/lib/query';
import { colors, fonts, radius, shadow, space } from '~/theme';
import { AppText, Avatar, Button } from './ui';

/** Restaurant-flavoured glyphs (table & chairs, chef hat, cloche…) Feather doesn't have. */
export type McIconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

/** The phone app bar on the main tabs: brand on the left; the kitchen bell (with a count of
 * tickets whose food is ready) and the signed-in user on the right. The tablet rail already
 * carries the brand, so it is phone-only. Every control does something — no decorative icons. */
export function BrandBar({ subtitle }: { subtitle?: string }) {
  const { isTablet, gutter } = useLayout();
  const user = useAuthStore((s) => s.user);
  const restaurant = useFeatureFlag('restaurant');
  const kot = useFeatureFlag('kot');
  const kitchenOn = restaurant && kot;
  // Same query as the Kitchen tab, so the two share one cache entry and one poll.
  const kots = useQuery({
    queryKey: ['restaurant', 'kots'],
    queryFn: () => restaurantApi.listKots(),
    refetchInterval: SYNC_INTERVAL_MS,
    enabled: kitchenOn && !isTablet,
  });
  if (isTablet) return null;
  const ready = (kots.data ?? []).filter((k) => k.status === 'ready').length;
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email;

  return (
    <View style={[styles.brandBar, { paddingHorizontal: gutter }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open menu"
        hitSlop={8}
        onPress={() => router.navigate('/more')}
        style={({ pressed }) => [styles.barButton, pressed && { backgroundColor: colors.muted }]}
      >
        <Feather name="menu" size={22} color={colors.foreground} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={styles.brandName} numberOfLines={1}>
            RevGen <Text style={{ color: colors.primary }}>BillIQ</Text>
          </Text>
          {APP_ENV === 'development' ? <DevBadge /> : null}
        </View>
        <Text style={styles.brandSub} numberOfLines={1}>
          {subtitle ?? (restaurant ? 'Restaurant POS' : 'Billing & POS')}
        </Text>
      </View>
      {kitchenOn ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ready > 0 ? `Kitchen: ${ready} ready to serve` : 'Kitchen'}
          hitSlop={8}
          onPress={() => router.navigate('/kitchen')}
          style={({ pressed }) => [styles.barButton, pressed && { backgroundColor: colors.muted }]}
        >
          <Feather name="bell" size={21} color={colors.foreground} />
          {ready > 0 ? (
            <View style={styles.bellBadge}>
              <Text style={styles.bellBadgeText}>{ready > 9 ? '9+' : ready}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Account" hitSlop={6} onPress={() => router.navigate('/more')} style={styles.avatarRing}>
        <Avatar name={name} size={34} />
      </Pressable>
    </View>
  );
}

/** Marks a dev build ("BillIQ Dev") everywhere it shows the brand, so test data is never
 * mistaken for the shop's real till. */
export function DevBadge() {
  return (
    <View style={styles.devBadge} accessibilityLabel="Development build">
      <Text style={styles.devBadgeText}>DEV</Text>
    </View>
  );
}

/** Screen header: title, optional back button and right-side actions. */
export function Header({
  title,
  subtitle,
  back,
  right,
  icon,
}: {
  title: string;
  subtitle?: string;
  back?: boolean;
  right?: ReactNode;
  /** A glyph shown before the title on a main screen (e.g. table & chairs on Tables). */
  icon?: McIconName;
}) {
  const { gutter } = useLayout();
  return (
    <View style={[styles.header, { paddingHorizontal: gutter }]}>
      {back ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={10}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/tables'))}
          style={({ pressed }) => [styles.back, pressed && { backgroundColor: colors.muted }]}
        >
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </Pressable>
      ) : null}
      {icon && !back ? (
        <View style={styles.titleIcon}>
          <MaterialCommunityIcons name={icon} size={26} color={colors.primary} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <AppText variant={back ? 'heading' : 'title'} numberOfLines={1} style={back ? { fontSize: 19 } : null}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" numberOfLines={1} style={{ fontSize: 13, marginTop: 1 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

/** Offline banner — shown on every screen while the device has no connection, so nobody keeps
 * tapping buttons that are quietly queued. */
export function ConnectionBanner() {
  const online = useOnline();
  const offlineProfile = useAuthStore((s) => s.offlineProfile);
  if (online && !offlineProfile) return null;
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <View style={styles.bannerIcon}>
        <Feather name="wifi-off" size={13} color="#92400E" />
      </View>
      <AppText variant="label" color="#92400E" style={{ flex: 1 }}>
        {online ? 'Reconnecting to BillIQ…' : 'No internet connection — changes will sync when the connection is back.'}
      </AppText>
    </View>
  );
}

export function Screen({
  children,
  scroll,
  padded = true,
  style,
}: {
  children: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { gutter } = useLayout();
  const content = scroll ? (
    <ScrollView
      contentContainerStyle={[padded && { padding: gutter, gap: space.lg }, { flexGrow: 1 }, style]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, padded && { padding: gutter }, style]}>{children}</View>
  );
  return content;
}

/** Root frame for routes outside the tab bar (order, bill, invoice, settings pages). */
export function StackFrame({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'bottom', 'left', 'right']}>
      <ConnectionBanner />
      {children}
    </SafeAreaView>
  );
}

/** Full-screen block for a suspended/expired subscription (HTTP 402 from any request). */
export function SubscriptionBlockedOverlay() {
  const block = useAuthStore((s) => s.subscriptionBlock);
  const clear = useAuthStore((s) => s.clearSubscriptionBlock);
  const logout = useAuthStore((s) => s.logout);
  const insets = useSafeAreaInsets();
  if (!block) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.blocked, { paddingTop: insets.top + space.xl }]}>
      <View style={styles.blockedCard}>
        <View style={styles.blockedIcon}>
          <Feather name="lock" size={22} color={colors.primary} />
        </View>
        <AppText variant="heading" style={{ textAlign: 'center' }}>
          Your BillIQ subscription needs attention
        </AppText>
        <AppText style={{ textAlign: 'center', color: colors.mutedForeground }}>{block.message}</AppText>
        <AppText variant="caption" style={{ textAlign: 'center' }}>
          Renew from BillIQ on the web (app.revgenai.in → Plans), then try again here.
        </AppText>
        <Button title="Try again" onPress={clear} fullWidth />
        <Button title="Sign out" variant="ghost" onPress={() => void logout()} fullWidth />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    paddingTop: space.md,
    paddingBottom: space.sm,
    backgroundColor: colors.canvas,
  },
  back: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.edge,
    boxShadow: shadow.sm,
  },
  right: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  titleIcon: { width: 46, height: 46, borderRadius: radius.lg, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  brandBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 6, paddingBottom: 4 },
  barButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  brandName: { fontFamily: fonts.bold, fontSize: 18, letterSpacing: -0.3, color: colors.foreground },
  // Amber-700, not colors.warning: white 10px text needs ≥4.5:1 (this is ~5:1, warning is ~3.2:1).
  devBadge: { backgroundColor: '#B45309', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  devBadgeText: { fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.6, color: '#FFFFFF' },
  brandSub: { fontFamily: fonts.medium, fontSize: 12, color: colors.mutedForeground, marginTop: -1 },
  bellBadge: {
    position: 'absolute',
    top: 3,
    right: 2,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: colors.destructive,
    borderWidth: 2,
    borderColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadgeText: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 9 },
  avatarRing: { padding: 2, borderRadius: 20, borderWidth: 1.5, borderColor: colors.accent, marginLeft: 2 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderBottomColor: '#FDE68A',
  },
  bannerIcon: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#FDE68A', alignItems: 'center', justifyContent: 'center' },
  blocked: { backgroundColor: colors.overlay, alignItems: 'center', padding: space.xl, zIndex: 900 },
  blockedCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: colors.card,
    borderRadius: radius.xxl,
    padding: space.xl,
    gap: space.md,
    alignItems: 'stretch',
    boxShadow: shadow.lg,
  },
  blockedIcon: {
    alignSelf: 'center',
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0px 0px 0px 8px rgba(108, 71, 255, 0.06)',
  },
});
