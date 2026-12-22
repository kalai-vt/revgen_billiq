/** The agent's local WebSocket API (spec §3). Every security requirement from spec §5/§6 is
 * enforced here, in this order, before any print is attempted:
 *
 *   1. Origin allowlist — checked at the WS handshake itself, before a connection is even accepted.
 *   2. Auth — after the agent's `hello` (below), the first message on every connection must be a
 *      valid, unexpired, signature-verified session token minted by the backend for THIS agent's
 *      own paired device (see tokenVerify.ts). No other message type is accepted before auth.
 *   3. Rate limiting — per (origin, device) token bucket.
 *   4. Duplicate/replay protection — the job queue never runs a re-sent printJobId a second time
 *      (spec §12/§26).
 *
 * Connection protocol (v2):
 *   agent → browser   {id:'hello', ok:true, data:{protocol, agentVersion, platform, paired, deviceId}}
 *   browser → backend POST /api/printing/agent/session-token {device_id}  (proves the logged-in
 *                     user's tenant owns that device, and that it isn't revoked)
 *   browser → agent   {id:'auth', type:'auth', token, signature}
 * The hello is what lets any browser on this computer use the agent without its own pairing step
 * (a second Chrome profile, Edge, a reinstalled browser), while auth stays bound to this agent's
 * own device id — so revoking the device in BillIQ really does cut this agent off, and a browser
 * logged into a different tenant can't use it (the backend refuses that tenant a token for it).
 *
 * Pairing itself does NOT go through this socket — see adminHttp.ts (a browser page has no way to
 * prove it's the legitimate owner of a pairing code; routing pairing through an unauthenticated WS
 * message would let any allowed-origin page silently re-pair the agent).
 */

import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { AgentConfig } from './config.js';
import { AGENT_VERSION, detectPlatform } from './config.js';
import { verifySessionToken, TokenVerificationError, type VerifiedSession } from './tokenVerify.js';
import { PrinterRegistry, UnknownPrinterError } from './registry.js';
import { PrintJobQueue } from './queue.js';
import { TokenBucket } from './rateLimit.js';
import type { PrintDocument, PrintJobRequest } from './types.js';
import { logger } from './log.js';

export const PROTOCOL_VERSION = 2;

interface RpcRequest {
  id: string;
  type: 'auth' | 'getPrinters' | 'getStatus' | 'print' | 'testPrint' | 'cancel';
  [key: string]: unknown;
}

interface RpcResponse {
  id: string;
  ok: boolean;
  data?: unknown;
  error?: string;
  /** Machine-readable failure reason for auth errors, so the browser can tell "pair again" apart
   * from "try again" without parsing English. */
  code?: string;
}

interface ConnectionState {
  authenticated: boolean;
  tenantId?: string;
  deviceId?: string;
  userId?: string;
}

export interface ServerDeps {
  config: AgentConfig;
  registry: PrinterRegistry;
  queue: PrintJobQueue;
  /** Re-fetches the verification key + server clock (rate-limited — see pairing.ts's
   * createTokenKeyRefresher). Resolves true if a refresh happened. Optional so tests can omit it. */
  refreshTokenKey?: () => Promise<boolean>;
}

// Covers the browser's backend round-trip for a session token after the hello — including a cold
// serverless start, which runs pending migrations before answering (backend/app/core/migrate.py).
const AUTH_TIMEOUT_MS = 30_000;

class BadRequestError extends Error {}

export function createServer({ config, registry, queue, refreshTokenKey }: ServerDeps): WebSocketServer {
  const rateLimiter = new TokenBucket(30, 0.5); // 30 burst, refills at 1 per 2s (~30/min sustained)
  const printerLocks = new Map<string, Promise<unknown>>();
  const deps: InternalDeps = { config, registry, queue, refreshTokenKey, rateLimiter, printerLocks };

  const wss = new WebSocketServer({
    port: config.port,
    host: '127.0.0.1',
    // A receipt is a few KB and a server-rendered A4 PDF well under 10MB; the ws default (100MB)
    // would let one bad message pin a lot of memory on a shop PC.
    maxPayload: 25 * 1024 * 1024,
    verifyClient: (info: { origin: string; req: IncomingMessage }, callback) => {
      const origin = info.origin;
      if (!origin || !config.allowedOrigins.includes(origin)) {
        logger.warn(`[print-agent] Rejected a connection from unlisted origin: ${origin || '(none)'}`);
        callback(false, 403, 'Origin not authorized');
        return;
      }
      callback(true);
    },
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const origin = req.headers.origin ?? 'unknown';
    const state: ConnectionState = { authenticated: false };

    send(ws, {
      id: 'hello',
      ok: true,
      data: {
        protocol: PROTOCOL_VERSION,
        agentVersion: AGENT_VERSION,
        embeddedPairing: true,
        platform: detectPlatform(),
        paired: Boolean(config.deviceId && config.tenantId),
        deviceId: config.deviceId,
      },
    });

    // Long enough for the browser to fetch a session token from the backend after the hello.
    const authTimer = setTimeout(() => {
      if (!state.authenticated) {
        send(ws, { id: 'auth', ok: false, error: 'Authentication timed out.', code: 'timeout' });
        ws.close(4401, 'auth timeout');
      }
    }, AUTH_TIMEOUT_MS);

    ws.on('message', (raw) => {
      void handleMessage(raw.toString(), origin, ws, state, deps, authTimer).catch((err) => {
        logger.error('[print-agent] Unexpected error handling a message:', err);
      });
    });

    ws.on('close', () => clearTimeout(authTimer));
    ws.on('error', (err) => logger.warn('[print-agent] WebSocket connection error:', err.message));
  });

  return wss;
}

interface InternalDeps extends ServerDeps {
  rateLimiter: TokenBucket;
  printerLocks: Map<string, Promise<unknown>>;
}

function send(ws: WebSocket, response: RpcResponse): void {
  ws.send(JSON.stringify(response));
}

function requestId(value: unknown): string {
  return typeof value === 'string' && value.length <= 200 ? value : 'unknown';
}

async function authenticate(request: RpcRequest, deps: InternalDeps): Promise<VerifiedSession> {
  const { config } = deps;
  if (!config.deviceId || !config.tenantId) {
    throw new TokenVerificationError('This Print Agent is not paired yet.', 'not_paired');
  }
  if (!config.tenantTokenPublicKeyPem && deps.refreshTokenKey) await deps.refreshTokenKey();
  if (!config.tenantTokenPublicKeyPem) {
    throw new TokenVerificationError(
      'This Print Agent has not been able to download its verification key from RevGenAI yet. Check the internet connection and try again.',
      'no_key',
    );
  }
  const serverNow = () => Date.now() + (config.serverClockOffsetMs ?? 0);
  // The client's own `deviceId` field (sent by older browser builds) is deliberately ignored —
  // the only device this agent accepts tokens for is the one it is paired as.
  const verify = () =>
    verifySessionToken(request.token, request.signature, config.tenantTokenPublicKeyPem!, config.deviceId!, serverNow());

  let verified: VerifiedSession;
  try {
    verified = verify();
  } catch (err) {
    // A rotated signing key (bad signature) or a drifting local clock (expired / not yet valid)
    // can both be fixed by re-fetching the key + server clock — try that once, then re-verify.
    const recoverable =
      err instanceof TokenVerificationError && (err.reason === 'signature' || err.reason === 'expired' || err.reason === 'not_yet_valid');
    if (!recoverable || !deps.refreshTokenKey || !(await deps.refreshTokenKey())) throw err;
    verified = verify();
  }
  if (verified.tenantId !== config.tenantId) {
    throw new TokenVerificationError('Token tenant does not match this agent.', 'tenant');
  }
  return verified;
}

async function handleMessage(
  raw: string,
  origin: string,
  ws: WebSocket,
  state: ConnectionState,
  deps: InternalDeps,
  authTimer: NodeJS.Timeout,
): Promise<void> {
  let request: RpcRequest;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    request = parsed as RpcRequest;
  } catch {
    send(ws, { id: 'unknown', ok: false, error: 'Malformed request.' });
    return;
  }
  const id = requestId(request.id);

  if (!state.authenticated) {
    if (request.type !== 'auth') {
      send(ws, { id, ok: false, error: 'Not authenticated.' });
      return;
    }
    try {
      const verified = await authenticate(request, deps);
      state.authenticated = true;
      state.tenantId = verified.tenantId;
      state.deviceId = verified.deviceId;
      state.userId = verified.userId;
      clearTimeout(authTimer);
      send(ws, { id, ok: true, data: { agentVersion: AGENT_VERSION, platform: detectPlatform(), deviceId: verified.deviceId } });
    } catch (err) {
      const reason = err instanceof TokenVerificationError ? err.reason : 'auth_failed';
      logger.warn(`[print-agent] Auth rejected (${reason}) from ${origin}:`, err instanceof Error ? err.message : err);
      send(ws, { id, ok: false, error: err instanceof Error ? err.message : 'Authentication failed.', code: reason });
      ws.close(4401, 'auth failed');
    }
    return;
  }

  // Every authenticated request is rate-limited per (origin, device).
  if (!deps.rateLimiter.consume(`${origin}:${state.deviceId}`)) {
    send(ws, { id, ok: false, error: 'Rate limit exceeded. Slow down.' });
    return;
  }

  try {
    switch (request.type) {
      case 'getPrinters': {
        const printers = await deps.registry.discover();
        send(ws, { id, ok: true, data: printers });
        break;
      }
      case 'getStatus': {
        const printers = await deps.registry.discover();
        send(ws, {
          id,
          ok: true,
          data: { agentVersion: AGENT_VERSION, platform: detectPlatform(), paired: true, deviceId: state.deviceId, printers },
        });
        break;
      }
      case 'print':
      case 'testPrint': {
        const job = parsePrintJob(request);
        const status = await withPrinterLock(deps.printerLocks, job.printerId, () => runPrintJob(deps, job));
        send(ws, { id, ok: true, data: { printJobId: job.printJobId, status } });
        break;
      }
      case 'cancel': {
        const { printerId, printJobId } = request;
        if (typeof printerId !== 'string' || typeof printJobId !== 'string') throw new BadRequestError('Cancel request is missing printerId/printJobId.');
        const adapter = await deps.registry.forPrinter(printerId);
        await adapter.cancel(printerId, printJobId);
        deps.queue.setStatus(printJobId, 'cancelled');
        send(ws, { id, ok: true });
        break;
      }
      default:
        send(ws, { id, ok: false, error: `Unknown request type: ${String(request.type)}` });
    }
  } catch (err) {
    send(ws, { id, ok: false, error: describeError(err) });
  }
}

const PRINT_DOCUMENT_TYPES = new Set(['tax_invoice', 'credit_note', 'provisional_bill', 'kot', 'test_print']);

/** Validates the wire shape up front, so a malformed request gets a clear message instead of a
 * TypeError from deep inside an adapter. */
function parsePrintJob(request: RpcRequest): PrintJobRequest {
  const { printJobId, printerId, document } = request as { printJobId?: unknown; printerId?: unknown; document?: unknown };
  if (typeof printJobId !== 'string' || !printJobId || printJobId.length > 200) {
    throw new BadRequestError('Print request is missing a valid printJobId.');
  }
  if (typeof printerId !== 'string' || !printerId || printerId.length > 500) {
    throw new BadRequestError('No printer was selected for this print.');
  }
  const doc = document as Partial<PrintDocument> | null | undefined;
  if (!doc || typeof doc !== 'object' || typeof doc.type !== 'string' || !PRINT_DOCUMENT_TYPES.has(doc.type) || typeof doc.paperWidth !== 'string') {
    throw new BadRequestError('Print request is missing its document (type/paperWidth).');
  }
  if (doc.pdfBase64 !== undefined && typeof doc.pdfBase64 !== 'string') {
    throw new BadRequestError('Print request has an invalid PDF payload.');
  }
  return { printJobId, printerId, document: doc as PrintDocument };
}

/** Runs `fn` only after every earlier job for the same printer has finished. Two jobs racing for
 * one printer (an auto-print and a cashier's manual reprint, say) would otherwise both try to
 * open the same Bluetooth COM port at once — and one would fail with "port in use". */
function withPrinterLock<T>(locks: Map<string, Promise<unknown>>, printerId: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(printerId) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(printerId, tail);
  void tail.then(() => {
    if (locks.get(printerId) === tail) locks.delete(printerId);
  });
  return run;
}

async function runPrintJob(deps: ServerDeps, job: PrintJobRequest): Promise<string> {
  const { record, isNew } = deps.queue.enqueue(job.printJobId, job.printerId, job.document.type);
  if (!isNew) {
    // Same printJobId seen before — a retry/duplicate network send, never a new physical print.
    // Report the original job's real outcome rather than pretending it completed.
    switch (record.status) {
      case 'completed':
        return 'completed';
      case 'failed':
        throw new Error(record.errorCode ?? 'This print job previously failed.');
      case 'cancelled':
        throw new Error('This print job was cancelled.');
      default:
        return record.status; // still queued/printing — the original attempt is in flight
    }
  }
  deps.queue.setStatus(job.printJobId, 'printing');
  try {
    const adapter = await deps.registry.forPrinter(job.printerId);
    const capabilities = await adapter.getCapabilities(job.printerId);
    await adapter.print(job.printerId, job.document, capabilities);
    deps.queue.setStatus(job.printJobId, 'completed');
    return 'completed';
  } catch (err) {
    // Not describeError(): the caller logs this same error once when it sends the reply.
    deps.queue.setStatus(job.printJobId, 'failed', userMessage(err));
    throw err;
  }
}

function userMessage(err: unknown): string {
  if (err instanceof UnknownPrinterError) return 'Unsupported printer detected.';
  if (err instanceof Error) return err.message;
  return 'Printing failed. Retry?';
}

/** Maps internal errors to the user-facing messages spec §25 specifies verbatim where a direct
 * match exists, falling back to the underlying message otherwise. */
function describeError(err: unknown): string {
  if (err instanceof UnknownPrinterError) {
    // Short, spec-mandated phrasing for the user; the specific printerId goes to the log so
    // "never configured" and "dropped out of a fresh discover()" can be told apart afterwards.
    logger.error(`[print-agent] ${err.message}`);
  } else if (err instanceof Error) {
    logger.error(`[print-agent] Print/RPC error: ${err.message}`);
  } else {
    logger.error('[print-agent] Print/RPC error (non-Error thrown):', err);
  }
  return userMessage(err);
}
