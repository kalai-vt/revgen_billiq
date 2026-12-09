/** Agent configuration: which backend this agent pairs with, which web origins may talk to it,
 * the local WS port, and persisted pairing state.
 *
 * Only two kinds of values are ever written to `config.json`:
 *   1. pairing/identity state (device id, tenant id, cached verification key, ...), and
 *   2. *explicit* overrides a person deliberately put in the file.
 * Built-in defaults (production backend URL, allowed origins) are never persisted. v0.1.0 wrote
 * its defaults into the file verbatim — including a local-dev backend URL — which meant shipping a
 * corrected default could never reach an already-installed agent, because the stale copy in the
 * file always won. `loadConfig` recognizes and discards those legacy copies.
 *
 * Resolution order (first match wins):
 *   backend URL:      REVGENAI_PRINT_AGENT_BACKEND_URL env  >  config.json `backendUrl`  >  mode default
 *   allowed origins:  built-in production list  ∪  (dev mode: localhost origins)
 *                     ∪  config.json `extraAllowedOrigins`  ∪  REVGENAI_PRINT_AGENT_EXTRA_ORIGINS env
 * Dev mode is `--dev` on the command line (what `npm run dev` passes) or REVGENAI_PRINT_AGENT_DEV=1;
 * the installed release never sets either, so a customer machine always gets production values.
 *
 * The device secret itself is never written here — see `pairing.ts`, which stores it separately
 * via `secureStorage.ts`. */

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, hostname, platform } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Platform } from './types.js';

export const AGENT_VERSION = '0.3.0';

export const DEFAULT_PORT = 47811;

/** Production RevGenAI: the billing app is served at https://app.revgenai.in/billiq and calls its
 * API same-origin under /api (see the repo-root vercel.json and billing-app/src/lib/api-client.ts),
 * so the browser's Origin header is `https://app.revgenai.in` and the API base is the same host.
 * (https://revgenai.in is the marketing site — it answers /api with an HTML page.) */
export const PRODUCTION_BACKEND_URL = 'https://app.revgenai.in';
export const PRODUCTION_ALLOWED_ORIGINS = [
  'https://app.revgenai.in',
  'https://revgenai.in',
  'https://www.revgenai.in',
  'https://billiq.revgenai.in',
  'https://salesiq.revgenai.in',
];

/** Local development: Vite dev server on :5173 proxying to uvicorn on :8010 (see
 * billing-app/vite.config.ts). Only ever active in dev mode. */
export const DEV_BACKEND_URL = 'http://127.0.0.1:8010';
export const DEV_ALLOWED_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** What v0.1.0 persisted into config.json as its defaults — recognized on load and dropped, so an
 * upgraded install picks up the current defaults instead of being pinned to these forever. */
const LEGACY_DEFAULT_BACKEND_URL = 'http://127.0.0.1:8010';
const LEGACY_DEFAULT_ALLOWED_ORIGINS = [
  'https://billiq.revgenai.in',
  'https://salesiq.revgenai.in',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

export function detectPlatform(): Platform {
  const p = platform();
  if (p === 'win32') return 'windows';
  if (p === 'darwin') return 'macos';
  return 'windows'; // Android build is a separate app entirely (spec §18) — this Node process never runs there.
}

/** Values a person explicitly set in config.json — the only non-pairing settings ever written back. */
export interface ConfigOverrides {
  port?: number;
  backendUrl?: string;
  extraAllowedOrigins?: string[];
}

export interface AgentConfig {
  port: number;
  /** Resolved backend base URL (no trailing slash) — see the resolution order above. */
  backendUrl: string;
  /** Resolved origin allowlist for the browser-facing WS API. */
  allowedOrigins: string[];
  deviceFingerprint: string;
  /** Non-secret pairing metadata — the actual device secret lives in the OS-encrypted sibling
   * file (`device.secret`, see pairing.ts), never here. */
  deviceId: string | null;
  /** The tenant this agent was paired to. Session-token auth checks the token's tenant against
   * this as well as its device id (see server.ts). */
  tenantId: string | null;
  tenantTokenPublicKeyPem: string | null;
  /** The backend the current pairing was made against. Pairing state only means anything to the
   * backend that issued it — if the resolved backend changes, the pairing is discarded on load. */
  pairedBackendUrl?: string | null;
  /** (server clock − this machine's clock), learned from the backend's HTTP `Date` header. Session
   * tokens live for 60 seconds, so a till whose clock is even a couple of minutes off would
   * otherwise reject every token as expired (or not-yet-valid). */
  serverClockOffsetMs?: number;
  /** Explicit overrides from config.json, written back verbatim by `saveConfig`. */
  overrides?: ConfigOverrides;
}

export function configDir(): string {
  // Override exists purely so tests can point pairing/config persistence at a throwaway temp
  // directory instead of colliding with a real ~/.revgenai-print-agent (which a genuinely running
  // agent process on this same machine may hold open concurrently) — never set in normal operation.
  return process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR ?? join(homedir(), '.revgenai-print-agent');
}

function configPath(): string {
  return join(configDir(), 'config.json');
}

export function isDevMode(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): boolean {
  return argv.includes('--dev') || env.REVGENAI_PRINT_AGENT_DEV === '1';
}

/** `https://Example.com/` → `https://example.com`; anything that isn't an http(s) origin → null. */
export function normalizeOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Strips trailing slashes; rejects anything that isn't an absolute http(s) URL. */
export function normalizeBackendUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

export interface LoadConfigOptions {
  dev?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Receives human-readable notes about anything loadConfig had to correct (legacy values
   * dropped, a stale pairing discarded, a corrupt file replaced) — index.ts logs these. */
  onNotice?: (message: string) => void;
}

export async function loadConfig(options: LoadConfigOptions = {}): Promise<AgentConfig> {
  const env = options.env ?? process.env;
  const dev = options.dev ?? isDevMode(env);
  const notice = options.onNotice ?? (() => {});

  const dir = configDir();
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
  const path = configPath();

  let raw: Record<string, unknown> = {};
  if (existsSync(path)) {
    try {
      const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
      else throw new Error('not a JSON object');
    } catch (err) {
      // A half-written file (power cut mid-save on an older version) must not brick the agent —
      // keep the broken file for diagnosis and start fresh (the till just needs pairing again).
      const backup = `${path}.corrupt-${Date.now()}`;
      await rename(path, backup).catch(() => {});
      notice(`config.json was unreadable (${err instanceof Error ? err.message : err}); moved it to ${backup} and started fresh.`);
      raw = {};
    }
  }

  // ---- explicit overrides (with legacy v0.1.0 defaults filtered out) ----
  const overrides: ConfigOverrides = {};
  if (typeof raw.port === 'number' && Number.isInteger(raw.port) && raw.port > 0 && raw.port < 65536 && raw.port !== DEFAULT_PORT) {
    overrides.port = raw.port;
  }
  const fileBackendUrl = normalizeBackendUrl(raw.backendUrl);
  if (fileBackendUrl && fileBackendUrl !== LEGACY_DEFAULT_BACKEND_URL) {
    overrides.backendUrl = fileBackendUrl;
  } else if (fileBackendUrl === LEGACY_DEFAULT_BACKEND_URL && !dev) {
    notice(`Ignoring the old development backend URL saved in config.json (${LEGACY_DEFAULT_BACKEND_URL}).`);
  }
  const extraOrigins: string[] = [];
  if (Array.isArray(raw.extraAllowedOrigins)) {
    for (const o of raw.extraAllowedOrigins) {
      const n = normalizeOrigin(o);
      if (n) extraOrigins.push(n);
    }
  }
  if (Array.isArray(raw.allowedOrigins)) {
    // Legacy v0.1.0 field: the full list, defaults included. Anything someone added by hand is
    // carried forward as an explicit extra; the old defaults themselves are dropped.
    for (const o of raw.allowedOrigins) {
      const n = normalizeOrigin(o);
      if (n && !LEGACY_DEFAULT_ALLOWED_ORIGINS.includes(n)) extraOrigins.push(n);
    }
  }
  if (extraOrigins.length > 0) overrides.extraAllowedOrigins = unique(extraOrigins);

  // ---- resolve effective values ----
  const envBackendUrl = normalizeBackendUrl(env.REVGENAI_PRINT_AGENT_BACKEND_URL);
  const backendUrl = envBackendUrl ?? overrides.backendUrl ?? (dev ? DEV_BACKEND_URL : PRODUCTION_BACKEND_URL);
  const envOrigins = (env.REVGENAI_PRINT_AGENT_EXTRA_ORIGINS ?? '')
    .split(',')
    .map(normalizeOrigin)
    .filter((o): o is string => o !== null);
  const allowedOrigins = unique([
    ...PRODUCTION_ALLOWED_ORIGINS,
    ...(dev ? DEV_ALLOWED_ORIGINS : []),
    ...(overrides.extraAllowedOrigins ?? []),
    ...envOrigins,
  ]);

  // ---- pairing state ----
  let deviceId = asString(raw.deviceId);
  let tenantId = asString(raw.tenantId);
  let tenantTokenPublicKeyPem = asString(raw.tenantTokenPublicKeyPem);
  // A legacy config has no pairedBackendUrl: it was paired against whatever backendUrl the file held.
  let pairedBackendUrl = normalizeBackendUrl(raw.pairedBackendUrl) ?? (deviceId ? (fileBackendUrl ?? LEGACY_DEFAULT_BACKEND_URL) : null);
  if (deviceId && pairedBackendUrl !== backendUrl) {
    notice(`Discarding the existing pairing: it was made with ${pairedBackendUrl}, but this agent now uses ${backendUrl}. Pair this computer again from BillIQ.`);
    deviceId = null;
    tenantId = null;
    tenantTokenPublicKeyPem = null;
    pairedBackendUrl = null;
  }
  if (!deviceId) pairedBackendUrl = null;
  const serverClockOffsetMs =
    typeof raw.serverClockOffsetMs === 'number' && Number.isFinite(raw.serverClockOffsetMs) && pairedBackendUrl
      ? raw.serverClockOffsetMs
      : undefined;

  const config: AgentConfig = {
    port: overrides.port ?? DEFAULT_PORT,
    backendUrl,
    allowedOrigins,
    deviceFingerprint: asString(raw.deviceFingerprint) ?? `${hostname()}-${randomUUID()}`,
    deviceId,
    tenantId,
    tenantTokenPublicKeyPem,
    pairedBackendUrl,
    serverClockOffsetMs,
    overrides,
  };
  await saveConfig(config);
  return config;
}

/** What actually goes to disk — pairing state and explicit overrides, never resolved defaults. */
export function persistedShape(config: AgentConfig): Record<string, unknown> {
  return {
    deviceFingerprint: config.deviceFingerprint,
    deviceId: config.deviceId,
    tenantId: config.tenantId,
    tenantTokenPublicKeyPem: config.tenantTokenPublicKeyPem,
    pairedBackendUrl: config.pairedBackendUrl ?? null,
    ...(config.serverClockOffsetMs !== undefined ? { serverClockOffsetMs: config.serverClockOffsetMs } : {}),
    ...(config.overrides ?? {}),
  };
}

// Serialized so two concurrent saves (e.g. pairing finishing while a background key refresh
// lands) can never interleave their temp-file/rename steps.
let saveChain: Promise<void> = Promise.resolve();

export function saveConfig(config: AgentConfig): Promise<void> {
  const contents = JSON.stringify(persistedShape(config), null, 2);
  const run = saveChain.then(() => writeConfigAtomically(contents));
  saveChain = run.catch(() => {});
  return run;
}

async function writeConfigAtomically(contents: string): Promise<void> {
  const dir = configDir();
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
  const path = configPath();
  // Write-then-rename so a power cut mid-save (common at shop counters) leaves either the old
  // file or the new one, never a truncated one. If the rename itself is refused (e.g. antivirus
  // briefly holding the file), fall back to a direct write rather than losing the update.
  const tmp = `${path}.tmp`;
  await writeFile(tmp, contents, 'utf8');
  try {
    await rename(tmp, path);
  } catch {
    await writeFile(path, contents, 'utf8');
  }
}

export function jobQueuePath(): string {
  return join(configDir(), 'jobs.sqlite');
}

export function secretPath(): string {
  return join(configDir(), 'device.secret');
}

export function logPath(): string {
  return join(configDir(), 'agent.log');
}
