import EscposPrinter from '../../../../modules/escpos-printer';
// The web app's own KOT business logic, running unchanged through the Android printerManager.
import { printKotWithConfig, buildKotTicket } from '@/features/restaurant/lib/kotPrint';
import { toBytes } from '@/lib/printing/escposBytes';
import { toEscPos } from '~/lib/printing/document';
import { buildKotDocument } from '~/lib/printing/kotDocument';
import { DEFAULT_KOT_LAYOUT } from '~/lib/printing/printLayout';
import type { Kot, RestaurantOrder } from '@/features/restaurant/api';
import type { PrinterConfiguration } from '@/features/settings/printerApi';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { bytesToBase64 } from '~/lib/printing/base64';

const native = EscposPrinter as jest.Mocked<typeof EscposPrinter>;

const kot: Kot = {
  id: 'kot-1',
  kot_number: 'KOT-0007',
  order_id: 'order-1',
  status: 'pending',
  notes: 'No onions',
  cancel_reason: null,
  print_count: 0,
  print_status: 'pending',
  last_print_error: null,
  created_at: '2026-12-01T10:00:00Z',
  items: [
    { id: 'ki-1', order_item_id: 'oi-1', product_name: 'Paneer Tikka', quantity: 2, notes: null },
    { id: 'ki-2', order_item_id: 'oi-2', product_name: 'Butter Naan', quantity: 4, notes: 'extra butter' },
  ],
} as Kot;

const order = {
  id: 'order-1',
  order_number: 'ORD-0042',
  order_type: 'dine_in',
  status: 'open',
  table_id: 't-5',
  table_name: 'T5',
  items: [],
  kots: [kot],
  created_at: '2026-12-01T09:55:00Z',
} as unknown as RestaurantOrder;

function config(overrides: Partial<PrinterConfiguration> = {}): PrinterConfiguration {
  return {
    id: 'cfg-1',
    role: 'kot',
    enabled: true,
    printer_name: 'Kitchen',
    connection_type: 'lan',
    ip_address: '192.168.1.50',
    port: 9100,
    usb_device_id: null,
    bluetooth_device_id: null,
    paper_width: '80mm',
    copies: 1,
    auto_print: true,
    ticket_fields: {
      restaurant_name: true,
      table_number: true,
      kot_number: true,
      date_time: true,
      customer_name: true,
      order_notes: true,
    },
    connection_status: 'connected',
    last_tested_at: null,
    last_test_error: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  useDevicePrinters.setState({ kot: null, billing: null, kotLayout: DEFAULT_KOT_LAYOUT });
});

it('prints the shared KOT ticket to the tenant LAN kitchen printer in the compact Android layout', async () => {
  const result = await printKotWithConfig(config(), kot, order);
  expect(result).toEqual({ ok: true });
  expect(native.printTcp).toHaveBeenCalledTimes(1);
  const [host, port, data] = native.printTcp.mock.calls[0];
  expect([host, port]).toEqual(['192.168.1.50', 9100]);
  const ticket = buildKotTicket(kot, order, false, config().ticket_fields);
  const expected = bytesToBase64(toBytes(toEscPos(buildKotDocument(ticket, DEFAULT_KOT_LAYOUT, '80mm', { fields: config().ticket_fields }))));
  expect(data).toBe(expected);
  const text = Buffer.from(data, 'base64').toString('latin1');
  expect(text).toContain('2 x Paneer Tikka');
  expect(text).toContain('4 x Butter Naan');
});

it("uses this device's KOT paper size over the restaurant's", async () => {
  useDevicePrinters.setState({ kotLayout: { ...DEFAULT_KOT_LAYOUT, paperWidth: '58mm' } });
  await printKotWithConfig(config({ paper_width: '80mm' }), kot, order);
  const text = Buffer.from(native.printTcp.mock.calls[0][2], 'base64').toString('latin1');
  expect(text).toContain(`${'-'.repeat(32)}
`);
  expect(text).not.toContain('-'.repeat(33));
});

it('honours the tenant copies setting', async () => {
  await printKotWithConfig(config({ copies: 2 }), kot, order);
  expect(native.printTcp).toHaveBeenCalledTimes(2);
});

it('prefers a kitchen printer paired to this device (Bluetooth) over the tenant LAN printer', async () => {
  useDevicePrinters.setState({ kot: { kind: 'bluetooth', address: '00:11:22:33:44:55', name: 'Kitchen BT' } });
  const result = await printKotWithConfig(config(), kot, order);
  expect(result).toEqual({ ok: true });
  expect(native.printBluetooth).toHaveBeenCalledWith('00:11:22:33:44:55', expect.any(String));
  expect(native.printTcp).not.toHaveBeenCalled();
});

it('respects the tenant switching kitchen printing off', async () => {
  const result = await printKotWithConfig(config({ enabled: false }), kot, order);
  expect(result).toEqual({ ok: false, reason: 'disabled' });
  expect(native.printTcp).not.toHaveBeenCalled();
});

it('reports no-printer for a USB/Bluetooth tenant printer this device has not paired', async () => {
  const result = await printKotWithConfig(config({ connection_type: 'bluetooth', ip_address: null }), kot, order);
  expect(result).toEqual({ ok: false, reason: 'no-printer' });
});

it('turns a printer failure into a transport-failed outcome instead of throwing', async () => {
  native.printTcp.mockRejectedValueOnce(new Error('Could not reach the printer at 192.168.1.50:9100.'));
  const result = await printKotWithConfig(config(), kot, order);
  expect(result).toEqual({ ok: false, reason: 'transport-failed', detail: 'Could not reach the printer at 192.168.1.50:9100.' });
});

it('hides the table number when the tenant turned that ticket field off (shared web rule)', () => {
  const fields = { ...config().ticket_fields, table_number: false };
  expect(buildKotTicket(kot, order, false, fields).tableName).toBeNull();
});
