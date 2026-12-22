import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as agent from '@/lib/printing/printAgentClient';
import { AgentPairingDialog } from './AgentPairingDialog';

vi.mock('@/lib/printing/printAgentClient', () => ({
  AGENT_ADMIN_URL: 'http://127.0.0.1:47812',
  probeAgent: vi.fn(),
  requestPairingCode: vi.fn(),
  parseUtcTimestamp: Date.parse,
  waitForPairing: vi.fn(),
  connect: vi.fn(),
}));

const hello = { agentVersion: '0.3.1', protocol: 2, deviceId: null, paired: false, embeddedPairing: true };
const onConnected = vi.fn();

async function open() {
  const user = userEvent.setup();
  render(<AgentPairingDialog onConnected={onConnected} />);
  await user.click(screen.getByRole('button', { name: 'Connect Print Agent' }));
  return user;
}

describe('Print Agent pairing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(agent.probeAgent).mockResolvedValue(hello);
    vi.mocked(agent.requestPairingCode).mockResolvedValue({ code: '123456', expiresAt: new Date(Date.now() + 300000).toISOString() });
    vi.mocked(agent.waitForPairing).mockResolvedValue('new-device');
  });

  afterEach(() => {
    expect(window.open).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('pairs inside BillIQ and verifies the new identity before reporting success', async () => {
    await open();
    const frame = await screen.findByTitle('Pair this computer') as HTMLIFrameElement;
    expect(frame.src).not.toContain('123456');
    expect(screen.getByRole('dialog')).toHaveTextContent('123456');
    function notify(origin: string, source: Window | null, type: string) {
      act(() => { window.dispatchEvent(new MessageEvent('message', { source, origin, data: { type } })); });
    }
    notify('https://example.org', frame.contentWindow, 'agent:paired');
    notify(agent.AGENT_ADMIN_URL, window, 'agent:paired');
    expect(agent.waitForPairing).not.toHaveBeenCalled();
    notify(agent.AGENT_ADMIN_URL, frame.contentWindow, 'agent:ready');
    notify(agent.AGENT_ADMIN_URL, frame.contentWindow, 'agent:pairing');
    notify(agent.AGENT_ADMIN_URL, frame.contentWindow, 'agent:paired');
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
    expect(agent.waitForPairing).toHaveBeenCalledOnce();
  });

  it('cancels without submitting or verifying', async () => {
    const user = await open();
    await screen.findByTitle('Pair this computer');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(agent.waitForPairing).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('offers an in-dialog retry for older agents without generating a code', async () => {
    vi.mocked(agent.probeAgent).mockResolvedValueOnce({ ...hello, embeddedPairing: false });
    const user = await open();
    expect(await screen.findByRole('alert')).toHaveTextContent('0.3.1');
    expect(agent.requestPairingCode).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTitle('Pair this computer');
  });

  it('reuses an authenticated pairing on another browser without replacing it', async () => {
    vi.mocked(agent.probeAgent).mockResolvedValue({ ...hello, paired: true, deviceId: 'existing' });
    await open();
    await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
    expect(agent.connect).toHaveBeenCalledOnce();
    expect(agent.requestPairingCode).not.toHaveBeenCalled();
  });
});
