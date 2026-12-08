import * as SecureStore from 'expo-secure-store';

/** "Keep me signed in": the email and password are kept in Android's Keystore-encrypted storage
 * (never AsyncStorage, never logged) so that after the 10-minute lock the sign-in form is already
 * filled in. Switching "Keep me signed in" off and signing in forgets them. */
const KEY = 'billiq.rememberedLogin';

export interface RememberedLogin {
  email: string;
  password: string;
}

export async function loadRememberedLogin(): Promise<RememberedLogin | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<RememberedLogin>;
    return typeof value.email === 'string' && typeof value.password === 'string' && value.email && value.password
      ? { email: value.email, password: value.password }
      : null;
  } catch {
    return null;
  }
}

export async function saveRememberedLogin(login: RememberedLogin): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(login)).catch(() => undefined);
}

export async function forgetRememberedLogin(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
}
