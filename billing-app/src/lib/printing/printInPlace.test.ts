import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { printInPlace } from './printInPlace';
import type { Invoice } from '@/features/pos/api';
import type { ProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';
import { saveDeviceMode } from './deviceProfile';

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  preferences: vi.fn(),
  usb: { reconnect: vi.fn(), printRaw: vi.fn() },
  bluetooth: { reconnect: vi.fn(), printRaw: vi.fn() },
  qz: { listPrinters: vi.fn(), printRaw: vi.fn(), printPdf: vi.fn() },
  agent: { listPrinters: vi.fn(), printThermal: vi.fn(), printPdf: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/features/settings/api', () => ({ getBusinessPreferences: mocks.preferences, getBranding: async () => ({}) }));
vi.mock('@/features/invoice-designer/api', () => ({ getDefaultTemplates: async () => ({}), getPromotionConfig: async () => null }));
vi.mock('@/features/pos/api', () => ({
  downloadInvoicePdf: async () => new Blob(['invoice']),
  downloadReturnPdf: async () => new Blob(['return']),
  downloadOrderBillPdf: async () => new Blob(['order']),
}));
vi.mock('./webUsbPrinter', () => mocks.usb);
vi.mock('./webBluetoothPrinter', () => mocks.bluetooth);
vi.mock('./printAgentClient', () => mocks.agent);
vi.mock('./qzTray', () => mocks.qz);

const invoice = { id: 'i1', invoice_number: 'INV-1', payment_status: 'paid', status: 'paid',
  items: [], total_amount: 100, subtotal: 100, tax_amount: 0, payment_method: 'cash' } as unknown as Invoice;
const request = { kind: 'invoice', id: invoice.id, invoice } as const;
const snapshot = { reference: 'ORD-1', lines: [], paymentMethod: 'cash', total: 100, subtotal: 100, taxAmount: 0 } as unknown as ProvisionalBillSnapshot;
function configure(mode: string | null, name: string | null = null, size = '80mm') {
  mocks.preferences.mockResolvedValue({ auto_print_device_mode: mode, auto_print_printer_name: name,
    auto_print_paper_size: size, currency: 'INR', decimal_precision: 2 });
}

describe('direct billing printer', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    vi.spyOn(window, 'open').mockReturnValue(null);
    vi.spyOn(window, 'print').mockImplementation(() => {});
  });
  afterEach(() => {
    expect(window.open).not.toHaveBeenCalled();
    expect(window.print).not.toHaveBeenCalled();
    expect(document.querySelector('iframe')).toBeNull();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it.each([null, 'browser-dialog', 'qz', 'revgenai-agent'])('shows a card for missing or legacy configuration %s', async (mode) => {
    configure(mode);
    await printInPlace(request);
    expect(mocks.toast.warning).toHaveBeenCalledWith('Printer not connected', expect.anything());
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it.each(['web-usb', 'web-bluetooth'] as const)('prints only to the paired %s device', async (mode) => {
    configure('qz', 'Desk');
    saveDeviceMode(mode);
    const printer = mode === 'web-usb' ? mocks.usb : mocks.bluetooth;
    printer.reconnect.mockResolvedValue({});
    await printInPlace(request);
    await printInPlace({ kind: 'bill', snapshot });
    expect(printer.printRaw).toHaveBeenCalledTimes(2);
    expect(mocks.toast.success).toHaveBeenCalledTimes(2);
    expect(mocks.qz.printRaw).not.toHaveBeenCalled();
    printer.reconnect.mockResolvedValue(null);
    await printInPlace(request);
    expect(printer.printRaw).toHaveBeenCalledTimes(2);
    expect(mocks.toast.warning).toHaveBeenCalledWith('Printer not connected', expect.anything());
  });

  it('checks the network printer and sends only one job on concurrent clicks', async () => {
    configure('revgenai-agent', 'net:counter');
    mocks.agent.listPrinters.mockResolvedValue([{ printerId: 'net:counter', name: 'Counter', status: 'unknown' }]);
    await Promise.all([printInPlace(request), printInPlace(request)]);
    expect(mocks.agent.printThermal).toHaveBeenCalledTimes(1);
    expect(mocks.toast.success).toHaveBeenCalledOnce();
  });

  it('rejects a reported offline printer', async () => {
    configure('revgenai-agent', 'os:Desk');
    mocks.agent.listPrinters.mockResolvedValue([{ printerId: 'os:Desk', name: 'Desk', status: 'disconnected' }]);
    await printInPlace(request);
    expect(mocks.agent.printThermal).not.toHaveBeenCalled();
    expect(mocks.toast.warning).toHaveBeenCalledWith('Printer not connected', expect.anything());
  });

  it('never sends jobs to a file printer', async () => {
    configure('qz', 'Microsoft Print to PDF', 'A4');
    await printInPlace(request);
    expect(mocks.qz.listPrinters).not.toHaveBeenCalled();
    expect(mocks.toast.warning).toHaveBeenCalledWith('Printer not connected', expect.anything());
  });

  it('supports silent PDF printing for invoices, returns and order bills', async () => {
    configure('qz', 'Desk', 'A4');
    mocks.qz.listPrinters.mockResolvedValue(['Desk']);
    await printInPlace(request);
    await printInPlace({ kind: 'bill', snapshot });
    await printInPlace({ kind: 'return', id: 'r1' });
    expect(mocks.qz.printPdf).toHaveBeenCalledTimes(3);
    expect(mocks.toast.success).toHaveBeenCalledTimes(3);
  });

  it('reports a failed write without a retry or browser fallback', async () => {
    configure('qz', 'Desk');
    mocks.qz.listPrinters.mockResolvedValue(['Desk']);
    mocks.qz.printRaw.mockRejectedValue(new Error('offline'));
    await printInPlace(request);
    expect(mocks.qz.printRaw).toHaveBeenCalledOnce();
    expect(mocks.toast.warning).toHaveBeenCalledWith('Printer not connected', expect.anything());
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });
});
