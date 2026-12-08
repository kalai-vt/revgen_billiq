import { generateKeyPairSync, createSign } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { WebSocket, type WebSocketServer } from 'ws';
import { createServer, PROTOCOL_VERSION } from '../src/server.js';
import { PrintJobQueue } from '../src/queue.js';
import { PrinterRegistry } from '../src/registry.js';
import type { AgentConfig } from '../src/config.js';
import type { PrinterAdapter, PrinterCapabilities, PrinterInfo, PrintDocument, SessionTokenPayload } from '../src/types.js';

function makeKeyPair() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

const serverKeys = makeKeyPair();

function signToken(payload: SessionTokenPayload, privateKey = serverKeys.privateKey): { token: string; signature: string } {
  const json = JSON.stringify(payload);
  const signer = createSign('RSA-SHA512');
  signer.update(json);
  signer.end();
  return { token: Buffer.from(json, 'utf8').toString('base64'), signature: signer.sign(privateKey).toString('base64') };
}

const ALLOWED_ORIGIN = 'https://revgenai.in';
const DEVICE_ID = 'device-1';
const TENANT_ID = 'tenant-1';

function authMessage(overrides: Partial<SessionTokenPayload> = {}, privateKey?: string) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const { token, signature } = signToken(
    { device_id: DEVICE_ID, tenant_id: TENANT_ID, user_id: 'user-1', issued_at: nowSeconds, expires_at: nowSeconds + 60, ...overrides },
    privateKey,
  );
  return { id: 'auth', type: 'auth', token, signature };
}

const CAPS: PrinterCapabilities = { cut: true, cashDrawer: false, qrCode: false, barcode: false, logo: false };

/** In-memory printer: records what it printed, can be slow or fail, and tracks how many prints
 * were running at once (to prove per-printer serialization). */
class FakeAdapter implements PrinterAdapter {
  readonly connectionType = 'network' as const;
  printed: PrintDocument['type'][] = [];
  active = 0;
  maxActive = 0;
  constructor(
    private readonly delayMs = 0,
    public failWith: string | null = null,
  ) {}
  async discover(): Promise<PrinterInfo[]> {
    return [
      { printerId: 'fake:1', name: 'Fake Printer', brand: 'Fake', model: 'F1', connectionType: 'network', paperWidth: '80mm', status: 'connected', role: 'receipt', capabilities: CAPS },
    ];
  }
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async getStatus(): Promise<PrinterInfo['status']> {
    return 'connected';
  }
  async print(_printerId: string, document: PrintDocument): Promise<void> {
    this.active++;
    this.maxActive = Math.max(this.maxActive, this.active);
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    this.active--;
    if (this.failWith) throw new Error(this.failWith);
    this.printed.push(document.type);
  }
  async cancel(): Promise<void> {}
  async openCashDrawer(): Promise<void> {}
  async cutPaper(): Promise<void> {}
  async getCapabilities(): Promise<PrinterCapabilities> {
    return CAPS;
  }
}

interface Client {
  ws: WebSocket;
  next: () => Promise<any>;
  send: (msg: unknown) => void;
}

describe('createServer', () => {
  let dir: string;
  let wss: WebSocketServer;
  let port: number;
  let config: AgentConfig;
  let adapter: FakeAdapter;
  let queue: PrintJobQueue;
  let refreshTokenKey: ReturnType<typeof vi.fn> | undefined;

  async function start(options: { adapter?: FakeAdapter; refresher?: () => Promise<boolean> } = {}) {
    adapter = options.adapter ?? new FakeAdapter();
    queue = new PrintJobQueue(join(dir, 'jobs.sqlite'));
    wss = createServer({ config, registry: new PrinterRegistry([adapter]), queue, refreshTokenKey: options.refresher });
    await new Promise((resolve) => wss.once('listening', resolve));
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'print-agent-server-'));
    port = 40000 + Math.floor(Math.random() * 10000);
    config = {
      port,
      backendUrl: 'https://revgenai.in',
      allowedOrigins: [ALLOWED_ORIGIN],
      deviceFingerprint: 'test-fingerprint',
      deviceId: DEVICE_ID,
      tenantId: TENANT_ID,
      tenantTokenPublicKeyPem: serverKeys.publicKey,
    };
    refreshTokenKey = undefined;
  });

  afterEach(() => {
    wss?.close();
    queue?.close();
    // better-sqlite3 can hold its WAL/SHM sidecar handles briefly after close() on Windows — a
    // cleanup race, not a product bug; the OS temp directory is reclaimed on its own regardless.
    try {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup only
    }
  });

  /** Buffers every message from the moment the socket is created, so the agent's immediate
   * `hello` can never be missed by a listener attached a tick too late. */
  async function connect(origin = ALLOWED_ORIGIN): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: origin } });
    const buffered: any[] = [];
    const waiters: Array<(msg: any) => void> = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const waiter = waiters.shift();
      if (waiter) waiter(msg);
      else buffered.push(msg);
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return {
      ws,
      next: () => (buffered.length ? Promise.resolve(buffered.shift()) : new Promise((resolve) => waiters.push(resolve))),
      send: (msg) => ws.send(JSON.stringify(msg)),
    };
  }

  async function authenticated(): Promise<Client> {
    const client = await connect();
    await client.next(); // hello
    client.send(authMessage());
    const auth = await client.next();
    expect(auth.ok).toBe(true);
    return client;
  }

  it('rejects a connection from an origin not on the allowlist (spec §3/§5)', async () => {
    await start();
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: 'https://evil.example.com' } });
    const status = await new Promise<number>((resolve) => ws.once('unexpected-response', (_req, res) => resolve(res.statusCode!)));
    expect(status).toBe(403);
  });

  it('greets every connection with a hello carrying its own device id, so any browser on this computer can use it', async () => {
    await start();
    const client = await connect();
    const hello = await client.next();
    expect(hello).toMatchObject({ id: 'hello', ok: true, data: { protocol: PROTOCOL_VERSION, paired: true, deviceId: DEVICE_ID } });
    client.ws.close();
  });

  it('reports paired:false in the hello and refuses auth with code not_paired when not paired yet', async () => {
    config.deviceId = null;
    config.tenantId = null;
    await start();
    const client = await connect();
    expect((await client.next()).data).toMatchObject({ paired: false, deviceId: null });
    client.send(authMessage());
    const auth = await client.next();
    expect(auth).toMatchObject({ id: 'auth', ok: false, code: 'not_paired' });
  });

  it('requires auth before anything else', async () => {
    await start();
    const client = await connect();
    await client.next(); // hello
    client.send({ id: 'x', type: 'getPrinters' });
    const response = await client.next();
    expect(response.ok).toBe(false);
    expect(response.error).toMatch(/not authenticated/i);
    client.ws.close();
  });

  it('authenticates with a validly signed session token and then allows requests', async () => {
    await start();
    const client = await authenticated();
    client.send({ id: 'p1', type: 'getPrinters' });
    const printers = await client.next();
    expect(printers.ok).toBe(true);
    expect(printers.data).toHaveLength(1);
    client.ws.close();
  });

  it('rejects a token minted for a different tenant than this agent is paired to', async () => {
    await start();
    const client = await connect();
    await client.next();
    client.send(authMessage({ tenant_id: 'someone-elses-tenant' }));
    expect(await client.next()).toMatchObject({ ok: false, code: 'tenant' });
  });

  it('rejects a token for any other device, even of the same tenant — so revoking this device in BillIQ actually cuts it off', async () => {
    // Browsers learn this agent's own device id from the hello, so binding auth to it no longer
    // locks out other browsers/tills of the same shop (the reason an earlier version only checked
    // the tenant) — while a revoked device can no longer ride on another device's tokens.
    await start();
    const client = await connect();
    await client.next();
    client.send(authMessage({ device_id: 'some-other-device-of-the-same-shop' }));
    expect(await client.next()).toMatchObject({ ok: false, code: 'device' });
  });

  it('ignores the deviceId field older browser builds send alongside the token', async () => {
    await start();
    const client = await connect();
    await client.next();
    client.send({ ...authMessage(), deviceId: 'whatever-the-browser-claims' });
    expect((await client.next()).ok).toBe(true);
    client.ws.close();
  });

  it('recovers from a rotated signing key: refreshes the key once and re-verifies', async () => {
    const rotated = makeKeyPair();
    refreshTokenKey = vi.fn(async () => {
      config.tenantTokenPublicKeyPem = rotated.publicKey;
      return true;
    });
    await start({ refresher: refreshTokenKey as unknown as () => Promise<boolean> });
    const client = await connect();
    await client.next();
    client.send(authMessage({}, rotated.privateKey));
    expect((await client.next()).ok).toBe(true);
    expect(refreshTokenKey).toHaveBeenCalledTimes(1);
    client.ws.close();
  });

  it('fetches the verification key on demand when none is cached yet (e.g. key download failed during pairing)', async () => {
    config.tenantTokenPublicKeyPem = null;
    refreshTokenKey = vi.fn(async () => {
      config.tenantTokenPublicKeyPem = serverKeys.publicKey;
      return true;
    });
    await start({ refresher: refreshTokenKey as unknown as () => Promise<boolean> });
    const client = await connect();
    await client.next();
    client.send(authMessage());
    expect((await client.next()).ok).toBe(true);
    client.ws.close();
  });

  it('accepts tokens on a till whose clock is hours off, using the learned server clock offset', async () => {
    const twoHours = 2 * 60 * 60 * 1000;
    config.serverClockOffsetMs = -twoHours; // this machine's clock runs 2h fast
    await start();
    const client = await connect();
    await client.next();
    const serverNowSeconds = Math.floor((Date.now() - twoHours) / 1000);
    client.send(authMessage({ issued_at: serverNowSeconds, expires_at: serverNowSeconds + 60 }));
    expect((await client.next()).ok).toBe(true);
    client.ws.close();
  });

  it('still rejects a genuinely expired token when a refresh does not change anything', async () => {
    refreshTokenKey = vi.fn(async () => false);
    await start({ refresher: refreshTokenKey as unknown as () => Promise<boolean> });
    const client = await connect();
    await client.next();
    const old = Math.floor(Date.now() / 1000) - 3600;
    client.send(authMessage({ issued_at: old, expires_at: old + 60 }));
    expect(await client.next()).toMatchObject({ ok: false, code: 'expired' });
  });

  it('prints a job and reports it completed', async () => {
    await start();
    const client = await authenticated();
    client.send({ id: 'j1', type: 'print', printJobId: 'job-1', printerId: 'fake:1', document: { type: 'tax_invoice', paperWidth: '80mm', receipt: {} } });
    expect(await client.next()).toMatchObject({ id: 'j1', ok: true, data: { printJobId: 'job-1', status: 'completed' } });
    expect(adapter.printed).toEqual(['tax_invoice']);
    client.ws.close();
  });

  it('never prints a duplicate printJobId twice — a resend of a completed job just reports completed', async () => {
    await start();
    const client = await authenticated();
    const job = { type: 'print', printJobId: 'job-dup', printerId: 'fake:1', document: { type: 'test_print', paperWidth: '80mm' } };
    client.send({ id: 'a', ...job });
    expect((await client.next()).ok).toBe(true);
    client.send({ id: 'b', ...job });
    expect(await client.next()).toMatchObject({ id: 'b', ok: true, data: { status: 'completed' } });
    expect(adapter.printed).toHaveLength(1);
    client.ws.close();
  });

  it('reports a resent failed job as failed without attempting a second physical print', async () => {
    await start({ adapter: new FakeAdapter(0, 'Paper out') });
    const client = await authenticated();
    const job = { type: 'print', printJobId: 'job-fail', printerId: 'fake:1', document: { type: 'test_print', paperWidth: '80mm' } };
    client.send({ id: 'a', ...job });
    expect(await client.next()).toMatchObject({ ok: false, error: 'Paper out' });
    adapter.failWith = null; // even if the printer would now succeed...
    client.send({ id: 'b', ...job });
    expect(await client.next()).toMatchObject({ ok: false });
    expect(adapter.printed).toHaveLength(0); // ...the same job id is never re-run
    client.ws.close();
  });

  it('runs jobs for the same printer one at a time (no two jobs fighting over one COM port)', async () => {
    await start({ adapter: new FakeAdapter(50) });
    const client = await authenticated();
    const doc = { type: 'tax_invoice', paperWidth: '80mm', receipt: {} };
    client.send({ id: 'a', type: 'print', printJobId: 'p-a', printerId: 'fake:1', document: doc });
    client.send({ id: 'b', type: 'print', printJobId: 'p-b', printerId: 'fake:1', document: doc });
    const results = [await client.next(), await client.next()];
    expect(results.every((r) => r.ok)).toBe(true);
    expect(adapter.printed).toHaveLength(2);
    expect(adapter.maxActive).toBe(1);
    client.ws.close();
  });

  it('answers a malformed print request with a clear error instead of crashing', async () => {
    await start();
    const client = await authenticated();
    client.send({ id: 'm1', type: 'print', printerId: 'fake:1' });
    expect(await client.next()).toMatchObject({ id: 'm1', ok: false, error: expect.stringMatching(/printJobId/) });
    client.send({ id: 'm2', type: 'print', printJobId: 'x', printerId: 'fake:1', document: { type: 'nonsense', paperWidth: '80mm' } });
    expect(await client.next()).toMatchObject({ id: 'm2', ok: false, error: expect.stringMatching(/document/) });
    client.send('not json at all' as unknown as object);
    expect((await client.next()).ok).toBe(false);
    client.ws.close();
  });
});
