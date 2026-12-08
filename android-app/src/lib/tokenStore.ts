import * as SecureStore from 'expo-secure-store';

/** Access/refresh tokens in Android's Keystore-backed encrypted storage (never AsyncStorage),
 * cached in memory so every API call doesn't pay for a Keystore read. */
const ACCESS_KEY = 'billiq.accessToken';
const REFRESH_KEY = 'billiq.refreshToken';

let accessToken: string | null = null;
let refreshToken: string | null = null;
let loaded = false;

export async function loadTokens(): Promise<{ accessToken: string | null; refreshToken: string | null }> {
  if (!loaded) {
    [accessToken, refreshToken] = await Promise.all([
      SecureStore.getItemAsync(ACCESS_KEY).catch(() => null),
      SecureStore.getItemAsync(REFRESH_KEY).catch(() => null),
    ]);
    loaded = true;
  }
  return { accessToken, refreshToken };
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  return refreshToken;
}

export async function storeTokens(access: string, refresh: string): Promise<void> {
  accessToken = access;
  refreshToken = refresh;
  loaded = true;
  await Promise.all([SecureStore.setItemAsync(ACCESS_KEY, access), SecureStore.setItemAsync(REFRESH_KEY, refresh)]);
}

export async function clearTokens(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  loaded = true;
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(REFRESH_KEY).catch(() => undefined),
  ]);
}
