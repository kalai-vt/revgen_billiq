import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-client';
import { parseUtcTimestamp } from '@/lib/printing/printAgentClient';

const requestMock = vi.fn();
const lnaMock = vi.fn(async () => 'unsupported');

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  request: (...args: unknown[]) => requestMock(...args),
}));
vi.mock('@/lib/printing/lna', () => ({ checkLocalNetworkAccess: () => lnaMock() }));

describe('parseUtcTimestamp', () => {
  // Deterministic regardless of the machine's own timezone — uses Date.UTC() to compute the
  // expected instant explicitly, rather than comparing against a local Date, so this test would
  // have caught the real bug (confirmed on a UTC+5:30 machine: pairing looked like it never
  // completed because every timestamp comparison was silently off by ~5.5 hours) on any CI runner,
  // not just a non-UTC one.
  const expectedUtcMs = Date.UTC(2026, 7, 15, 10, 3, 54, 81);

  it('treats a naive timestamp with no timezone designator as UTC (the actual backend response shape)', () => {
    expect(parseUtcTimestamp('2026-08-15T10:03:54.081048')).toBe(expectedUtcMs);
  });

  it('parses a timestamp with an explicit Z suffix identically', () => {
    expect(parseUtcTimestamp('2026-08-15T10:03:54.081Z')).toBe(expectedUtcMs);
  });

  it('respects an explicit numeric offset rather than overriding it', () => {
    // 15:33:54+05:30 is the same instant as 10:03:54Z.
    expect(parseUtcTimestamp('2026-08-15T15:33:54.081+05:30')).toBe(expectedUtcMs);
  });
});

// ---- a scripted stand-in for the local agent's WebSocket ----

type AgentScript = {
  /** What happens when the socket is created. */
  onCreate?: (ws: FakeWebSocket) => void;
  /** Reply to each message the browser sends (return undefined for no reply). */
  onSend?: (ws: FakeWebSocket, msg: Record<string, unknown>) => void;
};

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static script: AgentScript = {};
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  onopen: ((e: unknown) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  sent: Record<string, unknown>[] = [];

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
    // Handlers are attached right after construction — act on the next microtask.
    queueMicrotask(() => FakeWebSocket.script.onCreate?.(this));
  }

  send(data: string): void {
    const msg = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(msg);
    queueMicrotask(() => FakeWebSocket.script.onSend?.(this, msg));
  }

  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({});
  }

  // test helpers
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({});
  }
  receive(msg: unknown): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  fail(): void {
    this.onerror?.({});
    this.close();
  }
}

const DEVICE_ID = 'agent-device-1';

function helloFor(deviceId: string | null) {
  return { id: 'hello', ok: true, data: { protocol: 2, agentVersion: '0.2.0', platform: 'windows', paired: Boolean(deviceId), deviceId } };
}

/** A healthy, paired agent that accepts auth and answers RPCs. */
function healthyAgent(extra: Partial<AgentScript> = {}): AgentScript {
  return {
    onCreate: (ws) => {
      ws.open();
      ws.receive(helloFor(DEVICE_ID));
    },
    onSend: (ws, msg) => {
      if (msg.type === 'auth') ws.receive({ id: 'auth', ok: true, data: {} });
      else if (msg.type === 'getPrinters') ws.receive({ id: msg.id, ok: true, data: [{ printerId: 'os:Receipt', name: 'Receipt' }] });
      else if (msg.type === 'print') ws.receive({ id: msg.id, ok: true, data: { status: 'completed' } });
    },
    ...extra,
  };
}

async function loadClient() {
  vi.resetModules();
  return import('@/lib/printing/printAgentClient');
}

describe('printAgentClient', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    FakeWebSocket.script = {};
    vi.stubGlobal('WebSocket', FakeWebSocket);
    requestMock.mockReset();
    requestMock.mockResolvedValue({ token: 'tok', signature: 'sig' });
    lnaMock.mockReset();
    lnaMock.mockResolvedValue('unsupported');
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses the device id from the agent\'s hello for the session token — no per-browser pairing needed', async () => {
    FakeWebSocket.script = healthyAgent();
    const client = await loadClient();
    const printers = await client.listPrinters();
    expect(printers).toHaveLength(1);
    expect(requestMock).toHaveBeenCalledWith(
      '/api/printing/agent/session-token',
      expect.objectContaining({ body: JSON.stringify({ device_id: DEVICE_ID }) }),
    );
    expect(FakeWebSocket.instances[0].sent[0]).toMatchObject({ type: 'auth', token: 'tok', signature: 'sig' });
    expect(client.getPairedDeviceId()).toBe(DEVICE_ID);
  });

  it('reuses one authenticated socket across calls', async () => {
    FakeWebSocket.script = healthyAgent();
    const client = await loadClient();
    await client.listPrinters();
    await client.testPrint('os:Receipt', '80mm');
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('reports "not running" when nothing is listening', async () => {
    FakeWebSocket.script = { onCreate: (ws) => ws.fail() };
    const client = await loadClient();
    await expect(client.listPrinters()).rejects.toMatchObject({ code: 'not_running' });
  });

  it('reports a browser Local Network Access block distinctly from "not running"', async () => {
    lnaMock.mockResolvedValue('denied');
    FakeWebSocket.script = { onCreate: (ws) => ws.fail() };
    const client = await loadClient();
    await expect(client.listPrinters()).rejects.toMatchObject({ code: 'blocked_by_browser' });
  });

  it('reports an out-of-date agent (connects but never says hello)', async () => {
    vi.useFakeTimers();
    FakeWebSocket.script = { onCreate: (ws) => ws.open() };
    const client = await loadClient();
    const result = client.listPrinters().catch((err) => err);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(await result).toMatchObject({ code: 'outdated' });
  });

  it('says "not paired" without asking the backend for a token when the agent is unpaired', async () => {
    FakeWebSocket.script = {
      onCreate: (ws) => {
        ws.open();
        ws.receive(helloFor(null));
      },
    };
    const client = await loadClient();
    await expect(client.listPrinters()).rejects.toMatchObject({ code: 'not_paired' });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(403, 'Device belongs to a different tenant.'), 'paired_elsewhere'],
    [new ApiError(404, 'Device not found.'), 'paired_elsewhere'],
    [new ApiError(403, 'This device has been revoked.'), 'revoked'],
    [new ApiError(400, "Print Agent session-token signing isn't configured for this deployment."), 'server_not_configured'],
  ])('maps a session-token refusal (%s) to an actionable code (%s)', async (apiError, code) => {
    FakeWebSocket.script = healthyAgent();
    requestMock.mockRejectedValue(apiError);
    const client = await loadClient();
    const err = await client.listPrinters().catch((e) => e);
    expect(err).toMatchObject({ code });
    expect(client.needsPairing(err)).toBe(code !== 'server_not_configured');
  });

  it('rejects an in-flight print when the agent connection drops — it never hangs', async () => {
    FakeWebSocket.script = healthyAgent({
      onSend: (ws, msg) => {
        if (msg.type === 'auth') ws.receive({ id: 'auth', ok: true });
        else if (msg.type === 'print') ws.close(); // agent dies mid-print
      },
    });
    const client = await loadClient();
    await expect(client.testPrint('os:Receipt', '80mm')).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('times out a request the agent never answers', async () => {
    vi.useFakeTimers();
    FakeWebSocket.script = healthyAgent({
      onSend: (ws, msg) => {
        if (msg.type === 'auth') ws.receive({ id: 'auth', ok: true });
        // getPrinters: silence
      },
    });
    const client = await loadClient();
    const result = client.listPrinters().catch((err) => err);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await result).toMatchObject({ code: 'timeout' });
  });

  it('reconnects with a fresh socket after the previous one closed', async () => {
    FakeWebSocket.script = healthyAgent();
    const client = await loadClient();
    await client.listPrinters();
    FakeWebSocket.instances[0].close();
    await client.listPrinters();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('maps the agent refusing auth because it is unpaired to not_paired', async () => {
    FakeWebSocket.script = healthyAgent({
      onSend: (ws, msg) => {
        if (msg.type === 'auth') ws.receive({ id: 'auth', ok: false, error: 'This Print Agent is not paired yet.', code: 'not_paired' });
      },
    });
    const client = await loadClient();
    await expect(client.listPrinters()).rejects.toMatchObject({ code: 'not_paired' });
  });

  it('waitForPairing resolves once the agent reports a new device id, and authenticates with it', async () => {
    let paired = false;
    FakeWebSocket.script = {
      onCreate: (ws) => {
        ws.open();
        ws.receive(helloFor(paired ? 'new-device' : 'old-device'));
      },
      onSend: (ws, msg) => {
        if (msg.type === 'auth') ws.receive({ id: 'auth', ok: true });
      },
    };
    const client = await loadClient();
    setTimeout(() => {
      paired = true;
    }, 30);
    await expect(client.waitForPairing('old-device', 5_000, 20)).resolves.toBe('new-device');
    expect(requestMock).toHaveBeenCalledWith(
      '/api/printing/agent/session-token',
      expect.objectContaining({ body: JSON.stringify({ device_id: 'new-device' }) }),
    );
  });
});
