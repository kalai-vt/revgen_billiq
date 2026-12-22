import { request as httpRequest, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdminHttpServer, escapeHtml } from '../src/adminHttp.js';
import { PrinterRegistry } from '../src/registry.js';
import type { AgentConfig } from '../src/config.js';
import type { PrinterAdapter, PrinterInfo } from '../src/types.js';

const EVIL_NAME = '<script>alert(1)</script>';

const fakeAdapter = {
  connectionType: 'os',
  async discover(): Promise<PrinterInfo[]> {
    return [
      {
        printerId: 'os:evil',
        name: EVIL_NAME,
        brand: 'x',
        model: 'x',
        connectionType: 'os',
        paperWidth: 'A4',
        status: 'connected',
        role: 'receipt',
        capabilities: { cut: false, cashDrawer: false, qrCode: false, barcode: false, logo: false },
      },
    ];
  },
} as unknown as PrinterAdapter;

interface HttpResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

describe('admin HTTP page', () => {
  let server: Server;
  let port: number;
  let config: AgentConfig;

  function send(method: string, path: string, options: { headers?: Record<string, string>; body?: string } = {}): Promise<HttpResult> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, method, path, headers: { Host: `127.0.0.1:${port}`, ...options.headers } },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
        },
      );
      req.on('error', reject);
      if (options.body) req.write(options.body);
      req.end();
    });
  }

  async function csrfToken(): Promise<string> {
    const page = await send('GET', '/pair');
    const match = page.body.match(/name="csrf" value="([0-9a-f]+)"/);
    expect(match).not.toBeNull();
    return match![1];
  }

  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };

  beforeEach(async () => {
    port = 30000 + Math.floor(Math.random() * 10000);
    config = {
      port: port - 1,
      // Unroutable: any test that accidentally reached pairDevice's network call would fail loudly.
      backendUrl: 'http://127.0.0.1:9',
      allowedOrigins: [],
      deviceFingerprint: 'fp',
      deviceId: null,
      tenantId: null,
      tenantTokenPublicKeyPem: null,
    };
    server = createAdminHttpServer({ config, registry: new PrinterRegistry([fakeAdapter]), port });
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('serves the status page with anti-framing and CSP headers', async () => {
    const res = await send('GET', '/');
    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(String(res.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(res.body).toContain('Not paired');
  });

  it('keeps the form origin on POST and only embeds the confirmation button for BillIQ', async () => {
    const origin = 'https://billiq.revgenai.in';
    const path = '/pair/confirm?parent=' + encodeURIComponent(origin);
    const formPage = await send('GET', '/pair');
    expect(formPage.headers['referrer-policy']).toBe('same-origin');
    expect(formPage.headers['x-frame-options']).toBe('DENY');
    expect((await send('GET', path)).status).toBe(403);
    config.allowedOrigins = [origin, 'https://example.com'];
    expect((await send('GET', '/pair/confirm?parent=https://example.com')).status).toBe(403);
    const frame = await send('GET', path);
    expect(frame.status).toBe(200);
    expect(frame.headers['x-frame-options']).toBeUndefined();
    expect(frame.headers['content-security-policy']).toContain('frame-ancestors ' + origin + ';');
    expect(frame.body).toContain('Pair this computer');
  });

  it('requires same-origin and CSRF checks even for a JSON response', async () => {
    const headers = { ...form, Accept: 'application/json', Origin: `http://127.0.0.1:${port}` };
    const body = `csrf=${await csrfToken()}&pairingCode=abc`;
    expect((await send('POST', '/pair', { headers: { ...headers, Origin: 'null' }, body })).status).toBe(403);
    expect((await send('POST', '/pair', { headers, body: 'pairingCode=abc' })).status).toBe(403);
    const response = await send('POST', '/pair', { headers, body });
    expect(response.status).toBe(400);
    expect(JSON.parse(response.body).message).toContain('6-digit');
  });

  it('refuses requests addressed to any other Host (DNS-rebinding protection)', async () => {
    const res = await send('GET', '/', { headers: { Host: 'attacker.example.com' } });
    expect(res.status).toBe(403);
  });

  it('escapes printer names on the test-print page', async () => {
    const res = await send('GET', '/test-print');
    expect(res.body).not.toContain(EVIL_NAME);
    expect(res.body).toContain(escapeHtml(EVIL_NAME));
  });

  it('refuses a pairing POST without the page\'s CSRF token (a cross-site form auto-submit)', async () => {
    const res = await send('POST', '/pair', { headers: form, body: 'pairingCode=123456' });
    expect(res.status).toBe(403);
  });

  it('refuses a pairing POST from another origin even if it somehow had the token', async () => {
    const token = await csrfToken();
    const res = await send('POST', '/pair', {
      headers: { ...form, Origin: 'https://evil.example.com' },
      body: `csrf=${token}&pairingCode=123456`,
    });
    expect(res.status).toBe(403);
  });

  it('refuses a cross-site POST flagged by Sec-Fetch-Site', async () => {
    const token = await csrfToken();
    const res = await send('POST', '/pair', {
      headers: { ...form, 'Sec-Fetch-Site': 'cross-site' },
      body: `csrf=${token}&pairingCode=123456`,
    });
    expect(res.status).toBe(403);
  });

  it('accepts a same-origin POST with the token and passes it on to pairing (which validates the code)', async () => {
    const token = await csrfToken();
    const res = await send('POST', '/pair', {
      headers: { ...form, Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' },
      body: `csrf=${token}&pairingCode=abc`,
    });
    expect(res.status).toBe(400);
    expect(res.body).toContain('6-digit pairing code');
  });

  it('refuses an oversized request body', async () => {
    const res = await send('POST', '/pair', { headers: form, body: 'x'.repeat(64 * 1024) }).catch(() => ({ status: 413 }) as HttpResult);
    expect(res.status).toBe(413);
  });

  it('only pre-fills digits from the ?code= link', async () => {
    const res = await send('GET', '/pair?code=%22%3E%3Cscript%3E');
    expect(res.body).not.toContain('<script>');
    expect(res.body).toContain('value=""');
  });
});
