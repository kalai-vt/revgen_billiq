/** Small local HTTP surface for the two things a person (not the browser SDK) needs to do
 * directly against the agent: enter a pairing code, and fire a test print (spec §15's "Test
 * Print" action). Deliberately a *separate* port from the WS API — this is the one place in the
 * agent that accepts a request with no session token, since pairing is how auth material gets
 * established in the first place.
 *
 * Bound to 127.0.0.1, but "only reachable from this machine" still includes every website open in
 * this machine's browser, so every request is checked:
 *   - Host header must be this agent's own 127.0.0.1/localhost address (blocks DNS rebinding);
 *   - POSTs must come from this page itself: same-origin Origin / Sec-Fetch-Site, plus a
 *     per-process CSRF token embedded in the forms (blocks a random site auto-submitting a form
 *     that re-pairs this till to someone else's account, or spams test prints);
 *   - only the dedicated confirmation control may be framed, by a trusted BillIQ origin;
 *   - everything interpolated into HTML is escaped (printer names and error text are external).
 * Confirmation always takes place on the agent's origin, including inside the BillIQ dialog. */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AgentConfig } from './config.js';
import { AGENT_VERSION } from './config.js';
import { pairDevice, PairingError } from './pairing.js';
import type { PrinterRegistry } from './registry.js';
import type { PaperWidth } from './types.js';
import { logger } from './log.js';

const MAX_BODY_BYTES = 16 * 1024;

class BodyTooLargeError extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BodyTooLargeError());
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

export function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function html(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RevGenAI Print Agent</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1c2420}
input,select{font-size:1.1rem;padding:.5rem;width:100%;box-sizing:border-box}button{font-size:1rem;padding:.5rem 1rem;margin-top:.75rem}
.muted{color:#5b6660;font-size:.875rem}code{word-break:break-all}</style>
</head><body>${body}</body></html>`;
}

const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  // no-referrer makes Chromium send Origin: null on our own form POSTs.
  'Referrer-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

function respond(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
  res.end(body);
}

// Keep the code out of URLs and the CSRF token inside this origin. A message can
// populate the control, but only a click in this document can submit it.
function confirmationPage(res: ServerResponse, parentOrigin: string, csrf: string): void {
  const nonce = randomBytes(18).toString('base64');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors ${parentOrigin}; base-uri 'none'; form-action 'none'`,
  });
  res.end(`<!doctype html><html><head><meta charset="utf-8">
<style nonce="${nonce}">
body{margin:0}button{width:100%;height:36px;border:0;border-radius:8px;background:#6c47ff;color:white;font:500 14px system-ui;cursor:pointer}
button:focus-visible{outline:2px solid white;outline-offset:-4px}button:disabled{opacity:.65;cursor:default}
@media(prefers-color-scheme:dark){button{background:#b3a3ff;color:#18152a}}
</style></head><body><button disabled>Pair this computer</button>
<script nonce="${nonce}">
const trusted = ${JSON.stringify(parentOrigin)};
const button = document.querySelector('button');
const notify = (type, message) => parent.postMessage({type, message}, trusted);
let code;
addEventListener('message', event => {
  if (event.origin !== trusted || event.source !== parent || parent === window || code) return;
  if (event.data?.type !== 'billiq:pair' || !/^[0-9]{6}$/.test(event.data.code)) return;
  code = event.data.code;
  button.disabled = false;
  notify('agent:ready');
});
button.onclick = async () => {
  if (button.disabled || !code) return;
  button.disabled = true;
  button.textContent = 'Connecting...';
  notify('agent:pairing');
  try {
    const result = await fetch('/pair', {
      method: 'POST', headers: {Accept:'application/json'},
      body: new URLSearchParams({csrf: '${csrf}', pairingCode: code})
    });
    const {message} = await result.json();
    notify(result.ok ? 'agent:paired' : 'agent:error', message);
  } catch {
    notify('agent:error', 'Lost contact with the Print Agent. Check that it is running and try again.');
  }
};
</script></body></html>`);
}

export interface AdminHttpDeps {
  config: AgentConfig;
  registry: PrinterRegistry;
  /** The port this server listens on — needed to validate Host/Origin headers. */
  port: number;
  onPaired?: (deviceId: string) => void;
}

const PAPER_WIDTHS: PaperWidth[] = ['58mm', '80mm', 'A4', 'A5'];

export function createAdminHttpServer(deps: AdminHttpDeps) {
  const csrfToken = randomBytes(32).toString('hex');
  const allowedHosts = new Set([`127.0.0.1:${deps.port}`, `localhost:${deps.port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${deps.port}`, `http://localhost:${deps.port}`]);

  function hostAllowed(req: IncomingMessage): boolean {
    return allowedHosts.has((req.headers.host ?? '').toLowerCase());
  }

  /** True only for a form submitted from one of this server's own pages. */
  function isSameOriginPost(req: IncomingMessage, params: URLSearchParams): boolean {
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin.toLowerCase())) return false;
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
    const supplied = Buffer.from(params.get('csrf') ?? '');
    const expected = Buffer.from(csrfToken);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }

  const csrfField = `<input type="hidden" name="csrf" value="${csrfToken}">`;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!hostAllowed(req)) {
      respond(res, 403, html('<h1>Forbidden</h1>'));
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const { config } = deps;

    if (url.pathname === '/pair/confirm' && req.method === 'GET') {
      const origin = url.searchParams.get('parent') ?? '';
      // Only exact app origins, never a wildcard or an arbitrary configured WS client.
      const billingOrigins = ['https://billiq.revgenai.in', 'https://app.revgenai.in',
        'http://127.0.0.1:5173', 'http://localhost:5173'];
      if (!billingOrigins.includes(origin) || !config.allowedOrigins.includes(origin)) {
        respond(res, 403, html('<h1>Forbidden</h1>'));
        return;
      }
      confirmationPage(res, origin, csrfToken);
      return;
    }

    if (url.pathname === '/' && req.method === 'GET') {
      const paired = Boolean(config.deviceId);
      respond(
        res,
        200,
        html(`<h1>RevGenAI Print Agent</h1>
<p>Status: <strong>${paired ? 'Paired ✓' : 'Not paired'}</strong></p>
${paired ? `<p class="muted">Device ID: <code>${escapeHtml(config.deviceId)}</code></p>` : ''}
<p class="muted">Version ${escapeHtml(AGENT_VERSION)} · Server: <code>${escapeHtml(config.backendUrl)}</code></p>
<p><a href="/pair">${paired ? 'Pair again / switch account' : 'Enter a pairing code'}</a></p>
<p><a href="/test-print">Run a test print</a></p>`),
      );
      return;
    }

    if (url.pathname === '/pair' && req.method === 'GET') {
      const rawCode = url.searchParams.get('code') ?? '';
      const prefill = /^\d{0,6}$/.test(rawCode) ? rawCode : '';
      respond(
        res,
        200,
        html(`<h1>Pair this computer</h1>
<p>Enter the pairing code shown in BillIQ &gt; Settings &gt; Automatic Printing, then click Pair.</p>
${config.deviceId ? '<p class="muted">This computer is already paired — pairing again switches it to the account that generated this code.</p>' : ''}
<form method="POST" action="/pair">${csrfField}<input name="pairingCode" inputmode="numeric" pattern="\\d{6}" maxlength="6" autofocus placeholder="123456" value="${escapeHtml(prefill)}"><button type="submit">Pair</button></form>`),
      );
      return;
    }

    if (url.pathname === '/pair' && req.method === 'POST') {
      const reply = (status: number, message: string, page: string) => {
        if (req.headers.accept !== 'application/json') return respond(res, status, page);
        res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message }));
      };
      const params = new URLSearchParams(await readBody(req));
      if (!isSameOriginPost(req, params)) {
        logger.warn('[print-agent] Refused a pairing request that did not come from the agent\'s own page.');
        reply(403, 'Pairing expired. Please try again.', html('<h1>Request refused</h1><p>Open the Print Agent page and try again.</p><p><a href="/pair">Pair this computer</a></p>'));
        return;
      }
      try {
        const result = await pairDevice(config, params.get('pairingCode') ?? '');
        deps.onPaired?.(result.deviceId);
        reply(
          200, 'Paired',
          html(`<h1>Device Trusted ✓</h1><p>This computer is now paired. You can close this tab and return to BillIQ.</p>
<p class="muted">Device ID: <code>${escapeHtml(result.deviceId)}</code></p><p><a href="/">Back</a></p>`),
        );
      } catch (err) {
        // Always log the real cause (spec §24); the page only ever shows the safe PairingError text.
        logger.error('[print-agent] Pairing failed:', err);
        const message = err instanceof PairingError ? err.message : 'Pairing failed.';
        reply(400, message, html(`<h1>Pairing failed</h1><p>${escapeHtml(message)}</p><p><a href="/pair">Try again</a></p>`));
      }
      return;
    }

    if (url.pathname === '/test-print' && req.method === 'GET') {
      const printers = await deps.registry.discover();
      // Paper size is a free choice, not trusted from discovery: `Get-Printer` (the OS adapter's
      // only source of printer info) can't tell a 58mm/80mm thermal printer apart from an A4 one,
      // so without this selector an OS-installed thermal printer could only be tested via the PDF
      // path instead of the raw ESC/POS path it will actually use for receipts.
      respond(
        res,
        200,
        html(`<h1>Test Print</h1>
${printers.length === 0 ? '<p>No printers were found on this computer.</p>' : ''}
<form method="POST" action="/test-print">${csrfField}
<label>Printer<br><select name="printerId">${printers
          .map((p) => `<option value="${escapeHtml(p.printerId)}">${escapeHtml(p.name)} (${escapeHtml(p.connectionType)})</option>`)
          .join('')}</select></label><br><br>
<label>Paper size<br><select name="paperWidth">${PAPER_WIDTHS.map((w) => `<option value="${w}"${w === '80mm' ? ' selected' : ''}>${w}</option>`).join('')}</select></label><br>
<button type="submit"${printers.length === 0 ? ' disabled' : ''}>Print</button></form>
<p><a href="/">Back</a></p>`),
      );
      return;
    }

    if (url.pathname === '/test-print' && req.method === 'POST') {
      const params = new URLSearchParams(await readBody(req));
      if (!isSameOriginPost(req, params)) {
        respond(res, 403, html('<h1>Request refused</h1><p><a href="/test-print">Back</a></p>'));
        return;
      }
      const printerId = params.get('printerId') ?? '';
      const requested = params.get('paperWidth') as PaperWidth | null;
      const paperWidth: PaperWidth = requested && PAPER_WIDTHS.includes(requested) ? requested : '80mm';
      try {
        const adapter = await deps.registry.forPrinter(printerId);
        await adapter.print(printerId, { type: 'test_print', paperWidth }, await adapter.getCapabilities(printerId));
        respond(res, 200, html('<h1>Printer connection successful</h1><p><a href="/">Back</a></p>'));
      } catch (err) {
        logger.error('[print-agent] Test print from the agent page failed:', err);
        respond(
          res,
          400,
          html(`<h1>Printing failed. Retry?</h1><p>${escapeHtml(err instanceof Error ? err.message : '')}</p><p><a href="/test-print">Back</a></p>`),
        );
      }
      return;
    }

    res.writeHead(404, SECURITY_HEADERS);
    res.end();
  }

  return createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (err instanceof BodyTooLargeError) {
        if (!res.headersSent) respond(res, 413, html('<h1>Request too large</h1>'));
        return;
      }
      logger.error('[print-agent] Admin page error:', err);
      if (!res.headersSent) respond(res, 500, html('<h1>Something went wrong</h1><p><a href="/">Back</a></p>'));
    });
  });
}
