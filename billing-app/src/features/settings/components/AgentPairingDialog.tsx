import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import * as agent from '@/lib/printing/printAgentClient';

type Pairing = { code: string; previousId: string | null; expires: number };
type State =
  | { step: 'closed' | 'checking' | 'verifying' }
  | { step: 'loading' | 'ready' | 'pairing'; pairing: Pairing }
  | { step: 'error'; message: string };

export function AgentPairingDialog({ onConnected }: { onConnected: () => void }) {
  const [state, setState] = useState<State>({ step: 'closed' });
  const frame = useRef<HTMLIFrameElement>(null);
  const attempt = useRef(0);
  const pairing = 'pairing' in state ? state.pairing : null;
  const busy = state.step === 'pairing' || state.step === 'verifying';

  function close() {
    attempt.current++;
    setState({ step: 'closed' });
  }

  function fail(error: unknown) {
    setState({ step: 'error', message: error instanceof Error ? error.message : 'Could not connect to the Print Agent.' });
  }

  async function start() {
    const current = ++attempt.current;
    setState({ step: 'checking' });
    try {
      const hello = await agent.probeAgent();
      if (current !== attempt.current) return;
      if (hello.paired) {
        // A fresh browser may have no local hint even though this till is already paired.
        try {
          await agent.connect();
          if (current === attempt.current) {
            close();
            onConnected();
          }
          return;
        } catch (error) {
          if (current !== attempt.current) return;
          if (!agent.needsPairing(error)) throw error;
        }
      }
      if (!hello.embeddedPairing) {
        throw new Error('Update the RevGenAI Print Agent to version 0.3.1 or later, then try again.');
      }
      const { code, expiresAt } = await agent.requestPairingCode();
      if (current !== attempt.current) return;
      setState({ step: 'loading', pairing: { code, previousId: hello.deviceId, expires: agent.parseUtcTimestamp(expiresAt) } });
    } catch (error) {
      if (current === attempt.current) fail(error);
    }
  }

  useEffect(() => () => { attempt.current++; }, []);

  useLayoutEffect(() => {
    if (!pairing) return;
    const active = pairing;
    const current = attempt.current;
    let timeout = 60000;
    let message = 'Pairing timed out. Check the Print Agent and try again.';
    if (state.step === 'loading') {
      timeout = 12000;
      message = 'The confirmation button could not load. Allow local network access for BillIQ in your browser and try again.';
    } else if (state.step === 'ready') {
      timeout = Math.max(0, active.expires - Date.now());
      message = 'The pairing code expired. Try again for a fresh code.';
    }
    const timer = window.setTimeout(() => fail(new Error(message)), timeout);

    function receive(event: MessageEvent) {
      if (event.origin !== agent.AGENT_ADMIN_URL || !frame.current || event.source !== frame.current.contentWindow) return;
      const type = event.data?.type;
      if (type === 'agent:ready' && state.step === 'loading') setState({ step: 'ready', pairing: active });
      if (type === 'agent:pairing' && state.step === 'ready') setState({ step: 'pairing', pairing: active });
      if (type === 'agent:error') fail(new Error(event.data.message || 'Pairing failed. Please try again.'));
      if (type !== 'agent:paired') return;
      // The local confirmation alone cannot prove that this account owns the device.
      setState({ step: 'verifying' });
      void agent.waitForPairing(active.previousId, 10000, 500).then(() => {
        if (attempt.current !== current) return;
        close();
        onConnected();
      }).catch((error) => {
        if (attempt.current === current) fail(error);
      });
    }
    window.addEventListener('message', receive);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
  }, [pairing, state.step, onConnected]);

  return (
    <>
      <Button type="button" onClick={start}>Connect Print Agent</Button>
      <Dialog open={state.step !== 'closed'} onOpenChange={(open) => { if (!open && !busy) close(); }}>
        <DialogContent showCloseButton={!busy} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Printer className="size-5 text-primary" />Connect Print Agent</DialogTitle>
            <DialogDescription>
              {pairing?.previousId
                ? 'This computer is already paired. Pairing again replaces its current account with this BillIQ account.'
                : 'Pair this computer with your BillIQ account to print directly from this till.'}
            </DialogDescription>
          </DialogHeader>
          {state.step === 'error' && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{state.message}</p>}
          {pairing && (
            <div className="rounded-lg border bg-muted/40 p-4 text-center">
              <p className="text-xs font-medium text-muted-foreground">One-time pairing code</p>
              <p className="mt-1 font-mono text-2xl font-semibold tracking-[0.25em]">{pairing.code}</p>
              <p className="mt-1 text-xs text-muted-foreground">The code is filled in automatically. Keep it private.</p>
            </div>
          )}
          {(state.step === 'checking' || busy) && (
            <p role="status" className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {state.step === 'checking' ? 'Checking this computer...' : 'Verifying connection...'}
            </p>
          )}
          <DialogFooter className="items-center sm:flex-row">
            {!busy && <Button variant="outline" className="w-full sm:w-auto" type="button" onClick={close}>Cancel</Button>}
            {state.step === 'error' && <Button type="button" className="w-full sm:w-auto" onClick={start}>Try again</Button>}
            {pairing && (
              <iframe
                title="Pair this computer"
                ref={frame}
                className="h-9 w-full border-0 sm:w-48"
                src={agent.AGENT_ADMIN_URL + '/pair/confirm?parent=' + encodeURIComponent(window.location.origin)}
                referrerPolicy="no-referrer"
                onLoad={() => frame.current?.contentWindow?.postMessage({ type: 'billiq:pair', code: pairing.code }, agent.AGENT_ADMIN_URL)}
              />
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
