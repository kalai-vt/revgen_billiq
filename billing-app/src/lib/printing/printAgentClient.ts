/** Browser-side client for the RevGenAI Print Agent (see `print-agent/` at the repo root) — the
 * QZ Tray replacement. Deliberately mirrors `qzTray.ts`'s shape (`connect`/`listPrinters`/
 * `printPdf`/`isAvailable`) so it sits alongside the existing QZ path as a drop-in transport.
 *
 * Connection protocol (agent v0.2+):
 *   1. open ws://127.0.0.1:47811 — the agent checks this page's origin, then sends a `hello` with
 *      its own paired device id (or `paired: false`);
 *   2. ask the backend for a short-lived signed session token for *that* device
 *      (`/api/printing/agent/session-token`) — the backend only issues one if the logged-in user's
 *      tenant owns the device and it hasn't been revoked;
 *   3. send the token to the agent, which verifies the signature itself before accepting anything.
 * Because the device id comes from the agent, any browser on the till works once the agent is
 * paired — no per-browser pairing, and no stale localStorage id to go wrong. There is no
 * anonymous/unsigned fallback: every failure maps to a specific, actionable PrintAgentError. */

import { ApiError, request } from '@/lib/api-client';
import { checkLocalNetworkAccess } from '@/lib/printing/lna';
import type { KotTicketData, ReceiptBusinessInfo, ReceiptData, ThermalPaperSize } from '@/lib/printing/escpos';

const AGENT_WS_URL = 'ws://127.0.0.1:47811';
const AGENT_ADMIN_URL = 'http://127.0.0.1:47812';
const DEVICE_ID_KEY = 'revgeniq_print_agent_device_id';

/** How long to wait for the socket to open and the agent's hello to arrive. */
const HELLO_TIMEOUT_MS = 6_000;
const AUTH_TIMEOUT_MS = 10_000;
/** Discovery shells out to PowerShell per transport — slow on a cold start, never instant. */
const LIST_PRINTERS_TIMEOUT_MS = 30_000;
/** Generous on purpose: a print that times out here falls back to the browser print dialog, and
 * one that then *also* completes on the agent would come out twice. */
const PRINT_TIMEOUT_MS = 60_000;

export type PrintAgentErrorCode =
  | 'not_running'
  | 'blocked_by_browser'
  | 'outdated'
  | 'not_paired'
  | 'paired_elsewhere'
  | 'revoked'
  | 'server_not_configured'
  | 'auth_failed'
  | 'timeout'
  | 'disconnected'
  | 'request_failed';

export class PrintAgentError extends Error {
  constructor(
    message: string,
    readonly code: PrintAgentErrorCode = 'request_failed',
  ) {
    super(message);
  }
}

/** True when the fix is to (re-)pair the agent from Settings, rather than to retry. */
export function needsPairing(err: unknown): boolean {
  return err instanceof PrintAgentError && (err.code === 'not_paired' || err.code === 'paired_elsewhere' || err.code === 'revoked');
}

const PAIR_HINT = 'Connect it again from Settings → Automatic Printing.';

// A hint only: "this browser has successfully used a paired agent before", so the Settings page
// can render its connected state immediately. The device id actually used for auth always comes
// from the agent's own hello.
export function getPairedDeviceId(): string | null {
  try {
    return localStorage.getItem(DEVICE_ID_KEY);
  } catch {
    return null;
  }
}

function saveDeviceId(deviceId: string): void {
  try {
    localStorage.setItem(DEVICE_ID_KEY, deviceId);
  } catch {
    // Best-effort — only affects how fast Settings shows "Connected".
  }
}

export function clearPairedDevice(): void {
  try {
    localStorage.removeItem(DEVICE_ID_KEY);
  } catch {
    // Nothing to clean up if storage was already unavailable.
  }
}

export interface PairingCodeResult {
  code: string;
  expiresAt: string;
}

export async function requestPairingCode(): Promise<PairingCodeResult> {
  const data = await request<{ code: string; expires_at: string }>('/api/printing/agent/pairing-code', { method: 'POST' });
  return { code: data.code, expiresAt: data.expires_at };
}

/** Sized to the agent's own pairing page — one heading, one 6-digit field, one button — so the
 * popup opens close to the content instead of a mostly-empty browser window. */
const PAIRING_POPUP_FEATURES = 'popup=yes,width=480,height=560,noopener,noreferrer';

/** A named target, so clicking "Pair" twice focuses the window already open rather than stacking
 * a second one on top of it. */
const PAIRING_POPUP_TARGET = 'revgenai-print-agent-pairing';

/** Opens the agent's own local pairing page with the code pre-filled — the agent is always on
 * this same machine (127.0.0.1), so this is a same-computer window, not a remote link.
 *
 * A popup rather than a tab purely so it reads as part of the Settings flow it was launched from.
 * It deliberately stays the agent's *own* page on its own origin, and is not inlined into an
 * in-app dialog: the agent's `/pair` endpoint is the one surface it exposes unauthenticated
 * (pairing is how auth material gets established in the first place, so it cannot itself require
 * auth), and a human acting on the agent's own page is what stops any other site the till happens
 * to have open from silently pairing itself to this agent. See `print-agent/src/adminHttp.ts`'s
 * header and `server.ts`'s note on why pairing never goes through the browser-facing socket.
 *
 * `noopener` keeps the cross-origin popup from reaching back into this app via `window.opener`;
 * it also means `window.open` returns null here, so there is nothing to focus or inspect. */
export function openAgentPairingPage(code: string): void {
  window.open(agentPairingPageUrl(code), PAIRING_POPUP_TARGET, PAIRING_POPUP_FEATURES);
}

/** The same page as a plain URL — Settings shows it as a fallback link when a popup blocker
 * stopped `openAgentPairingPage`. */
export function agentPairingPageUrl(code: string): string {
  return `${AGENT_ADMIN_URL}/pair?code=${encodeURIComponent(code)}`;
}

interface AgentDeviceSummary {
  id: string;
  name: string | null;
  platform: string;
  agent_version: string;
  paired_at: string;
  last_seen: string | null;
}

export async function listPairedDevices(): Promise<AgentDeviceSummary[]> {
  return request<AgentDeviceSummary[]>('/api/printing/agent/devices');
}

/** The backend returns `paired_at` as a naive ISO string with no UTC designator, so a bare
 * `new Date(...)` would misparse it as *local* time (≈5.5h off on a UTC+5:30 machine). */
export function parseUtcTimestamp(value: string): number {
  const hasTimezoneDesignator = /Z$|[+-]\d{2}:?\d{2}$/.test(value);
  return new Date(hasTimezoneDesignator ? value : `${value}Z`).getTime();
}

// ---- WebSocket layer ----

interface RpcResponse {
  id: string;
  ok: boolean;
  data?: unknown;
  error?: string;
  code?: string;
}

export interface AgentHello {
  protocol: number;
  agentVersion: string;
  paired: boolean;
  deviceId: string | null;
}

interface PendingRequest {
  resolve: (msg: RpcResponse) => void;
  reject: (err: PrintAgentError) => void;
}

interface Connection {
  ws: WebSocket;
  pending: Map<string, PendingRequest>;
}

let connection: Connection | null = null;
let connectingPromise: Promise<void> | null = null;
let msgCounter = 0;

function connectionLostError(): PrintAgentError {
  return new PrintAgentError('The connection to the Print Agent was lost. Check that it is still running, then try again.', 'disconnected');
}

/** Distinguishes "the browser blocked it" (Chrome's Local Network Access permission) from
 * "nothing is listening" — the two look identical from a failed WebSocket alone. */
async function connectFailureError(): Promise<PrintAgentError> {
  const lna = await checkLocalNetworkAccess().catch(() => 'unsupported' as const);
  if (lna === 'denied') {
    return new PrintAgentError(
      'Your browser is blocking BillIQ from reaching the Print Agent on this computer. Allow "Local network access" for this site in the browser\'s site settings, then try again.',
      'blocked_by_browser',
    );
  }
  if (lna === 'prompt') {
    return new PrintAgentError(
      'Your browser needs permission to reach the Print Agent. Click the button again and choose "Allow" when the browser asks.',
      'blocked_by_browser',
    );
  }
  return new PrintAgentError(
    'The RevGenAI Print Agent is not running on this computer. Start it from the Start menu (or install it from Settings → Automatic Printing), then try again.',
    'not_running',
  );
}

/** Opens a socket and waits for the agent's hello. Every message is captured from the moment the
 * socket exists, so the hello can't slip past a listener attached too late. */
function openSocket(): Promise<{ ws: WebSocket; hello: AgentHello }> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(AGENT_WS_URL);
    } catch {
      void connectFailureError().then(reject);
      return;
    }
    let settled = false;
    let opened = false;
    const finish = (outcome: { hello: AgentHello } | { error: PrintAgentError }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if ('hello' in outcome) {
        resolve({ ws, hello: outcome.hello });
      } else {
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // already closed
        }
        reject(outcome.error);
      }
    };
    const timer = setTimeout(() => {
      if (opened) {
        // Connected, but no hello: an agent older than v0.2.0 (it waits silently for auth).
        finish({
          error: new PrintAgentError(
            'The RevGenAI Print Agent on this computer is out of date. Download and install the latest version from Settings → Automatic Printing.',
            'outdated',
          ),
        });
      } else {
        void connectFailureError().then((error) => finish({ error }));
      }
    }, HELLO_TIMEOUT_MS);

    ws.onopen = () => {
      opened = true;
    };
    ws.onerror = () => {
      if (!opened) void connectFailureError().then((error) => finish({ error }));
    };
    ws.onclose = () => {
      if (!settled) {
        // Closed before a hello: the agent refused this page's origin, or it isn't really there.
        void connectFailureError().then((error) => finish({ error }));
      }
    };
    ws.onmessage = (event) => {
      let msg: RpcResponse;
      try {
        msg = JSON.parse(event.data as string) as RpcResponse;
      } catch {
        return;
      }
      if (msg.id === 'hello' && msg.ok && msg.data && typeof msg.data === 'object') {
        const data = msg.data as Partial<AgentHello>;
        finish({
          hello: {
            protocol: typeof data.protocol === 'number' ? data.protocol : 0,
            agentVersion: typeof data.agentVersion === 'string' ? data.agentVersion : 'unknown',
            paired: Boolean(data.paired && data.deviceId),
            deviceId: typeof data.deviceId === 'string' ? data.deviceId : null,
          },
        });
      }
    };
  });
}

/** Maps the backend's session-token refusals to what the cashier should actually do. */
function sessionTokenError(err: unknown): PrintAgentError {
  if (err instanceof ApiError) {
    const message = err.message.toLowerCase();
    if (err.status === 403 && message.includes('revoked')) {
      return new PrintAgentError(`The Print Agent on this computer was removed from your account. ${PAIR_HINT}`, 'revoked');
    }
    if (err.status === 403 || err.status === 404) {
      return new PrintAgentError(
        `The Print Agent on this computer is paired to a different BillIQ account. ${PAIR_HINT}`,
        'paired_elsewhere',
      );
    }
    if (err.status === 400 && message.includes('configured')) {
      return new PrintAgentError(
        'Printing through the RevGenAI Print Agent is not enabled on the server yet. Please contact RevGenAI support.',
        'server_not_configured',
      );
    }
    return new PrintAgentError(err.message, 'request_failed');
  }
  return new PrintAgentError(err instanceof Error ? err.message : 'Could not authorize the Print Agent.', 'request_failed');
}

function authFailureError(msg: RpcResponse): PrintAgentError {
  switch (msg.code) {
    case 'not_paired':
      return new PrintAgentError(`The Print Agent on this computer is not paired yet. ${PAIR_HINT}`, 'not_paired');
    case 'tenant':
    case 'device':
      // The agent was re-paired between its hello and our auth — the next attempt picks it up.
      return new PrintAgentError('The Print Agent was just re-paired. Please try again.', 'auth_failed');
    case 'no_key':
      return new PrintAgentError(
        'The Print Agent could not reach RevGenAI to finish setting up. Check this computer\'s internet connection and try again.',
        'auth_failed',
      );
    case 'expired':
    case 'not_yet_valid':
      return new PrintAgentError(
        'The Print Agent rejected the sign-in because this computer\'s clock looks wrong. Check the date and time settings, then try again.',
        'auth_failed',
      );
    default:
      return new PrintAgentError(msg.error ?? 'Authentication with the Print Agent failed.', 'auth_failed');
  }
}

function authenticate(ws: WebSocket, token: string, signature: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) {
      // Closed while we were fetching the session token (agent restarted, say).
      reject(connectionLostError());
      return;
    }
    const timer = setTimeout(() => {
      ws.onmessage = null;
      reject(new PrintAgentError('The Print Agent did not answer the sign-in in time. Please try again.', 'timeout'));
    }, AUTH_TIMEOUT_MS);
    ws.onclose = () => {
      clearTimeout(timer);
      reject(connectionLostError());
    };
    ws.onmessage = (event) => {
      let msg: RpcResponse;
      try {
        msg = JSON.parse(event.data as string) as RpcResponse;
      } catch {
        return;
      }
      if (msg.id !== 'auth') return;
      clearTimeout(timer);
      if (msg.ok) resolve();
      else reject(authFailureError(msg));
    };
    ws.send(JSON.stringify({ id: 'auth', type: 'auth', token, signature }));
  });
}

/** Installs the steady-state handlers on an authenticated socket. Every in-flight request is
 * rejected the moment the socket closes — nothing is ever left waiting forever. */
function adopt(ws: WebSocket): Connection {
  const conn: Connection = { ws, pending: new Map() };
  ws.onmessage = (event) => {
    let msg: RpcResponse;
    try {
      msg = JSON.parse(event.data as string) as RpcResponse;
    } catch {
      return;
    }
    const handler = conn.pending.get(msg.id);
    if (handler) {
      conn.pending.delete(msg.id);
      handler.resolve(msg);
    }
  };
  ws.onerror = () => {
    // A 'close' event always follows — handled there.
  };
  ws.onclose = () => {
    if (connection === conn) connection = null;
    const pending = [...conn.pending.values()];
    conn.pending.clear();
    for (const p of pending) p.reject(connectionLostError());
  };
  return conn;
}

async function doConnect(): Promise<void> {
  const { ws, hello } = await openSocket();
  try {
    if (!hello.paired || !hello.deviceId) {
      clearPairedDevice();
      throw new PrintAgentError(`The Print Agent on this computer is not paired yet. ${PAIR_HINT}`, 'not_paired');
    }
    let token: string;
    let signature: string;
    try {
      ({ token, signature } = await request<{ token: string; signature: string }>('/api/printing/agent/session-token', {
        method: 'POST',
        body: JSON.stringify({ device_id: hello.deviceId }),
      }));
    } catch (err) {
      const mapped = sessionTokenError(err);
      if (needsPairing(mapped)) clearPairedDevice();
      throw mapped;
    }
    await authenticate(ws, token, signature);
    saveDeviceId(hello.deviceId);
    connection = adopt(ws);
  } catch (err) {
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      // already closed
    }
    throw err;
  }
}

async function ensureConnected(): Promise<void> {
  if (connection && connection.ws.readyState === WebSocket.OPEN) return;
  if (!connectingPromise) {
    connectingPromise = doConnect().finally(() => {
      connectingPromise = null;
    });
  }
  await connectingPromise;
}

/** Drops the current authenticated socket (e.g. after re-pairing, so the next call
 * re-authenticates against the agent's new device identity). */
export function disconnect(): void {
  const conn = connection;
  connection = null;
  if (conn) {
    try {
      conn.ws.close();
    } catch {
      // already closed
    }
  }
}

function rpc<T>(type: string, payload: Record<string, unknown>, timeoutMs: number): Promise<T> {
  const conn = connection;
  if (!conn || conn.ws.readyState !== WebSocket.OPEN) return Promise.reject(connectionLostError());
  return new Promise<T>((resolve, reject) => {
    const id = `req-${++msgCounter}`;
    const timer = setTimeout(() => {
      conn.pending.delete(id);
      reject(
        new PrintAgentError('The Print Agent did not respond in time. Check that the printer is on and connected, then try again.', 'timeout'),
      );
    }, timeoutMs);
    conn.pending.set(id, {
      resolve: (msg) => {
        clearTimeout(timer);
        if (msg.ok) resolve(msg.data as T);
        else reject(new PrintAgentError(msg.error ?? 'Print Agent request failed.', 'request_failed'));
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    try {
      conn.ws.send(JSON.stringify({ id, type, ...payload }));
    } catch {
      conn.pending.delete(id);
      clearTimeout(timer);
      reject(connectionLostError());
    }
  });
}

export async function connect(): Promise<void> {
  await ensureConnected();
}

/** Resolves true/false rather than throwing — mirrors qzTray.ts's isAvailable. */
export async function isAvailable(): Promise<boolean> {
  try {
    await connect();
    return true;
  } catch {
    return false;
  }
}

/** Checks whether the agent is running and reachable from this page, and what it's paired as —
 * without needing it to be paired to this account. Throws a PrintAgentError if unreachable. */
export async function probeAgent(): Promise<AgentHello> {
  const { ws, hello } = await openSocket();
  ws.onclose = null;
  ws.close();
  return hello;
}

/** After the pairing page was opened, waits until the agent reports a new pairing (a device id
 * different from `previousDeviceId`), then authenticates with it — which also proves the pairing
 * belongs to *this* account, since the backend only issues a token for its own tenant's device. */
export async function waitForPairing(previousDeviceId: string | null, timeoutMs = 180_000, pollMs = 2000): Promise<string> {
  const start = Date.now();
  let lastError: unknown = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const hello = await probeAgent();
      lastError = null;
      if (hello.paired && hello.deviceId && hello.deviceId !== previousDeviceId) {
        disconnect();
        await connect();
        return hello.deviceId;
      }
    } catch (err) {
      if (err instanceof PrintAgentError && (err.code === 'outdated' || err.code === 'server_not_configured' || err.code === 'paired_elsewhere')) {
        throw err;
      }
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  if (lastError instanceof PrintAgentError) throw lastError;
  throw new PrintAgentError(
    'Timed out waiting for pairing. Make sure you clicked Pair in the RevGenAI Print Agent window that opened.',
    'timeout',
  );
}

export interface AgentPrinterInfo {
  printerId: string;
  name: string;
  brand: string;
  model: string;
  connectionType: string;
  paperWidth: string;
  status: string;
  role: string;
}

export async function listPrinters(): Promise<AgentPrinterInfo[]> {
  await ensureConnected();
  return rpc<AgentPrinterInfo[]>('getPrinters', {}, LIST_PRINTERS_TIMEOUT_MS);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      const commaIndex = result.indexOf(',');
      resolve(commaIndex === -1 ? result : result.slice(commaIndex + 1));
    };
    reader.onerror = () => reject(reader.error ?? new PrintAgentError('Could not read PDF for printing.'));
    reader.readAsDataURL(blob);
  });
}

/** Sends the receipt's business/customer/item data as-is — the agent renders it to ESC/POS itself
 * using the same rendering logic as `lib/printing/escpos.ts` (ported byte-for-byte, see
 * `print-agent/src/renderer/escpos.ts`), so BillIQ never needs to know which printer protocol is
 * actually in use on the other end. */
export async function printThermal(
  printerId: string,
  business: ReceiptBusinessInfo,
  data: ReceiptData,
  paperSize: ThermalPaperSize,
): Promise<void> {
  if (!printerId) throw new PrintAgentError('No printer is configured for automatic printing.');
  await ensureConnected();
  await rpc(
    'print',
    { printJobId: crypto.randomUUID(), printerId, document: { type: 'tax_invoice', paperWidth: paperSize, receipt: { business, data } } },
    PRINT_TIMEOUT_MS,
  );
}

/** Prints an already-rendered PDF (the Invoice Designer's own output, same as `qzTray.printPdf`)
 * via the printer's OS driver, for A5/A4/Letter/Legal. */
export async function printPdf(printerId: string, pdf: Blob): Promise<void> {
  if (!printerId) throw new PrintAgentError('No printer is configured for automatic printing.');
  await ensureConnected();
  const pdfBase64 = await blobToBase64(pdf);
  await rpc(
    'print',
    { printJobId: crypto.randomUUID(), printerId, document: { type: 'tax_invoice', paperWidth: 'A4', pdfBase64 } },
    PRINT_TIMEOUT_MS,
  );
}

/** A standalone printer/connectivity check — no invoice/amount data of any kind (the agent builds
 * the same test page as `escpos.ts`'s `buildTestPrintCommands`). */
export async function testPrint(printerId: string, paperWidth: string): Promise<void> {
  if (!printerId) throw new PrintAgentError('No printer is configured for automatic printing.');
  await ensureConnected();
  await rpc('print', { printJobId: crypto.randomUUID(), printerId, document: { type: 'test_print', paperWidth } }, PRINT_TIMEOUT_MS);
}

/** Sends a kitchen ticket. Like `printThermal`, the agent renders it — `print-agent`'s
 * `renderer/escpos.ts::buildKotCommands` is the same code as this app's, so the ticket is
 * byte-identical whichever transport a till happens to use. */
export async function printKot(printerId: string, kot: KotTicketData, paperSize: ThermalPaperSize): Promise<void> {
  if (!printerId) throw new PrintAgentError('No printer is configured for automatic printing.');
  await ensureConnected();
  await rpc(
    'print',
    { printJobId: crypto.randomUUID(), printerId, document: { type: 'kot', paperWidth: paperSize, kot } },
    PRINT_TIMEOUT_MS,
  );
}
