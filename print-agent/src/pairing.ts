/** Device pairing (spec §4): exchanges a short-lived pairing code (generated in BillIQ, shown to
 * the user, submitted on this agent's local page — see adminHttp.ts) for a permanent `device_id` +
 * device secret, calling the backend endpoints in `backend/app/modules/printing/router.py`.
 * The secret is written to disk only via `secureStorage.protect()` — see config.ts's comment on
 * why it never lives in `config.json` itself.
 *
 * Also owns the session-token verification key: fetching it, keeping it fresh (a key rotated on
 * the backend must reach every installed agent without anyone editing files by hand), and
 * learning the server's clock from the same response (see AgentConfig.serverClockOffsetMs). */

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { AgentConfig } from './config.js';
import { AGENT_VERSION, detectPlatform, saveConfig, secretPath } from './config.js';
import { protect, unprotect } from './secureStorage.js';
import { logger } from './log.js';

export interface PairResult {
  deviceId: string;
}

export class PairingError extends Error {}

const BACKEND_TIMEOUT_MS = 15_000;

async function fetchBackend(config: AgentConfig, path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${config.backendUrl}${path}`, { ...init, signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS) });
  } catch (err) {
    logger.warn(`[print-agent] Request to ${config.backendUrl}${path} failed:`, err instanceof Error ? err.message : err);
    throw new PairingError(
      `Could not reach RevGenAI (${config.backendUrl}). Check this computer's internet connection and try again.`,
    );
  }
}

/** FastAPI's HTTPException serializes as {"detail": "..."} — not make_response()'s
 * {"message": ...} success shape. */
async function errorDetail(res: Response): Promise<string | null> {
  const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  return typeof body?.detail === 'string' ? body.detail : null;
}

/** Updates config.serverClockOffsetMs from a backend response's `Date` header. */
function recordServerClock(config: AgentConfig, res: Response): void {
  const header = res.headers.get('date');
  if (!header) return;
  const serverMs = Date.parse(header);
  if (Number.isNaN(serverMs)) return;
  const offset = serverMs - Date.now();
  if (Math.abs(offset) > 60_000) {
    logger.warn(`[print-agent] This computer's clock differs from RevGenAI's by ${Math.round(offset / 1000)}s — compensating.`);
  }
  config.serverClockOffsetMs = offset;
}

/** Exchanges a pairing code for a device identity. Called from the agent's own local page
 * (adminHttp.ts) — never from the browser-facing WS socket (see server.ts's comment on why). */
export async function pairDevice(config: AgentConfig, pairingCode: string): Promise<PairResult> {
  const code = pairingCode.trim();
  if (!/^\d{6}$/.test(code)) {
    throw new PairingError('Enter the 6-digit pairing code shown in BillIQ.');
  }
  const res = await fetchBackend(config, '/api/printing/agent/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairing_code: code,
      platform: detectPlatform(),
      agent_version: AGENT_VERSION,
      device_fingerprint: config.deviceFingerprint,
    }),
  });
  if (!res.ok) {
    if (res.status === 429) {
      throw new PairingError('Too many pairing attempts from this network. Wait a few minutes and try again.');
    }
    throw new PairingError((await errorDetail(res)) ?? `Pairing failed (HTTP ${res.status}).`);
  }
  const body = (await res.json().catch(() => null)) as { data?: { device_id?: unknown; device_secret?: unknown; tenant_id?: unknown } } | null;
  const data = body?.data;
  if (typeof data?.device_id !== 'string' || typeof data.device_secret !== 'string' || typeof data.tenant_id !== 'string') {
    throw new PairingError('RevGenAI returned an unexpected pairing response. Please try again.');
  }
  recordServerClock(config, res);
  await writeFile(secretPath(), await protect(data.device_secret), 'utf8');
  // Mutated in place, not copied — `config` is the single shared instance server.ts/adminHttp.ts
  // both hold for the lifetime of the process. Persisting only a *copy* (as an early version did)
  // left the live object stale until restart, so the first auth right after pairing failed.
  config.deviceId = data.device_id;
  config.tenantId = data.tenant_id;
  config.pairedBackendUrl = config.backendUrl;
  await saveConfig(config);
  // Fetch the verification key now, so the browser's first auth (seconds away) can be verified.
  // Not fatal if it fails: pairing itself succeeded on the backend, and server.ts fetches the key
  // on demand when it's missing — failing here would only make the user pair a second device.
  try {
    await refreshTokenPublicKey(config);
  } catch (err) {
    logger.warn('[print-agent] Paired, but could not fetch the token verification key yet:', err instanceof Error ? err.message : err);
  }
  return { deviceId: data.device_id };
}

/** Always fetches the backend's current session-token public key (and server clock), updating
 * and persisting the config if anything changed. Throws PairingError if the backend is
 * unreachable or has no key configured — callers that can live with a cached key catch that. */
export async function refreshTokenPublicKey(config: AgentConfig): Promise<string> {
  const res = await fetchBackend(config, '/api/printing/agent/token-public-key');
  if (!res.ok) throw new PairingError(`Could not fetch the token verification key (HTTP ${res.status}).`);
  const body = (await res.json().catch(() => null)) as { data?: { public_key?: unknown } } | null;
  const key = body?.data?.public_key;
  if (typeof key !== 'string' || !key.includes('PUBLIC KEY')) {
    throw new PairingError(
      'Printing through the Print Agent is not enabled on the RevGenAI server yet (no signing key configured). Please contact RevGenAI support.',
    );
  }
  const previousOffset = config.serverClockOffsetMs;
  recordServerClock(config, res);
  const offsetChanged = previousOffset === undefined || Math.abs((config.serverClockOffsetMs ?? 0) - previousOffset) > 5_000;
  if (key !== config.tenantTokenPublicKeyPem || offsetChanged) {
    if (config.tenantTokenPublicKeyPem && key !== config.tenantTokenPublicKeyPem) {
      logger.info('[print-agent] Token verification key changed on the server — updated the cached copy.');
    }
    config.tenantTokenPublicKeyPem = key;
    await saveConfig(config);
  }
  return key;
}

/** Returns the cached key, fetching it only if there isn't one yet. */
export async function ensureTokenPublicKey(config: AgentConfig): Promise<string> {
  if (config.tenantTokenPublicKeyPem) return config.tenantTokenPublicKeyPem;
  return refreshTokenPublicKey(config);
}

/** A rate-limited "refresh the key and server clock now" for server.ts's auth path: called when a
 * token fails in a way a fresh key/clock could explain (bad signature after a key rotation,
 * "expired" on a drifting clock, or no key cached yet). Concurrent callers share one request, and
 * at most one request is made per `minIntervalMs` — a flood of bad tokens can't turn the agent
 * into a request amplifier against the backend. Resolves true if a refresh actually happened. */
export function createTokenKeyRefresher(
  config: AgentConfig,
  fetchKey: (config: AgentConfig) => Promise<string> = refreshTokenPublicKey,
  minIntervalMs = 60_000,
): () => Promise<boolean> {
  let lastAttempt = -Infinity;
  let inFlight: Promise<boolean> | null = null;
  return () => {
    if (inFlight) return inFlight;
    if (Date.now() - lastAttempt < minIntervalMs) return Promise.resolve(false);
    lastAttempt = Date.now();
    inFlight = fetchKey(config)
      .then(() => true)
      .catch((err) => {
        logger.warn('[print-agent] Token key refresh failed:', err instanceof Error ? err.message : err);
        return false;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}

/** Reads the DPAPI-protected device secret. Not used on the print path today — kept (and written
 * at pairing) so future agent→backend calls (e.g. a device heartbeat) can authenticate as this
 * device without forcing every installed till to pair again. */
export async function loadDeviceSecret(): Promise<string | null> {
  if (!existsSync(secretPath())) return null;
  const blob = await readFile(secretPath(), 'utf8');
  return unprotect(blob);
}
