import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import type { AgentConfig } from '../src/config.js';

let previousConfigDir: string | undefined;
function restoreConfigDir(): void {
  if (previousConfigDir === undefined) delete process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR;
  else process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR = previousConfigDir;
}

// Windows-only — pairDevice writes the device secret through secureStorage.protect(), which is a
// real DPAPI round-trip via powershell.exe (see secureStorage.test.ts) with no other-platform
// implementation yet.
describe.skipIf(platform() !== 'win32')('pairDevice', () => {
  let dir: string;
  let config: AgentConfig;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'print-agent-pairing-'));
    previousConfigDir = process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR;
    process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR = dir;
    config = {
      port: 47811,
      backendUrl: 'http://127.0.0.1:8010',
      allowedOrigins: [],
      deviceFingerprint: 'test-fingerprint',
      deviceId: null,
      tenantId: null,
      tenantTokenPublicKeyPem: null,
    };
    fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/printing/agent/pair')) {
        return new Response(
          JSON.stringify({ data: { device_id: 'device-xyz', device_secret: 'super-secret', tenant_id: 'tenant-xyz' } }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/printing/agent/token-public-key')) {
        return new Response(JSON.stringify({ data: { public_key: '-----BEGIN PUBLIC KEY-----\nFAKE\n-----END PUBLIC KEY-----' } }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    restoreConfigDir();
    try {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup only
    }
  });

  it('mutates the caller\'s config object in place — the live in-memory object server.ts holds must reflect pairing immediately, not just the copy written to disk', async () => {
    const { pairDevice } = await import('../src/pairing.js');
    const result = await pairDevice(config, '123456');

    expect(result.deviceId).toBe('device-xyz');
    // Regression test for the exact bug this caught during manual e2e verification: an earlier
    // version created a *new* config object internally and only persisted that copy to disk,
    // leaving the shared in-memory `config` reference (the one server.ts's WS handler actually
    // reads deviceId/tenantTokenPublicKeyPem from) unchanged — so the first auth attempt right
    // after pairing failed with "no cached verification key yet" even though pairing succeeded.
    expect(config.deviceId).toBe('device-xyz');
    expect(config.tenantId).toBe('tenant-xyz');
    expect(config.tenantTokenPublicKeyPem).toContain('FAKE');
  });

  it('fetches and caches the token public key as part of pairing, without a separate call', async () => {
    const { pairDevice } = await import('../src/pairing.js');
    await pairDevice(config, '123456');
    const publicKeyCalls = fetchMock.mock.calls.filter(([url]: [string]) => url.endsWith('/token-public-key'));
    expect(publicKeyCalls).toHaveLength(1);
  });

  it('records which backend the pairing belongs to, so a later backend change can invalidate it', async () => {
    const { pairDevice } = await import('../src/pairing.js');
    await pairDevice(config, '123456');
    expect(config.pairedBackendUrl).toBe('http://127.0.0.1:8010');
  });

  it('still succeeds when the key download fails right after pairing (the server fetches it on demand later)', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/api/printing/agent/pair')) {
        return new Response(JSON.stringify({ data: { device_id: 'device-xyz', device_secret: 's', tenant_id: 'tenant-xyz' } }), { status: 200 });
      }
      throw new TypeError('fetch failed');
    });
    const { pairDevice } = await import('../src/pairing.js');
    await expect(pairDevice(config, '123456')).resolves.toEqual({ deviceId: 'device-xyz' });
    expect(config.deviceId).toBe('device-xyz');
  });
});

// Platform-independent parts of pairing.ts — nothing here reaches DPAPI.
describe('pairing helpers', () => {
  let dir: string;
  let config: AgentConfig;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'print-agent-pairing-helpers-'));
    previousConfigDir = process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR;
    process.env.REVGENAI_PRINT_AGENT_CONFIG_DIR = dir;
    config = {
      port: 47811,
      backendUrl: 'https://revgenai.in',
      allowedOrigins: [],
      deviceFingerprint: 'fp',
      deviceId: 'd1',
      tenantId: 't1',
      tenantTokenPublicKeyPem: null,
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    restoreConfigDir();
    try {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup only
    }
  });

  it('rejects anything but a 6-digit code without contacting the backend', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { pairDevice, PairingError } = await import('../src/pairing.js');
    for (const code of ['', '12345', '1234567', 'abcdef', '12 456']) {
      await expect(pairDevice(config, code)).rejects.toBeInstanceOf(PairingError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains an unreachable backend in plain words', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    const { pairDevice } = await import('../src/pairing.js');
    await expect(pairDevice(config, '123456')).rejects.toThrow(/Could not reach RevGenAI \(https:\/\/revgenai\.in\)/);
  });

  it('passes the backend\'s own pairing error through (e.g. an expired code)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'This pairing code has expired.' }), { status: 400 })));
    const { pairDevice } = await import('../src/pairing.js');
    await expect(pairDevice(config, '123456')).rejects.toThrow('This pairing code has expired.');
  });

  it('refuses an empty public key with a clear "not enabled on the server" message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { public_key: '' } }), { status: 200 })));
    const { refreshTokenPublicKey } = await import('../src/pairing.js');
    await expect(refreshTokenPublicKey(config)).rejects.toThrow(/not enabled on the RevGenAI server/);
    expect(config.tenantTokenPublicKeyPem).toBeNull();
  });

  it('learns the server clock offset from the Date header while refreshing the key', async () => {
    const serverDate = new Date(Date.now() - 2 * 60 * 60 * 1000); // server is 2h "behind" this machine
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: { public_key: '-----BEGIN PUBLIC KEY-----\nK\n-----END PUBLIC KEY-----' } }), {
            status: 200,
            headers: { Date: serverDate.toUTCString() },
          }),
      ),
    );
    const { refreshTokenPublicKey } = await import('../src/pairing.js');
    await refreshTokenPublicKey(config);
    expect(config.tenantTokenPublicKeyPem).toContain('K');
    expect(config.serverClockOffsetMs).toBeGreaterThan(-2 * 60 * 60 * 1000 - 5_000);
    expect(config.serverClockOffsetMs).toBeLessThan(-2 * 60 * 60 * 1000 + 5_000);
  });

  it('createTokenKeyRefresher shares one request between concurrent callers and rate-limits the rest', async () => {
    const { createTokenKeyRefresher } = await import('../src/pairing.js');
    let calls = 0;
    const refresh = createTokenKeyRefresher(
      config,
      async () => {
        calls++;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return 'key';
      },
      60_000,
    );
    const results = await Promise.all([refresh(), refresh(), refresh()]);
    expect(results).toEqual([true, true, true]);
    expect(calls).toBe(1);
    expect(await refresh()).toBe(false); // inside the rate-limit window: no new request
    expect(calls).toBe(1);
  });

  it('createTokenKeyRefresher reports false (not a throw) when the backend is unreachable', async () => {
    const { createTokenKeyRefresher } = await import('../src/pairing.js');
    const refresh = createTokenKeyRefresher(config, async () => Promise.reject(new Error('offline')), 0);
    await expect(refresh()).resolves.toBe(false);
  });
});
