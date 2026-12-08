import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEV_ALLOWED_ORIGINS,
  DEV_BACKEND_URL,
  PRODUCTION_ALLOWED_ORIGINS,
  PRODUCTION_BACKEND_URL,
  isDevMode,
  loadConfig,
  normalizeBackendUrl,
  normalizeOrigin,
  saveConfig,
} from '../src/config.js';

let previousConfigDir: string | undefined;
function restoreConfigDir(): void {
  if (previousConfigDir === undefined) delete process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR;
  else process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR = previousConfigDir;
}

describe('loadConfig', () => {
  let dir: string;
  let notices: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'print-agent-config-'));
    previousConfigDir = process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR;
    process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR = dir;
    notices = [];
  });

  afterEach(() => {
    restoreConfigDir();
    rmSync(dir, { recursive: true, force: true });
  });

  const file = () => join(dir, 'config.json');
  const writeFile = (contents: unknown) => writeFileSync(file(), JSON.stringify(contents), 'utf8');
  const readSaved = () => JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>;
  const load = (options: { dev?: boolean; env?: NodeJS.ProcessEnv } = {}) =>
    loadConfig({ dev: false, env: {}, onNotice: (m) => notices.push(m), ...options });

  it('a fresh production install talks to the production backend and only allows production origins', async () => {
    const config = await load();
    expect(config.backendUrl).toBe(PRODUCTION_BACKEND_URL);
    // app.revgenai.in serves BillIQ and its API; revgenai.in is the marketing site (HTML for /api).
    expect(config.backendUrl).toBe('https://app.revgenai.in');
    expect(config.allowedOrigins).toEqual(PRODUCTION_ALLOWED_ORIGINS);
    expect(config.allowedOrigins).toContain('https://app.revgenai.in');
    expect(config.allowedOrigins).not.toContain('http://localhost:5173');
    expect(config.deviceId).toBeNull();
  });

  it('never writes resolved defaults to disk, so a future default change reaches installed agents', async () => {
    await load();
    const saved = readSaved();
    expect(saved).not.toHaveProperty('backendUrl');
    expect(saved).not.toHaveProperty('allowedOrigins');
    expect(saved).toHaveProperty('deviceFingerprint');
  });

  it('keeps the same device fingerprint across restarts', async () => {
    const first = await load();
    const second = await load();
    expect(second.deviceFingerprint).toBe(first.deviceFingerprint);
  });

  it('dev mode uses the local backend and adds the Vite dev origins', async () => {
    const config = await load({ dev: true });
    expect(config.backendUrl).toBe(DEV_BACKEND_URL);
    for (const origin of DEV_ALLOWED_ORIGINS) expect(config.allowedOrigins).toContain(origin);
  });

  it('environment variables override the backend and add origins', async () => {
    const config = await load({
      env: { REVGENAI_PRINT_AGENT_BACKEND_URL: 'https://staging.revgenai.in/', REVGENAI_PRINT_AGENT_EXTRA_ORIGINS: 'https://staging.revgenai.in, junk' },
    });
    expect(config.backendUrl).toBe('https://staging.revgenai.in');
    expect(config.allowedOrigins).toContain('https://staging.revgenai.in');
    expect(config.allowedOrigins).not.toContain('junk');
  });

  it('migrates a v0.1.0 config: drops the persisted dev backend/origins, keeps hand-added origins, discards the dev-backend pairing', async () => {
    writeFile({
      port: 47811,
      backendUrl: 'http://127.0.0.1:8010',
      allowedOrigins: ['https://billiq.revgenai.in', 'https://salesiq.revgenai.in', 'http://localhost:5173', 'http://127.0.0.1:5173', 'https://custom.example.com'],
      deviceFingerprint: 'fp-legacy',
      deviceId: 'dev-device',
      tenantId: 'dev-tenant',
      tenantTokenPublicKeyPem: 'dev-key',
    });
    const config = await load();
    expect(config.backendUrl).toBe(PRODUCTION_BACKEND_URL);
    expect(config.allowedOrigins).toContain('https://custom.example.com');
    expect(config.allowedOrigins).not.toContain('http://localhost:5173');
    expect(config.deviceFingerprint).toBe('fp-legacy');
    // That pairing was made against the local dev backend — meaningless to production.
    expect(config.deviceId).toBeNull();
    expect(config.tenantId).toBeNull();
    expect(config.tenantTokenPublicKeyPem).toBeNull();
    expect(notices.join(' ')).toMatch(/Discarding the existing pairing/);

    const saved = readSaved();
    expect(saved).not.toHaveProperty('allowedOrigins');
    expect(saved).not.toHaveProperty('backendUrl');
    expect(saved.extraAllowedOrigins).toEqual(['https://custom.example.com']);
  });

  it('keeps a v0.1.0 pairing when running in dev mode against the same local backend', async () => {
    writeFile({ backendUrl: 'http://127.0.0.1:8010', deviceFingerprint: 'fp', deviceId: 'd1', tenantId: 't1', tenantTokenPublicKeyPem: 'k' });
    const config = await load({ dev: true });
    expect(config.deviceId).toBe('d1');
    expect(config.pairedBackendUrl).toBe(DEV_BACKEND_URL);
  });

  it('keeps a pairing across restarts when the backend has not changed', async () => {
    const first = await load();
    first.deviceId = 'd1';
    first.tenantId = 't1';
    first.tenantTokenPublicKeyPem = 'k';
    first.pairedBackendUrl = first.backendUrl;
    first.serverClockOffsetMs = 1234;
    await saveConfig(first);
    const second = await load();
    expect(second).toMatchObject({ deviceId: 'd1', tenantId: 't1', tenantTokenPublicKeyPem: 'k', serverClockOffsetMs: 1234 });
  });

  it('honors an explicit backendUrl override in config.json and keeps it on save', async () => {
    writeFile({ backendUrl: 'https://staging.revgenai.in', deviceFingerprint: 'fp', deviceId: 'd1', tenantId: 't1', pairedBackendUrl: 'https://staging.revgenai.in' });
    const config = await load();
    expect(config.backendUrl).toBe('https://staging.revgenai.in');
    expect(config.deviceId).toBe('d1');
    expect(readSaved().backendUrl).toBe('https://staging.revgenai.in');
  });

  it('recovers from a corrupt config.json instead of refusing to start', async () => {
    writeFileSync(file(), '{"deviceId": "half-writ', 'utf8');
    const config = await load();
    expect(config.backendUrl).toBe(PRODUCTION_BACKEND_URL);
    expect(notices.join(' ')).toMatch(/unreadable/);
    expect(readdirSync(dir).some((name) => name.startsWith('config.json.corrupt-'))).toBe(true);
    expect(existsSync(file())).toBe(true);
  });
});

describe('isDevMode', () => {
  it('is on only with --dev or REVGENAI_PRINT_AGENT_DEV=1', () => {
    expect(isDevMode({}, ['node', 'index.js'])).toBe(false);
    expect(isDevMode({}, ['node', 'index.js', '--dev'])).toBe(true);
    expect(isDevMode({ REVGENAI_PRINT_AGENT_DEV: '1' }, ['node', 'index.js'])).toBe(true);
  });
});

describe('normalizeOrigin / normalizeBackendUrl', () => {
  it('normalizes trailing slashes and case, and rejects non-http values', () => {
    expect(normalizeOrigin('https://RevGenAI.in/')).toBe('https://revgenai.in');
    expect(normalizeOrigin('ftp://x')).toBeNull();
    expect(normalizeOrigin('not a url')).toBeNull();
    expect(normalizeBackendUrl('https://revgenai.in///')).toBe('https://revgenai.in');
    expect(normalizeBackendUrl('javascript:alert(1)')).toBeNull();
  });
});
