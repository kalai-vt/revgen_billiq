import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Redirect } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useAuthStore } from '~/lib/session';
import { loadRememberedLogin } from '~/lib/rememberedLogin';
import { APP_ENV, getDefaultServerUrl, getServerUrl, normalizeServerUrl, setServerUrl } from '~/lib/serverConfig';
import { DevBadge } from '~/components/chrome';
import { errorMessage } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { AppText, BrandMark, Button, Field, Row, type IconName } from '~/components/ui';
import { colors, fonts, gradient, radius, space } from '~/theme';

export default function LoginScreen() {
  const status = useAuthStore((s) => s.status);
  const login = useAuthStore((s) => s.login);
  const signedOutReason = useAuthStore((s) => s.signedOutReason);
  const { isTablet, isLandscape } = useLayout();
  const insets = useSafeAreaInsets();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const [server, setServer] = useState(getServerUrl());
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  /** The password came from "Keep me signed in". It stays masked — the show-password eye only
   * appears once someone types a password themselves. */
  const [prefilled, setPrefilled] = useState(false);
  const passwordTyped = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void loadRememberedLogin().then((saved) => {
      if (cancelled || !saved) return;
      // Never overwrite something the user already started typing.
      setEmail((current) => current || saved.email);
      if (!passwordTyped.current) {
        setPassword(saved.password);
        setPrefilled(true);
      }
      setRememberMe(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === 'signedIn') return <Redirect href="/billing" />;

  async function submit() {
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    const normalized = normalizeServerUrl(server);
    if (!normalized) {
      setError('The server address must start with http:// or https://');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setServerUrl(normalized);
      await login(email, password, rememberMe);
    } catch (err) {
      setError(errorMessage(err, 'Could not sign in. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  const brandPanel = isTablet && isLandscape;

  const form = (
    <View style={styles.form}>
      <View style={{ gap: 6 }}>
        <AppText variant="title">Welcome back</AppText>
        <AppText color={colors.mutedForeground}>Sign in with your BillIQ account — the same one you use on the web.</AppText>
      </View>

      <Field
        label="Email"
        icon="mail"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
        placeholder="you@yourbusiness.com"
      />
      <Field
        ref={passwordRef}
        label="Password"
        icon="lock"
        value={password}
        onChangeText={(value) => {
          passwordTyped.current = true;
          setPassword(value);
          setPrefilled(false);
        }}
        secureTextEntry={prefilled || !showPassword}
        autoComplete="password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={submit}
        placeholder="Your password"
        right={
          prefilled ? (
            <Feather name="shield" size={16} color={colors.mutedForeground} accessibilityLabel="Saved password" />
          ) : (
            <Pressable accessibilityLabel={showPassword ? 'Hide password' : 'Show password'} hitSlop={10} onPress={() => setShowPassword((v) => !v)}>
              <Feather name={showPassword ? 'eye-off' : 'eye'} size={18} color={colors.mutedForeground} />
            </Pressable>
          )
        }
      />
      <Row style={styles.remember}>
        <View style={{ flex: 1 }}>
          <AppText variant="label" style={{ fontFamily: fonts.semibold }}>
            Keep me signed in
          </AppText>
          <AppText variant="caption">Remembers your email and password on this device (encrypted). You&apos;re signed out after 10 minutes without use.</AppText>
        </View>
        <Switch value={rememberMe} onValueChange={setRememberMe} trackColor={{ true: colors.primary, false: colors.border }} thumbColor="#FFFFFF" />
      </Row>

      {signedOutReason === 'idle' && !error ? (
        <View style={styles.notice} accessibilityRole="alert">
          <Feather name="lock" size={15} color={colors.accentForeground} />
          <AppText variant="label" color={colors.accentForeground} style={{ flex: 1 }}>
            You were signed out after 10 minutes without use. Sign in to continue.
          </AppText>
        </View>
      ) : null}

      {error ? (
        <View style={styles.error} accessibilityRole="alert">
          <Feather name="alert-circle" size={16} color={colors.destructive} />
          <AppText variant="label" color={colors.destructive} style={{ flex: 1 }}>
            {error}
          </AppText>
        </View>
      ) : null}

      <Button title="Sign in" iconRight="arrow-right" size="lg" loading={busy} onPress={submit} fullWidth />

      <Pressable onPress={() => setServerOpen((v) => !v)} style={styles.server} accessibilityRole="button">
        {APP_ENV === 'development' ? <DevBadge /> : null}
        <Feather name="server" size={13} color={colors.mutedForeground} />
        <AppText variant="caption">
          {getServerUrl().replace(/^https?:\/\//, '')} · <AppText variant="caption" color={colors.primary}>{serverOpen ? 'hide' : 'change'}</AppText>
        </AppText>
      </Pressable>
      {serverOpen ? (
        <View style={styles.serverBox}>
          <Field
            label="Server address"
            icon="globe"
            value={server}
            onChangeText={setServer}
            autoCapitalize="none"
            keyboardType="url"
            hint={`Default: ${getDefaultServerUrl()}`}
          />
          <Button title="Use default server" variant="ghost" size="sm" onPress={() => setServer(getDefaultServerUrl())} />
        </View>
      ) : null}
    </View>
  );

  if (brandPanel) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.sidebar }}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={styles.brand}>
            <View style={[styles.ring, { left: -120, bottom: -140 }]} />
            <View style={[styles.ring, { right: -80, top: -100, width: 260, height: 260, borderRadius: 130 }]} />
            <BrandMark size={64} />
            <AppText variant="title" color="#FFFFFF" style={{ marginTop: space.xl, fontSize: 32, lineHeight: 38 }}>
              RevGen BillIQ
            </AppText>
            <AppText color={colors.sidebarForeground} style={{ marginTop: space.sm, maxWidth: 400, opacity: 0.85 }}>
              Tables, kitchen tickets and billing for your restaurant — in sync with BillIQ on the web.
            </AppText>
            <View style={{ gap: space.md, marginTop: space.xl }}>
              <Feature icon="grid" text="Live table board and orders, synced with the web" />
              <Feature icon="printer" text="KOTs and receipts to Bluetooth and USB printers" />
              <Feature icon="pie-chart" text="Sales, payments and top items at a glance" />
            </View>
          </View>
          <KeyboardAvoidingView behavior="height" style={[{ flex: 1 }, styles.formPane]}>
            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
              {form}
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.sidebar }} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView behavior="height" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.card }}>
          <View style={styles.hero}>
            <View style={[styles.ring, { right: -90, top: -110 }]} />
            <View style={[styles.ring, { left: -110, bottom: -150, width: 240, height: 240, borderRadius: 120 }]} />
            <BrandMark size={56} />
            <AppText variant="title" color="#FFFFFF" style={{ marginTop: space.md }}>
              RevGen BillIQ
            </AppText>
            <AppText color={colors.sidebarForeground} style={{ opacity: 0.8, fontSize: 14 }}>
              Restaurant billing · Tables · Kitchen
            </AppText>
          </View>
          <View style={[styles.sheet, { paddingBottom: insets.bottom + space.xl }]}>{form}</View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Feature({ icon, text }: { icon: IconName; text: string }) {
  return (
    <Row style={{ gap: space.md }}>
      <View style={styles.featureIcon}>
        <Feather name={icon} size={16} color="#FFFFFF" />
      </View>
      <AppText color={colors.sidebarForeground} style={{ flex: 1 }}>
        {text}
      </AppText>
    </Row>
  );
}

const styles = StyleSheet.create({
  brand: { flex: 1, justifyContent: 'center', padding: 56, backgroundImage: gradient.night, overflow: 'hidden' },
  ring: { position: 'absolute', width: 320, height: 320, borderRadius: 160, borderWidth: 40, borderColor: 'rgba(108, 71, 255, 0.22)' },
  featureIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: 'rgba(255, 255, 255, 0.12)', alignItems: 'center', justifyContent: 'center' },
  formPane: { backgroundColor: colors.card, borderTopLeftRadius: 28, borderBottomLeftRadius: 28 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: space.xxl },
  hero: {
    alignItems: 'center',
    gap: 4,
    paddingTop: space.xxl,
    paddingBottom: 56,
    paddingHorizontal: space.xl,
    backgroundColor: colors.sidebar,
    backgroundImage: gradient.night,
    overflow: 'hidden',
  },
  sheet: {
    flex: 1,
    marginTop: -28,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: colors.card,
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
  },
  form: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: space.lg },
  remember: { gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.canvas },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.destructiveSoft,
  },
  server: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', padding: space.sm },
  serverBox: { gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.canvas },
});
