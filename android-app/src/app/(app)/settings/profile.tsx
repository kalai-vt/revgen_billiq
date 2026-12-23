import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import * as authApi from '@/features/auth/api';
import { Header, StackFrame } from '~/components/chrome';
import { toast } from '~/components/toast';
import { AppText, Avatar, Button, Card, CardHeader, Field, Row } from '~/components/ui';
import { errorMessage } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { useAuthStore } from '~/lib/session';
import { useRefreshProfileOnFocus } from '~/lib/useRefreshProfileOnFocus';
import { storeTokens } from '~/lib/tokenStore';
import { colors, space } from '~/theme';

export default function ProfileScreen() {
  useRefreshProfileOnFocus();
  const { gutter } = useLayout();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);

  const [firstName, setFirstName] = useState(user?.first_name ?? '');
  const [lastName, setLastName] = useState(user?.last_name ?? '');
  const [mobile, setMobile] = useState(user?.mobile ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');

  const saveProfile = useMutation({
    mutationFn: () => authApi.updateProfile({ first_name: firstName.trim(), last_name: lastName.trim(), mobile: mobile.trim() || null }),
    onSuccess: (updated) => {
      setUser(updated);
      toast.success('Profile updated');
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not update your profile')),
  });

  const changePassword = useMutation({
    mutationFn: () => authApi.changePassword(current, next),
    onSuccess: async (result) => {
      // Same as the web's swapTokens: the server ends every other session on a password change and
      // hands this device fresh tokens so it stays signed in.
      await storeTokens(result.access_token, result.refresh_token);
      setUser(result.user);
      setCurrent('');
      setNext('');
      setConfirm('');
      toast.success('Password changed. Other devices have been signed out.');
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not change your password')),
  });

  const mismatch = confirm.length > 0 && confirm !== next;

  return (
    <StackFrame>
      <Header title="Profile & password" back />
      <KeyboardAvoidingView behavior="height" style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, maxWidth: 640, width: '100%', alignSelf: 'center', paddingBottom: space.xxl }}
          keyboardShouldPersistTaps="handled"
        >
          <Card style={{ gap: space.md }}>
            <Row style={{ gap: space.md }}>
              <Avatar name={[user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email} imageUrl={user?.avatar_url} size={52} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="subheading" style={{ fontSize: 16 }}>
                  Profile
                </AppText>
                <AppText variant="caption" numberOfLines={1}>
                  {user?.email} · {user?.role}
                </AppText>
              </View>
            </Row>
            <Row style={{ gap: space.md }}>
              <Field containerStyle={{ flex: 1 }} label="First name" value={firstName} onChangeText={setFirstName} />
              <Field containerStyle={{ flex: 1 }} label="Last name" value={lastName} onChangeText={setLastName} />
            </Row>
            <Field label="Mobile" icon="phone" value={mobile} onChangeText={setMobile} keyboardType="phone-pad" />
            <Button title="Save profile" icon="check" loading={saveProfile.isPending} disabled={!firstName.trim()} onPress={() => saveProfile.mutate()} />
          </Card>

          <Card style={{ gap: space.md }}>
            <CardHeader icon="lock" tint={colors.warning} title="Change password" subtitle="Other devices are signed out when you change it." />
            <Field label="Current password" icon="lock" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="password" />
            <Field label="New password" icon="key" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" hint="Your organisation's password rules apply." />
            <Field label="Confirm new password" icon="key" value={confirm} onChangeText={setConfirm} secureTextEntry error={mismatch ? "Passwords don't match." : null} />
            <Button
              title="Change password"
              variant="outline"
              loading={changePassword.isPending}
              disabled={!current || !next || next !== confirm}
              onPress={() => changePassword.mutate()}
            />
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </StackFrame>
  );
}
