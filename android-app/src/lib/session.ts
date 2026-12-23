import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import * as authApi from '@/features/auth/api';
import type { AuthResult, PlanId, Tenant, User, UserRole } from '@/features/auth/api';
import { ApiError, isNetworkError } from '@/lib/api-client';
import { loadServerUrl } from '~/lib/serverConfig';
import { clearTokens, getRefreshToken, loadTokens, storeTokens } from '~/lib/tokenStore';
import { sessionExpired, subscriptionBlocked, type SubscriptionBlock } from '~/lib/sessionEvents';
import { forgetRememberedLogin, saveRememberedLogin } from '~/lib/rememberedLogin';
import { noteActivity, readLastSeen, shouldLock } from '~/lib/sessionLock';

/** The signed-in user, tenant and plan — the Android counterpart of the web's `authStore`, and
 * what the shared web modules read through the `@/features/auth/store/authStore` shim (e.g.
 * receipt printing takes the company name from `useAuthStore.getState().tenant`).
 *
 * The profile is also cached (never the tokens — those are in SecureStore) so a till that starts
 * while the shop's internet is down still opens to its tables instead of the login screen; every
 * request then reports "no connection" until the network returns. */
const PROFILE_CACHE_KEY = 'billiq.profile';

export type SessionStatus = 'booting' | 'signedOut' | 'signedIn';

interface Profile {
  user: User;
  tenant: Tenant | null;
  plan: PlanId | null;
  canOverridePrice: boolean;
}

interface SessionState {
  status: SessionStatus;
  user: User | null;
  tenant: Tenant | null;
  plan: PlanId | null;
  canOverridePrice: boolean;
  /** Set when the profile came from the offline cache rather than the server. */
  offlineProfile: boolean;
  subscriptionBlock: SubscriptionBlock | null;
  /** Why the last session ended on its own — shown on the sign-in screen. */
  signedOutReason: 'idle' | null;
  bootstrap: () => Promise<void>;
  login: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  logout: () => Promise<void>;
  /** Ends the session after the app was away too long (see sessionLock.ts). */
  lock: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setUser: (user: User) => void;
  clearSubscriptionBlock: () => void;
}

async function saveProfile(profile: Profile): Promise<void> {
  try {
    await AsyncStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile));
  } catch {
    // Cache only.
  }
}

async function readProfile(): Promise<Profile | null> {
  try {
    const raw = await AsyncStorage.getItem(PROFILE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

const SIGNED_OUT = {
  status: 'signedOut' as const,
  user: null,
  tenant: null,
  plan: null,
  canOverridePrice: false,
  offlineProfile: false,
};

export const useAuthStore = create<SessionState>((set, get) => {
  async function applyProfile(profile: Profile, offline = false) {
    set({ ...profile, status: 'signedIn', offlineProfile: offline });
    if (!offline) await saveProfile(profile);
  }

  /** Revokes the session on the server (best effort — offline still signs out here) and forgets
   * it on the device. The remembered email/password and server address stay. */
  async function endSession(): Promise<void> {
    const refreshToken = getRefreshToken();
    if (refreshToken) await authApi.logout(refreshToken).catch(() => undefined);
    await clearTokens();
    await AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => undefined);
  }

  async function fetchProfile(): Promise<Profile> {
    const { user, tenant, plan, can_override_price } = await authApi.me();
    return { user, tenant, plan, canOverridePrice: can_override_price };
  }

  return {
    status: 'booting',
    user: null,
    tenant: null,
    plan: null,
    canOverridePrice: false,
    offlineProfile: false,
    subscriptionBlock: null,
    signedOutReason: null,

    async bootstrap() {
      await loadServerUrl();
      const { accessToken, refreshToken } = await loadTokens();
      const lastSeen = await readLastSeen();
      noteActivity(); // opening the app is a use
      if (!accessToken && !refreshToken) {
        set(SIGNED_OUT);
        return;
      }
      // Closed for longer than the lock period: start at the sign-in screen, not the tables.
      if (shouldLock(lastSeen, Date.now())) {
        await endSession();
        set({ ...SIGNED_OUT, signedOutReason: 'idle' });
        return;
      }
      try {
        await applyProfile(await fetchProfile());
      } catch (err) {
        if (isNetworkError(err)) {
          const cached = await readProfile();
          if (cached) {
            await applyProfile(cached, true);
            return;
          }
        }
        if (err instanceof ApiError && err.status === 402) {
          // Signed in but blocked — the blocked screen explains why; keep the session.
          const cached = await readProfile();
          if (cached) await applyProfile(cached, true);
          return;
        }
        await clearTokens();
        set(SIGNED_OUT);
      }
    },

    async login(email, password, rememberMe) {
      const result: AuthResult = await authApi.login(email.trim(), password, rememberMe, "android");
      await storeTokens(result.access_token, result.refresh_token);
      if (rememberMe) await saveRememberedLogin({ email: email.trim(), password });
      else await forgetRememberedLogin();
      noteActivity(); // the idle clock restarts at sign-in
      if (result.tenant) {
        await applyProfile({
          user: result.user,
          tenant: result.tenant,
          plan: result.plan ?? 'basic',
          canOverridePrice: result.can_override_price ?? false,
        });
      } else {
        await applyProfile(await fetchProfile());
      }
      set({ subscriptionBlock: null, signedOutReason: null });
    },

    async logout() {
      await endSession();
      set({ ...SIGNED_OUT, subscriptionBlock: null, signedOutReason: null });
    },

    async lock() {
      if (get().status !== 'signedIn') return;
      await endSession();
      set({ ...SIGNED_OUT, subscriptionBlock: null, signedOutReason: 'idle' });
    },

    async refreshProfile() {
      if (get().status !== 'signedIn') return;
      const currentUser = get().user;
      try {
        const profile = await fetchProfile();
        if (get().status === 'signedIn' && get().user === currentUser) await applyProfile(profile);
      } catch {
        // Keep the current profile; requests surface their own errors.
      }
    },

    setUser(user) {
      set({ user });
      const { tenant, plan, canOverridePrice } = get();
      void saveProfile({ user, tenant, plan, canOverridePrice });
    },

    clearSubscriptionBlock() {
      set({ subscriptionBlock: null });
    },
  };
});

sessionExpired.subscribe(() => {
  if (useAuthStore.getState().status === 'signedIn') {
    void AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => undefined);
    useAuthStore.setState({ ...SIGNED_OUT });
  }
});

subscriptionBlocked.subscribe((block) => useAuthStore.setState({ subscriptionBlock: block }));

/** Role checks mirror the backend's require_role(...) on each endpoint, so the UI never offers an
 * action the server will refuse with a 403. */
export function hasRole(role: UserRole | undefined, ...allowed: UserRole[]): boolean {
  return !!role && allowed.includes(role);
}

export const isManagerOrOwner = (role: UserRole | undefined) => hasRole(role, 'owner', 'manager');
