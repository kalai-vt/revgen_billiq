import AsyncStorage from '@react-native-async-storage/async-storage';

/** Sign-out after the app has gone this long without being used — closed, in the background, or
 * open with nobody touching it. A till left on the counter shouldn't stay signed in to the shop's
 * sales and settings for anyone who picks it up. */
export const LOCK_AFTER_MS = 10 * 60_000;

const LAST_SEEN_KEY = 'billiq.lastSeenAt';
/** The last-use time is written to storage at most this often while someone is tapping away; it
 * only has to survive Android killing the app, so a few seconds' slack is fine. */
const PERSIST_EVERY_MS = 15_000;

/** Pure rule, so it can be tested: lock when we last saw the app in use more than the limit ago.
 * No record (first run, or a fresh install) never locks; a clock moved backwards doesn't either. */
export function shouldLock(lastSeenAt: number | null, now: number, limitMs = LOCK_AFTER_MS): boolean {
  return lastSeenAt != null && now - lastSeenAt > limitMs;
}

/** Records "the app was in use at `now`" in storage, so the rule still applies after Android kills
 * the app in the background (checked at the next start, in session.bootstrap). */
export async function markSeen(now = Date.now()): Promise<void> {
  await AsyncStorage.setItem(LAST_SEEN_KEY, String(now)).catch(() => undefined);
}

export async function readLastSeen(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(LAST_SEEN_KEY).catch(() => null);
  const value = raw == null ? NaN : Number(raw);
  return Number.isFinite(value) ? value : null;
}

export async function clearLastSeen(): Promise<void> {
  await AsyncStorage.removeItem(LAST_SEEN_KEY).catch(() => undefined);
}

// ---- use while the app is open ----

let lastActivityAt = Date.now();
let lastPersistedAt = 0;
const holds = new Set<symbol>();

/** Someone used the app (any touch — see the root layout). Cheap enough to call on every tap. */
export function noteActivity(now = Date.now()): void {
  lastActivityAt = Math.max(lastActivityAt, now);
  if (now - lastPersistedAt >= PERSIST_EVERY_MS) {
    lastPersistedAt = now;
    void markSeen(now);
  }
}

/** When the app was last used in this run (a touch, sign-in, or a screen holding the session). */
export function lastActivity(): number {
  return lastActivityAt;
}

/** Writes the latest use to storage now — on the way to the background, where Android may kill
 * the app before the next throttled write. */
export async function flushActivity(): Promise<void> {
  lastPersistedAt = lastActivityAt;
  await markSeen(lastActivityAt);
}

/** A screen that's watched rather than touched (the kitchen display) keeps the session in use
 * while it's on screen. Returns the release function. */
export function holdSession(): () => void {
  const token = Symbol('session-hold');
  holds.add(token);
  noteActivity();
  return () => {
    holds.delete(token);
    noteActivity(); // the idle clock starts when the screen is left, not when it was opened
  };
}

export function isSessionHeld(): boolean {
  return holds.size > 0;
}

/** Test hook: start a test from a known clock. */
export function resetActivityForTests(now = Date.now()): void {
  lastActivityAt = now;
  lastPersistedAt = 0;
  holds.clear();
}
