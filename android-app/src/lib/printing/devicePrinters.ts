import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import type { ThermalPaperSize } from '@/lib/printing/escpos';
import { DEFAULT_KOT_LAYOUT, DEFAULT_RECEIPT_LAYOUT, mergeLayout, type KotLayout, type ReceiptLayout } from './printLayout';

/** Which physical printer THIS device prints to, per role.
 *
 * Device-local on purpose, exactly like the web app's Web USB/Bluetooth pairings: a Bluetooth MAC
 * address or a USB port only means something on the tablet it was paired from. Tenant-wide
 * settings (paper width, KOT ticket fields, a kitchen printer's LAN address) stay on the server
 * and are read from there — see printerManager.ts for how the two combine.
 */
export type PrinterRole = 'billing' | 'kot';

export type PrinterTarget =
  | { kind: 'bluetooth'; address: string; name: string }
  | { kind: 'usb'; deviceName: string; name: string }
  | { kind: 'lan'; host: string; port: number; name: string };

export interface DevicePrinterSettings {
  billing: PrinterTarget | null;
  kot: PrinterTarget | null;
  /** Receipt width for the billing printer. Android prints receipts as raw ESC/POS, so this is
   * always a thermal width even when the tenant's web default is A4. */
  billingPaperWidth: ThermalPaperSize;
  /** Print the customer receipt automatically right after billing a table. */
  autoPrintReceipt: boolean;
  /** Print the KOT automatically right after sending it to the kitchen. */
  autoPrintKot: boolean;
  /** How receipts and kitchen tickets are laid out on this device's printers (Print layout). */
  receiptLayout: ReceiptLayout;
  kotLayout: KotLayout;
}

const STORAGE_KEY = 'billiq.devicePrinters.v1';

const DEFAULTS: DevicePrinterSettings = {
  billing: null,
  kot: null,
  billingPaperWidth: '80mm',
  autoPrintReceipt: true,
  autoPrintKot: true,
  receiptLayout: DEFAULT_RECEIPT_LAYOUT,
  kotLayout: DEFAULT_KOT_LAYOUT,
};

interface DevicePrinterState extends DevicePrinterSettings {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<DevicePrinterSettings>) => Promise<void>;
}

export const useDevicePrinters = create<DevicePrinterState>((set, get) => ({
  ...DEFAULTS,
  loaded: false,
  async load() {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const saved = raw ? (JSON.parse(raw) as Partial<DevicePrinterSettings>) : {};
      set({
        ...DEFAULTS,
        ...saved,
        receiptLayout: mergeLayout(DEFAULT_RECEIPT_LAYOUT, saved.receiptLayout),
        kotLayout: mergeLayout(DEFAULT_KOT_LAYOUT, saved.kotLayout),
        loaded: true,
      });
    } catch {
      set({ ...DEFAULTS, loaded: true });
    }
  },
  async update(patch) {
    set(patch);
    const { billing, kot, billingPaperWidth, autoPrintReceipt, autoPrintKot, receiptLayout, kotLayout } = get();
    await AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ billing, kot, billingPaperWidth, autoPrintReceipt, autoPrintKot, receiptLayout, kotLayout }),
    ).catch(() => undefined);
  },
}));

export function describeTarget(target: PrinterTarget | null): string {
  if (!target) return 'Not set';
  if (target.kind === 'lan') return `${target.name || 'Network printer'} · ${target.host}:${target.port}`;
  if (target.kind === 'bluetooth') return `${target.name} · Bluetooth`;
  return `${target.name} · USB`;
}
