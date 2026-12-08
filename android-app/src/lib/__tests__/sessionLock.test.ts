import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  LOCK_AFTER_MS,
  flushActivity,
  holdSession,
  isSessionHeld,
  lastActivity,
  markSeen,
  noteActivity,
  readLastSeen,
  resetActivityForTests,
  shouldLock,
} from '../sessionLock';
import { loadRememberedLogin } from '../rememberedLogin';
import { useAuthStore } from '../session';
import { getRefreshToken, storeTokens } from '../tokenStore';

jest.mock('@/features/auth/api', () => ({
  login: jest.fn(async () => ({
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    user: { id: 'u1', email: 'owner@shop.test', role: 'owner' },
    tenant: { id: 't1', company_name: 'Shop' },
    plan: 'basic',
    can_override_price: false,
  })),
  me: jest.fn(async () => ({
    user: { id: 'u1', email: 'owner@shop.test', role: 'owner' },
    tenant: { id: 't1', company_name: 'Shop' },
    plan: 'basic',
    can_override_price: false,
  })),
  logout: jest.fn(async () => undefined),
}));

const authApi = jest.requireMock('@/features/auth/api') as { login: jest.Mock; me: jest.Mock; logout: jest.Mock };
const MINUTE = 60_000;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  await SecureStore.deleteItemAsync('billiq.rememberedLogin');
  useAuthStore.setState({ status: 'booting', signedOutReason: null, user: null, tenant: null });
});

describe('lock rule', () => {
  it('locks only after more than 10 minutes away', () => {
    const now = 1_000_000_000;
    expect(LOCK_AFTER_MS).toBe(10 * MINUTE);
    expect(shouldLock(null, now)).toBe(false); // first run
    expect(shouldLock(now - 9 * MINUTE, now)).toBe(false);
    expect(shouldLock(now - 10 * MINUTE, now)).toBe(false);
    expect(shouldLock(now - 11 * MINUTE, now)).toBe(true);
    expect(shouldLock(now + 5 * MINUTE, now)).toBe(false); // clock moved back
  });

  it('remembers when the app was last in use', async () => {
    await markSeen(123_456);
    expect(await readLastSeen()).toBe(123_456);
  });
});

describe('idle while the app is open', () => {
  const t0 = 2_000_000_000;

  it('every touch counts as use; storage is written at most every 15 s, and on leaving the app', async () => {
    resetActivityForTests(t0 - MINUTE);
    noteActivity(t0);
    await Promise.resolve();
    expect(lastActivity()).toBe(t0);
    expect(await readLastSeen()).toBe(t0);

    noteActivity(t0 + 5_000); // tapping away: memory moves on, storage waits
    expect(lastActivity()).toBe(t0 + 5_000);
    expect(await readLastSeen()).toBe(t0);

    await flushActivity(); // going to the background
    expect(await readLastSeen()).toBe(t0 + 5_000);
  });

  it('locks after 10 minutes open with nobody touching it', () => {
    resetActivityForTests(t0);
    expect(shouldLock(lastActivity(), t0 + 9 * MINUTE)).toBe(false);
    expect(shouldLock(lastActivity(), t0 + 11 * MINUTE)).toBe(true);
  });

  it('a held screen (the kitchen display) keeps the session in use until it is left', () => {
    resetActivityForTests(t0);
    const release = holdSession();
    expect(isSessionHeld()).toBe(true);
    release();
    expect(isSessionHeld()).toBe(false);
    // Leaving the screen restarts the idle clock, so the display isn't locked the moment it's left.
    expect(shouldLock(lastActivity(), Date.now() + 9 * MINUTE)).toBe(false);
  });
});

describe('Keep me signed in', () => {
  it('saves email and password (encrypted store) when on, and forgets them when off', async () => {
    await useAuthStore.getState().login('  owner@shop.test ', 'S3cret!', true);
    expect(await loadRememberedLogin()).toEqual({ email: 'owner@shop.test', password: 'S3cret!' });
    expect(await AsyncStorage.getItem('billiq.rememberedLogin')).toBeNull(); // never in plain storage

    await useAuthStore.getState().login('owner@shop.test', 'S3cret!', false);
    expect(await loadRememberedLogin()).toBeNull();
  });
});

describe('10-minute lock', () => {
  it('starts at sign-in (and revokes the session) when the app was closed for more than 10 minutes', async () => {
    await storeTokens('access-old', 'refresh-old');
    await markSeen(Date.now() - 11 * MINUTE);
    await useAuthStore.getState().bootstrap();
    const state = useAuthStore.getState();
    expect(state.status).toBe('signedOut');
    expect(state.signedOutReason).toBe('idle');
    expect(authApi.logout).toHaveBeenCalledWith('refresh-old');
    expect(getRefreshToken()).toBeNull();
    expect(authApi.me).not.toHaveBeenCalled();
  });

  it('carries on signed in after a short break', async () => {
    await storeTokens('access-old', 'refresh-old');
    await markSeen(Date.now() - 4 * MINUTE);
    await useAuthStore.getState().bootstrap();
    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(authApi.logout).not.toHaveBeenCalled();
  });

  it('keeps the remembered login through a lock, so the form can be pre-filled', async () => {
    await useAuthStore.getState().login('owner@shop.test', 'S3cret!', true);
    await useAuthStore.getState().lock();
    expect(useAuthStore.getState()).toMatchObject({ status: 'signedOut', signedOutReason: 'idle' });
    expect(await loadRememberedLogin()).toEqual({ email: 'owner@shop.test', password: 'S3cret!' });
  });

  it('a normal sign-out shows no lock message', async () => {
    await useAuthStore.getState().login('owner@shop.test', 'S3cret!', true);
    await useAuthStore.getState().logout();
    expect(useAuthStore.getState()).toMatchObject({ status: 'signedOut', signedOutReason: null });
  });
});
