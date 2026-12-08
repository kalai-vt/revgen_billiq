/// <reference types="node" />
/** Helpers for the end-to-end tests (src/__tests__/*.e2e.test.ts), which run the app's own code
 * against a REAL BillIQ backend. Lives outside __tests__ so Jest doesn't treat it as a test file. */
import http from 'http';
import net from 'net';
import EscposPrinter from '../../modules/escpos-printer';

export const E2E_URL = process.env.BILLIQ_E2E_URL;
export const E2E_EMAIL = process.env.BILLIQ_E2E_EMAIL ?? '';
export const E2E_PASSWORD = process.env.BILLIQ_E2E_PASSWORD ?? '';
export const describeE2E = E2E_URL ? describe : describe.skip;

/** React Native's Jest preset replaces `fetch` with its XMLHttpRequest polyfill, whose XHR is
 * mocked — nothing reaches the network. This is a real HTTP `fetch` on Node's http module,
 * covering exactly what the app's api-client uses (status/ok, headers, JSON/text body, abort). */
export function nodeFetch(input: string, init: RequestInit & { body?: unknown } = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const url = new URL(input);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: init.method ?? 'GET', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const status = res.statusCode ?? 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            headers: new Headers(res.headers as Record<string, string>),
            text: async () => raw.toString('utf8'),
            json: async () => JSON.parse(raw.toString('utf8')),
            arrayBuffer: async () => raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
          } as unknown as Response);
        });
      },
    );
    req.on('error', reject);
    init.signal?.addEventListener?.('abort', () => req.destroy(new Error('aborted')));
    if (typeof init.body === 'string' || Buffer.isBuffer(init.body)) req.write(init.body);
    req.end();
  });
}

/** A LAN thermal printer: accepts raw TCP connections and records every job's bytes. */
export function startFakePrinter(): Promise<{ port: number; jobs: Buffer[]; close: () => Promise<void> }> {
  const jobs: Buffer[] = [];
  const server = net.createServer((socket) => {
    const chunks: Buffer[] = [];
    socket.on('data', (c: Buffer) => chunks.push(c));
    socket.on('end', () => jobs.push(Buffer.concat(chunks)));
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: (server.address() as net.AddressInfo).port,
        jobs,
        close: () => new Promise((r) => server.close(() => r())),
      }),
    ),
  );
}

/** The native module's printTcp, done for real with Node sockets. */
export function routeNativeTcpToNode(): void {
  jest.mocked(EscposPrinter.printTcp).mockImplementation(
    (host: string, port: number, base64Data: string) =>
      new Promise<void>((resolve, reject) => {
        const socket = net.connect({ host, port }, () => socket.end(Buffer.from(base64Data, 'base64')));
        socket.on('close', () => resolve());
        socket.on('error', reject);
      }),
  );
}

/** The "web app": its own login and the web's request shape, nothing shared with the app session. */
export async function webSession() {
  const login = await nodeFetch(`${E2E_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: E2E_EMAIL, password: E2E_PASSWORD }),
  }).then((r) => r.json());
  const token = login.data.access_token as string;
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await nodeFetch(`${E2E_URL}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(body)}`);
    return body.data;
  };
  return { call, token };
}

/** POSTs one file as multipart/form-data — what React Native's FormData sends for a photo. */
export async function uploadFile(path: string, token: string, field: string, filename: string, contentType: string, content: Buffer) {
  const boundary = `----billiq${Date.now().toString(16)}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await nodeFetch(`${E2E_URL}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(body.length) },
    body,
  });
  return { status: res.status, body: await res.json() };
}

export async function waitForJob(jobs: Buffer[], count: number): Promise<void> {
  for (let i = 0; i < 50 && jobs.length < count; i += 1) await new Promise((r) => setTimeout(r, 100));
  expect(jobs.length).toBeGreaterThanOrEqual(count);
}
