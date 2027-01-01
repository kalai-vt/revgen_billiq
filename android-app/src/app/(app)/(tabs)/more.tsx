import { useQuery } from '@tanstack/react-query';
import { getManagement } from '@/features/waiter/api';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Feather } from '@expo/vector-icons';
import { ConnectionBanner, Header } from '~/components/chrome';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { useOpenAssistant } from '~/features/ai-assist/AiAssistLauncher';
import { KotNotesConfiguration } from '~/components/KotNotesConfiguration';
import { KitchenWorkflowSettings } from '~/components/KitchenWorkflowSettings';
import { ParcelChargeSettings } from '~/components/ParcelChargeSettings';
import { AppText, Avatar, BrandMark, Card, Divider, ListItem, Row, SectionHeader, type IconName } from '~/components/ui';
import { describeTarget, useDevicePrinters } from '~/lib/printing/devicePrinters';
import { getServerUrl } from '~/lib/serverConfig';
import { useAuthStore } from '~/lib/session';
import { useRefreshProfileOnFocus } from '~/lib/useRefreshProfileOnFocus';
import { useLayout } from '~/lib/layout';
import { useAndroidPart } from '~/lib/modules';
import { colors, fonts, gradient, radius, space } from '~/theme';

export default function MoreScreen() {
  useRefreshProfileOnFocus();
  const { gutter } = useLayout();
  const user = useAuthStore((s) => s.user);
  const tenant = useAuthStore((s) => s.tenant);
  const plan = useAuthStore((s) => s.plan);
  const logout = useAuthStore((s) => s.logout);
  const billing = useDevicePrinters((s) => s.billing);
  const kot = useDevicePrinters((s) => s.kot);
  const invoicesEnabled = useAndroidPart('invoices');
  const kitchenEnabled = useAndroidPart('kitchen');
  const kotEnabled = useFeatureFlag('kot');
  const openAssistant = useOpenAssistant();
  const showKotNotes = kotEnabled && user?.role === 'owner';
  // Restaurant part: needs the Parcel Charges module, its Android switch and a food business.
  const parcelEnabled = useAndroidPart('parcelCharges');
  const waiterAccess = useQuery({
    queryKey: ['waiter-management', user?.id],
    queryFn: getManagement,
    enabled: user?.role === 'owner' || user?.role === 'manager',
  });
  const showWaiterTeam = waiterAccess.data && (user?.role === 'owner'
    ? waiterAccess.data.platforms.android || waiterAccess.data.platforms.web
    : waiterAccess.data.platforms.android);
  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ');

  function confirmLogout() {
    Alert.alert('Sign out?', 'Open orders stay on the server and are still visible on other devices.', [
      { text: 'Stay signed in', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void logout() },
    ]);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'left', 'right']}>
      <ConnectionBanner />
      <Header title="More" />
      <ScrollView contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, maxWidth: 760, width: '100%', alignSelf: 'center', paddingBottom: space.xxl }}>
        <View style={styles.profile}>
          <View style={styles.ring} />
          <Row style={{ gap: space.md }}>
            <View style={styles.avatarRing}>
              <Avatar name={fullName || user?.email} imageUrl={user?.avatar_url} size={56} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name} numberOfLines={1}>
                {fullName || 'Signed in'}
              </Text>
              <Text style={styles.email} numberOfLines={1}>
                {user?.email}
              </Text>
            </View>
          </Row>
          <Row style={{ gap: space.sm, flexWrap: 'wrap' }}>
            {tenant?.company_name ? <Pill icon="briefcase" label={tenant.company_name} /> : null}
            {user?.role ? <Pill icon="shield" label={user.role} /> : null}
            {plan ? <Pill icon="star" label={`${plan} plan`} /> : null}
          </Row>
        </View>

        <View style={{ gap: space.sm }}>
          <SectionHeader title="Store" />
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            {openAssistant && <>
              <ListItem icon="message-circle" label="BillIQ AI Assist" onPress={openAssistant} />
              <Divider style={{ marginLeft: 66 }} />
            </>}
            {showWaiterTeam && <>
              <ListItem icon="users" label="Team Performance" detail="Waiter reports and account access" onPress={() => router.push('/waiter-team')} />
              <Divider style={{ marginLeft: 66 }} />
            </>}
            {invoicesEnabled ? (
              <>
                <ListItem icon="file-text" label="Invoices" detail="Search, view and reprint receipts" onPress={() => router.push('/invoices')} />
                <Divider style={{ marginLeft: 66 }} />
              </>
            ) : null}
            <ListItem
              icon="printer"
              tint={colors.info}
              label="Printers"
              detail={kitchenEnabled ? `Receipt: ${describeTarget(billing)} · Kitchen: ${describeTarget(kot)}` : `Receipt: ${describeTarget(billing)}`}
              onPress={() => router.push('/settings/printers')}
            />
          </Card>
        </View>

        {parcelEnabled || kitchenEnabled || showKotNotes ? (
          <View style={{ gap: space.sm }}>
            <SectionHeader title="Other settings" />
            {parcelEnabled && <ParcelChargeSettings />}
            {kitchenEnabled && <KitchenWorkflowSettings />}
            {showKotNotes && <KotNotesConfiguration />}
          </View>
        ) : null}

        <View style={{ gap: space.sm }}>
          <SectionHeader title="Account" />
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            <ListItem icon="user" tint={colors.success} label="Profile & password" detail="Your personal details and sign-in password" onPress={() => router.push('/settings/profile')} />
            <Divider style={{ marginLeft: 66 }} />
            <ListItem icon="log-out" label="Sign out" onPress={confirmLogout} danger />
          </Card>
        </View>

        <View style={styles.about}>
          <BrandMark size={36} />
          <AppText variant="label" style={{ fontFamily: fonts.semibold }}>
            RevGen BillIQ for Android
          </AppText>
          <AppText variant="caption" style={{ textAlign: 'center' }}>
            v{Constants.expoConfig?.version ?? '1.0.0'} · {getServerUrl().replace(/^https?:\/\//, '')}
          </AppText>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Pill({ icon, label }: { icon: IconName; label: string }) {
  return (
    <Row style={styles.pill}>
      <Feather name={icon} size={11} color="#C9BCFF" />
      <Text style={styles.pillText} numberOfLines={1}>
        {label}
      </Text>
    </Row>
  );
}

const styles = StyleSheet.create({
  profile: {
    borderRadius: radius.xxl,
    padding: space.xl,
    gap: space.lg,
    backgroundColor: colors.sidebar,
    backgroundImage: gradient.night,
    boxShadow: '0px 14px 32px rgba(36, 27, 94, 0.28)',
    overflow: 'hidden',
  },
  ring: {
    position: 'absolute',
    right: -60,
    top: -70,
    width: 220,
    height: 220,
    borderRadius: 110,
    borderWidth: 32,
    borderColor: 'rgba(108, 71, 255, 0.25)',
  },
  avatarRing: { padding: 3, borderRadius: 34, backgroundColor: 'rgba(255, 255, 255, 0.15)' },
  name: { fontFamily: fonts.bold, fontSize: 20, letterSpacing: -0.3, color: '#FFFFFF' },
  email: { fontFamily: fonts.regular, fontSize: 13, color: 'rgba(237, 234, 251, 0.75)' },
  pill: {
    gap: 6,
    maxWidth: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pillText: { fontFamily: fonts.medium, fontSize: 12, color: '#FFFFFF', textTransform: 'capitalize' },
  about: { alignItems: 'center', gap: 6, paddingTop: space.md },
});
