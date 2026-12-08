/** Android implementation of billing-app's `@/lib/printing/printerManager` — the seam the shared
 * KOT business logic (`features/restaurant/lib/kotPrint.ts`) prints through. Same exports, same
 * `PrintOutcome` contract, so kotPrint.ts runs here unchanged.
 *
 * What gets printed: a KOT job carries the ticket itself (`agentDocument.kot`), and Android lays it
 * out with its own compact renderer (`kotDocument.ts`): one line per dish, sized for the device's
 * paper and layout choices (Settings › Printers › Print layout). The shared renderer's tall
 * double-size "qty x" lines used a lot of paper on 58 mm kitchen printers. Any other job is sent
 * exactly as built.
 *
 * Where the bytes go:
 *   1. a kitchen printer paired to THIS tablet (Settings › Printers — Bluetooth, USB or LAN), else
 *   2. the tenant's kitchen printer from the server, when it is a LAN/Wi-Fi printer: Android can
 *      open the raw socket to its IP itself, which is exactly the case the web app cannot reach
 *      without the Print Agent.
 * The tenant-wide settings (enabled, copies, paper width, ticket fields) always come from the
 * server configuration, as on the web.
 */
import type { KotTicketData, ThermalPaperSize } from '@/lib/printing/escpos';
import { toBytes } from '@/lib/printing/escposBytes';
import type { PrinterConfiguration } from '@/features/settings/printerApi';
import { useDevicePrinters, type PrinterTarget } from '~/lib/printing/devicePrinters';
import { toEscPos } from '~/lib/printing/document';
import { buildKotDocument } from '~/lib/printing/kotDocument';
import { sendToPrinter } from '~/lib/printing/transport';
import { useAuthStore } from '~/lib/session';

export interface PrintJob {
  commands: string[];
  agentDocument?: { type: 'kot'; kot: KotTicketData; paperWidth: ThermalPaperSize };
}

export type PrintFailureReason = 'not-configured' | 'disabled' | 'unsupported-transport' | 'no-printer' | 'transport-failed';

export type PrintOutcome = { ok: true } | { ok: false; reason: PrintFailureReason; detail?: string };

const DEFAULT_RAW_PORT = 9100;

export function printFailureMessage(outcome: Extract<PrintOutcome, { ok: false }>, printerLabel = 'printer'): string {
  switch (outcome.reason) {
    case 'not-configured':
      return `No ${printerLabel} is set up yet. Add one in Settings › Printers.`;
    case 'disabled':
      return `${capitalize(printerLabel)} printing is switched off in the BillIQ printer settings.`;
    case 'unsupported-transport':
      return `This ${printerLabel} type can't be reached from this device. Pair a Bluetooth, USB or network ${printerLabel} in Settings › Printers.`;
    case 'no-printer':
      return `No ${printerLabel} is selected on this device. Pick one in Settings › Printers.`;
    case 'transport-failed':
      return `The ${printerLabel} didn't respond${outcome.detail ? ` (${outcome.detail})` : ''}.`;
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The paper a KOT prints on: this device's choice, else the restaurant's kitchen-printer width. */
export function kotPaperWidth(serverWidth: ThermalPaperSize | null | undefined): ThermalPaperSize {
  const chosen = useDevicePrinters.getState().kotLayout.paperWidth;
  if (chosen !== 'auto') return chosen;
  return serverWidth === '58mm' ? '58mm' : '80mm';
}

/** ESC/POS for a KOT job, laid out by the Android renderer; null for any other job. */
function kotCommands(config: PrinterConfiguration | null | undefined, job: PrintJob): string[] | null {
  const document = job.agentDocument;
  if (document?.type !== 'kot') return null;
  const { kotLayout } = useDevicePrinters.getState();
  return toEscPos(
    buildKotDocument(document.kot, kotLayout, kotPaperWidth(document.paperWidth), {
      restaurantName: useAuthStore.getState().tenant?.company_name,
      fields: config?.ticket_fields,
    }),
  );
}

/** The kitchen-printer destination for this device, or null if there isn't one. */
export function resolveKitchenTarget(config: PrinterConfiguration | null | undefined): PrinterTarget | null {
  const local = useDevicePrinters.getState().kot;
  if (local) return local;
  if (config && (config.connection_type === 'lan' || config.connection_type === 'wifi') && config.ip_address) {
    return {
      kind: 'lan',
      host: config.ip_address,
      port: config.port || DEFAULT_RAW_PORT,
      name: config.printer_name || 'Kitchen printer',
    };
  }
  return null;
}

export async function printToConfiguredPrinter(
  config: PrinterConfiguration | null | undefined,
  job: PrintJob,
): Promise<PrintOutcome> {
  if (config && !config.enabled) return { ok: false, reason: 'disabled' };
  const target = resolveKitchenTarget(config);
  if (!target) return { ok: false, reason: config ? 'no-printer' : 'not-configured' };

  const copies = Math.max(1, config?.copies || 1);
  const bytes = toBytes(kotCommands(config, job) ?? job.commands);
  try {
    for (let copy = 0; copy < copies; copy += 1) {
      await sendToPrinter(target, bytes);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: 'transport-failed', detail: err instanceof Error ? err.message : undefined };
  }
}
