import { Tabs } from 'expo-router/js-tabs';
import { ActivityIndicator, StyleSheet, Text, View, type ColorValue } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFeatureFlags } from '@/features/settings/hooks/useFeatureFlags';
import { isManagerOrOwner, useAuthStore } from '~/lib/session';
import { errorMessage } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { catalogIcon, useAndroidPart, useBusinessKind, useBusinessLabels } from '~/lib/modules';
import { colors, fonts, gradient, radius, shadow } from '~/theme';
import { AppText, BrandMark, Button, ErrorState } from '~/components/ui';
import type { McIconName } from '~/components/chrome';

const RAIL_WIDTH = 100;
const RAIL_MARK = 44;

/** Tabs mirror the web sidebar's rules: a module the tenant doesn't have is hidden (feature flags,
 * failing closed exactly like the web's useFeatureFlag), and Overview is owner/manager only, as the
 * web /dashboard route is. Each tab also needs its Android switch (admin portal › Android App), and
 * Tables/Kitchen only exist for a Restaurant / Café — see ~/lib/modules.
 *
 * The tabs wait for the flags. While they load every flagged tab is hidden, and Expo Router moves a
 * focused hidden tab to the first visible one — which left a fresh sign-in on "More". Rendering the
 * tabs only once the flags are known lets sign-in land on Billing (or the first module the tenant
 * has). */
export default function TabsLayout() {
  const role = useAuthStore((s) => s.user?.role);
  const logout = useAuthStore((s) => s.logout);
  const { isTablet } = useLayout();
  const insets = useSafeAreaInsets();
  const flags = useFeatureFlags();
  const billing = useAndroidPart('billing');
  const tables = useAndroidPart('tables');
  const kitchen = useAndroidPart('kitchen');
  const analytics = useAndroidPart('overview');
  const products = useAndroidPart('products');
  const kind = useBusinessKind();
  const labels = useBusinessLabels();

  if (!flags.data) {
    if (flags.isError && !flags.isFetching) {
      return (
        <SafeAreaView style={styles.gate}>
          <ErrorState
            title="Couldn't open your till"
            message={`${errorMessage(flags.error)} Check the internet connection, then try again.`}
            onRetry={() => void flags.refetch()}
          />
          <Button title="Sign out" variant="ghost" onPress={() => void logout()} style={{ alignSelf: 'center', marginBottom: 24 }} />
        </SafeAreaView>
      );
    }
    return (
      <SafeAreaView style={[styles.gate, { alignItems: 'center', justifyContent: 'center', gap: 18 }]}>
        <BrandMark size={64} />
        <AppText variant="subheading">Getting your till ready…</AppText>
        <ActivityIndicator color={colors.primary} />
      </SafeAreaView>
    );
  }

  const rail = isTablet;

  // Render functions the tab bar calls (not components).
  const tabIcon = (name: McIconName) =>
    function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
      return (
        <View style={[styles.iconPill, !rail && focused && styles.iconPillActive]}>
          <MaterialCommunityIcons name={name} color={color as string} size={rail ? 25 : 23} />
        </View>
      );
    };
  const tabLabel = ({ focused, color, children }: { focused: boolean; color: ColorValue; children: string }) => (
    <Text
      numberOfLines={1}
      style={{ fontFamily: focused ? fonts.semibold : fonts.medium, fontSize: rail ? 12 : 11, color: color as string, marginTop: rail ? 4 : 2 }}
    >
      {children}
    </Text>
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarPosition: rail ? 'left' : 'bottom',
        tabBarLabelPosition: 'below-icon',
        tabBarLabel: tabLabel,
        tabBarActiveTintColor: rail ? '#FFFFFF' : colors.primary,
        tabBarInactiveTintColor: rail ? 'rgba(237, 234, 251, 0.72)' : '#8A879C',
        tabBarActiveBackgroundColor: rail ? colors.primary : undefined,
        tabBarStyle: rail
          ? {
              backgroundColor: colors.sidebar,
              borderRightWidth: 0,
              width: RAIL_WIDTH,
              paddingTop: insets.top + 20 + RAIL_MARK + 24,
            }
          : {
              backgroundColor: colors.card,
              borderTopWidth: 0,
              height: 68 + insets.bottom,
              paddingTop: 8,
              paddingBottom: insets.bottom + 8,
              boxShadow: shadow.bar,
            },
        tabBarBackground: rail
          ? () => (
              <View style={[StyleSheet.absoluteFill, styles.railBackground, { paddingTop: insets.top + 20 }]}>
                <BrandMark size={RAIL_MARK} />
              </View>
            )
          : undefined,
        tabBarItemStyle: rail ? styles.railItem : undefined,
        sceneStyle: { backgroundColor: colors.canvas },
      }}
    >
      <Tabs.Screen name="billing" options={{ title: 'Billing', tabBarIcon: tabIcon('receipt-text-outline'), href: billing ? undefined : null }} />
      <Tabs.Screen name="tables" options={{ title: 'Tables', tabBarIcon: tabIcon('table-chair'), href: tables ? undefined : null }} />
      <Tabs.Screen name="kitchen" options={{ title: 'Kitchen', tabBarIcon: tabIcon('chef-hat'), href: kitchen ? undefined : null }} />
      <Tabs.Screen
        name="dashboard"
        options={{ title: 'Overview', tabBarIcon: tabIcon('chart-bar'), href: analytics && isManagerOrOwner(role) ? undefined : null }}
      />
      <Tabs.Screen name="menu" options={{ title: labels.catalog, tabBarIcon: tabIcon(catalogIcon(kind)), href: products ? undefined : null }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: tabIcon('dots-grid') }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  gate: { flex: 1, backgroundColor: colors.canvas },
  iconPill: { width: 56, height: 30, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  iconPillActive: { backgroundColor: colors.accent },
  railBackground: { backgroundColor: colors.sidebar, backgroundImage: gradient.night, alignItems: 'center' },
  railItem: { borderRadius: radius.xl, marginHorizontal: 12, marginVertical: 4, paddingVertical: 10, minHeight: 72 },
});
