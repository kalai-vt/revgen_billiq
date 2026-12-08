import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

/** Which BillIQ server this app talks to. It comes from the build (app.config.js): a production
 * build talks to the production API, a dev build ("BillIQ Dev") to the dev API — nobody edits a
 * URL when a build moves from dev to prod. EXPO_PUBLIC_API_BASE_URL overrides it for a one-off
 * build, and the login screen can still override it per device. The API lives under /api, the
 * same paths the web app calls. */
const extra = Constants.expoConfig?.extra as { apiBaseUrl?: string; appEnv?: string } | undefined;

const PRODUCTION_URL = 'https://app.revgenai.in';

const DEFAULT_SERVER_URL: string = process.env.EXPO_PUBLIC_API_BASE_URL || extra?.apiBaseUrl || PRODUCTION_URL;

/** 'development' for a dev build; anything else is production. */
export const APP_ENV: 'development' | 'production' = extra?.appEnv === 'development' ? 'development' : 'production';

const OVERRIDE_KEY = 'billiq.serverUrl';

/** Addresses earlier builds defaulted to that no longer serve the API (revgenai.in is now the
 * marketing site: every sign-in and save there fails). A saved override pointing at one is
 * dropped in favour of this build's own server. */
const RETIRED_SERVER_URLS = new Set(['https://revgenai.in', 'https://www.revgenai.in', 'http://revgenai.in']);

let serverUrl = normalizeServerUrl(DEFAULT_SERVER_URL) ?? PRODUCTION_URL;

export function normalizeServerUrl(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(trimmed)) return null;
  return trimmed;
}

export function getServerUrl(): string {
  return serverUrl;
}

export function getDefaultServerUrl(): string {
  return normalizeServerUrl(DEFAULT_SERVER_URL) ?? PRODUCTION_URL;
}

/** Absolute URL for an API path such as '/api/restaurant/layout'. */
export function apiUrl(path: string): string {
  return /^https?:\/\//i.test(path) ? path : `${serverUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function loadServerUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(OVERRIDE_KEY);
    const normalized = saved ? normalizeServerUrl(saved) : null;
    if (normalized && RETIRED_SERVER_URLS.has(normalized.toLowerCase())) {
      await AsyncStorage.removeItem(OVERRIDE_KEY);
    } else if (normalized) {
      serverUrl = normalized;
    }
  } catch {
    // Storage unavailable — stay on the default.
  }
  return serverUrl;
}

export async function setServerUrl(value: string | null): Promise<string> {
  const normalized = value ? normalizeServerUrl(value) : null;
  serverUrl = normalized ?? getDefaultServerUrl();
  try {
    if (normalized && normalized !== getDefaultServerUrl()) await AsyncStorage.setItem(OVERRIDE_KEY, normalized);
    else await AsyncStorage.removeItem(OVERRIDE_KEY);
  } catch {
    // Best-effort persistence.
  }
  return serverUrl;
}
