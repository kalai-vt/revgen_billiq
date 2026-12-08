/** Entry point — wires config, the printer adapters, the job queue, the WS API, the local admin
 * HTTP pairing/test-print page, and (best-effort) the tray icon into one running process. Run
 * directly with `npm run dev` for local development (passes `--dev`: local backend + localhost
 * origins), or via `npm run build && node dist/index.js` otherwise — the installed release (see
 * `release/`) launches this exact same file through a bundled portable Node runtime, without
 * `--dev`, so a customer machine always talks to production. */

import { loadConfig, saveConfig, jobQueuePath, isDevMode, AGENT_VERSION } from './config.js';
import { PrintJobQueue } from './queue.js';
import { PrinterRegistry } from './registry.js';
import { NetworkAdapter } from './adapters/NetworkAdapter.js';
import { OsPrinterAdapter } from './adapters/OsPrinterAdapter.js';
import { UsbEscPosAdapter } from './adapters/UsbEscPosAdapter.js';
import { BluetoothSerialAdapter } from './adapters/BluetoothSerialAdapter.js';
import { createServer } from './server.js';
import { createAdminHttpServer } from './adminHttp.js';
import { startTray } from './tray.js';
import { createTokenKeyRefresher, refreshTokenPublicKey } from './pairing.js';
import { logger } from './log.js';

const ADMIN_PORT_OFFSET = 1;

// A background service with a hidden console must never die silently: log anything that escapes.
process.on('unhandledRejection', (reason) => {
  logger.error('[print-agent] Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  logger.error('[print-agent] Uncaught exception — exiting:', err);
  process.exit(1);
});

async function main(): Promise<void> {
  const dev = isDevMode();
  const config = await loadConfig({ dev, onNotice: (message) => logger.warn(`[print-agent] ${message}`) });
  logger.info(
    `[print-agent] v${AGENT_VERSION} starting (${dev ? 'DEVELOPMENT' : 'production'} mode) — backend ${config.backendUrl}; ` +
      `allowed origins: ${config.allowedOrigins.join(', ')}; ${config.deviceId ? `paired as ${config.deviceId}` : 'not paired'}`,
  );

  if (config.deviceId) {
    // Always refresh (not just when nothing is cached): picks up a rotated signing key and
    // re-learns the server clock offset on every start. Best-effort — printing still works offline
    // (spec §13) from the cached key if the backend is unreachable right now.
    try {
      await refreshTokenPublicKey(config);
    } catch (err) {
      logger.warn('[print-agent] Could not refresh the token verification key at startup:', err instanceof Error ? err.message : err);
    }
  }

  const networkAdapter = new NetworkAdapter();
  const osAdapter = new OsPrinterAdapter();
  const usbAdapter = new UsbEscPosAdapter();
  const bluetoothAdapter = new BluetoothSerialAdapter();
  const registry = new PrinterRegistry([osAdapter, networkAdapter, usbAdapter, bluetoothAdapter]);

  // Lives next to config.json/device.secret in the stable per-user config directory, not
  // process.cwd() — a Start Menu/Startup shortcut's working directory isn't guaranteed.
  const queue = new PrintJobQueue(jobQueuePath());

  const wss = createServer({ config, registry, queue, refreshTokenKey: createTokenKeyRefresher(config) });
  wss.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      // The Startup shortcut and a manual Start Menu launch both ran — the first copy is serving.
      logger.warn(`[print-agent] Port ${config.port} is already in use — another copy of the Print Agent is probably running. Exiting this one.`);
      process.exit(0);
    }
    logger.error('[print-agent] WebSocket server error:', err);
  });
  wss.on('listening', () => logger.info(`[print-agent] WebSocket API listening on ws://127.0.0.1:${config.port}`));

  const adminPort = config.port + ADMIN_PORT_OFFSET;
  const adminServer = createAdminHttpServer({
    config,
    registry,
    port: adminPort,
    onPaired: (deviceId) => {
      logger.info(`[print-agent] Paired as device ${deviceId}`);
      // Sessions authenticated under the previous pairing (possibly a different account) must not
      // keep printing — close them; browsers reconnect and authenticate as the new device.
      for (const client of wss.clients) client.close(4001, 'agent re-paired');
    },
  });
  adminServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      logger.warn(`[print-agent] Admin port ${adminPort} is already in use — another copy is probably running. Exiting this one.`);
      process.exit(0);
    }
    logger.error('[print-agent] Admin page server error:', err);
  });
  adminServer.listen(adminPort, '127.0.0.1', () => {
    logger.info(`[print-agent] Admin page at http://127.0.0.1:${adminPort}/`);
  });

  const shutdown = () => {
    logger.info('[print-agent] Shutting down...');
    wss.close();
    adminServer.close();
    queue.close();
    process.exit(0);
  };

  await startTray({ adminUrl: `http://127.0.0.1:${adminPort}/`, onQuit: shutdown });

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await saveConfig(config);
}

main().catch((err) => {
  logger.error('[print-agent] Fatal startup error:', err);
  process.exit(1);
});
