/**
 * End-to-end restaurant workflow against a REAL BillIQ backend:
 *   Login → Select table → Add products → Send KOT → Print → Web app sync → Checkout → Invoice
 *
 * Runs the app's own code — the session store, the shared web API modules through the Android
 * api-client, the shared kotPrint.ts through the Android printerManager, and receipt printing —
 * with only the last hop swapped: the native "print over TCP" call is routed to a local TCP server
 * standing in for a LAN thermal printer, so the exact bytes a printer would receive are checked.
 * A second, independent session plays the web app to prove both directions of sync.
 *
 * Skipped unless pointed at a backend:
 *   BILLIQ_E2E_URL=http://127.0.0.1:8770 BILLIQ_E2E_EMAIL=… BILLIQ_E2E_PASSWORD=… npx jest workflow.e2e
 */
import * as restaurantApi from '@/features/restaurant/api';
import * as productsApi from '@/features/products/api';
import * as categoriesApi from '@/features/categories/api';
import * as printerApi from '@/features/settings/printerApi';
import * as settingsApi from '@/features/settings/api';
import * as posApi from '@/features/pos/api';
import { buildKotTicket, kotPrintFailureMessage, printKot } from '@/features/restaurant/lib/kotPrint';
import { toEscPos } from '~/lib/printing/document';
import { buildKotDocument } from '~/lib/printing/kotDocument';
import { kotPaperWidth } from '~/shims/printerManager';
import { computeTotals } from '@/features/pos/lib/calc';
import { cartLinesFromOrder } from '@/features/restaurant/lib/orderCartLines';
import { toBytes } from '@/lib/printing/escposBytes';
import { setServerUrl } from '~/lib/serverConfig';
import { useAuthStore } from '~/lib/session';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { printInvoiceReceipt } from '~/lib/printing/receipt';
import { uuidV4 } from '~/lib/ids';
import {
  E2E_EMAIL as EMAIL,
  E2E_PASSWORD as PASSWORD,
  E2E_URL as URL_,
  describeE2E,
  nodeFetch,
  routeNativeTcpToNode,
  startFakePrinter,
  waitForJob,
  webSession,
} from '~/testing/e2e';

jest.setTimeout(120_000);

describeE2E('restaurant workflow (real backend)', () => {
  let printer: Awaited<ReturnType<typeof startFakePrinter>>;

  beforeAll(async () => {
    // Real HTTP for this test only (see nodeFetch). The app code under test is unchanged.
    globalThis.fetch = nodeFetch as typeof fetch;
    printer = await startFakePrinter();
    routeNativeTcpToNode();
    await setServerUrl(URL_!);
  });

  afterAll(async () => {
    await printer.close();
  });

  it('runs Login → table → products → KOT → print → web sync → checkout → invoice', async () => {
    // ---- 1. Login (the app's session store → shared web auth API → Android api-client) ----
    await useAuthStore.getState().login(EMAIL, PASSWORD, true);
    const session = useAuthStore.getState();
    expect(session.status).toBe('signedIn');
    expect(session.tenant?.company_name).toBe('Spice Garden');
    expect(session.user?.role).toBe('owner');

    // ---- setup an owner would do once on the web: menu, a floor + table, the kitchen printer ----
    const run = Date.now().toString(36).toUpperCase(); // unique per run, so the test can repeat on one backend
    const config = await settingsApi.getProductConfig();
    const category = await categoriesApi.createCategory({ name: `Starters ${run}` });
    const make = (name: string, price: number, code: string) =>
      productsApi.createProduct({
        name,
        identifier_type: config.default_identifier_type,
        identifier_value: `${code}-${run}`,
        category_id: category.id,
        cost_price: price / 2,
        selling_price: price,
        tax_rate_percent: 5,
      });
    const tikka = await make('Paneer Tikka', 240, 'PT-1');
    const naan = await make('Butter Naan', 45, 'BN-1');
    const floor = await restaurantApi.createFloor({ name: `Ground Floor ${run}` });
    const table = await restaurantApi.createTable({ name: `T5-${run}`, floor_id: floor.id, seats: 4 });
    await printerApi.updatePrinterConfig('kot', {
      enabled: true,
      connection_type: 'lan',
      ip_address: '127.0.0.1',
      port: printer.port,
      paper_width: '80mm',
      copies: 1,
    });
    // This device's receipt printer — the same fake LAN printer.
    useDevicePrinters.setState({ billing: { kind: 'lan', host: '127.0.0.1', port: printer.port, name: 'Counter' }, billingPaperWidth: '80mm' });

    // ---- 2. Select table: the Tables screen's rule — free table → new dine-in order ----
    const layout = await restaurantApi.getLayout();
    const boardTable = layout.flatMap((f) => f.tables).find((t) => t.id === table.id)!;
    expect(boardTable.status).toBe('available');
    let order = await restaurantApi.createOrder({ order_type: 'dine_in', table_id: boardTable.id });

    // ---- 3. Add products (tap = +1, stepper = set quantity) ----
    order = await restaurantApi.addOrderItems(order.id, [{ product_id: tikka.id, quantity: 1 }]);
    order = await restaurantApi.addOrderItems(order.id, [{ product_id: naan.id, quantity: 1 }]);
    const naanLine = order.items.find((i) => i.product_id === naan.id)!;
    order = await restaurantApi.updateOrderItem(order.id, naanLine.id, { quantity: 4 });
    expect(order.totals?.item_count).toBeGreaterThanOrEqual(2);

    // ---- 4. Send KOT + 5. Print (shared kotPrint.ts via the Android printerManager) ----
    const kot = await restaurantApi.createKot(order.id, {});
    expect(kot.items.map((i) => [i.product_name, i.quantity])).toEqual(
      expect.arrayContaining([
        ['Paneer Tikka', 1],
        ['Butter Naan', 4],
      ]),
    );
    const kotConfig = await printerApi.getPrinterConfig('kot');
    const printed = await printKot(kot, order, false);
    if (!printed.ok) throw new Error(kotPrintFailureMessage(printed));
    await restaurantApi.markKotPrinted(kot.id);
    await waitForJob(printer.jobs, 1);
    const kotTicket = buildKotTicket(kot, order, false, kotConfig.ticket_fields);
    const kotDoc = buildKotDocument(kotTicket, useDevicePrinters.getState().kotLayout, kotPaperWidth(kotConfig.paper_width === '58mm' ? '58mm' : '80mm'), {
      restaurantName: useAuthStore.getState().tenant?.company_name,
      fields: kotConfig.ticket_fields,
    });
    const expectedKotBytes = Buffer.from(toBytes(toEscPos(kotDoc)));
    expect(printer.jobs[0].equals(expectedKotBytes)).toBe(true);
    expect(printer.jobs[0].toString('latin1')).toContain('Paneer Tikka');

    // ---- 6. Web app sync, both directions ----
    const web = await webSession();
    const webLayout = await web.call('/api/restaurant/layout');
    const webTable = webLayout.flatMap((f: { tables: unknown[] }) => f.tables).find((t: { id: string }) => t.id === table.id);
    expect(webTable.status).toBe('occupied'); // the web board sees the table Android opened
    expect(webTable.active_order_id).toBe(order.id);
    const webKots = await web.call('/api/restaurant/kots');
    expect(webKots.find((k: { id: string }) => k.id === kot.id)?.print_status).toBe('printed');
    // The web adds a dessert to the same tab; the Android order screen (polling) sees it.
    const dessert = await make('Gulab Jamun', 90, 'GJ-1');
    await web.call(`/api/restaurant/orders/${order.id}/items`, {
      method: 'POST',
      body: JSON.stringify([{ product_id: dessert.id, quantity: 2 }]),
    });
    order = await restaurantApi.getOrder(order.id);
    expect(order.items.some((i) => i.product_name === 'Gulab Jamun' && i.quantity === 2)).toBe(true);
    // Additional KOT carries only the new item.
    const kot2 = await restaurantApi.createKot(order.id, {});
    expect(kot2.items.map((i) => i.product_name)).toEqual(['Gulab Jamun']);
    // Kitchen bumps it on the web; Android's kitchen board reads the same state.
    await web.call(`/api/restaurant/kots/${kot2.id}/status`, { method: 'PUT', body: JSON.stringify({ status: 'preparing' }) });
    expect((await restaurantApi.listKots()).find((k) => k.id === kot2.id)?.status).toBe('preparing');

    // ---- 7. Checkout ----
    // What the Android checkout screen shows as "Payable" (shared computeTotals: discount before tax).
    const preview = computeTotals(cartLinesFromOrder(order), 'flat', 20, null);
    const ref = uuidV4();
    const payload = { payment_method: 'upi' as const, payment_reference: 'UPI123', discount_type: 'flat' as const, discount_value: 20, mark_paid: true, client_reference_id: ref };
    const bill = await restaurantApi.billOrder(order.id, payload);
    expect(bill.invoice_number).toBeTruthy();

    // ---- 8. Invoice ----
    const invoice = await posApi.getInvoice(bill.invoice_id);
    expect(invoice.status).toBe('paid');
    expect(invoice.payment_method).toBe('upi');
    expect(invoice.payment_reference).toBe('UPI123');
    // The payable the cashier saw is exactly what the invoice charges.
    expect(invoice.total_amount).toBeCloseTo(preview.total, 2);
    expect(invoice.discount_amount).toBeCloseTo(preview.discountAmount, 2);
    const receipt = await printInvoiceReceipt(bill.invoice_id);
    expect(receipt).toEqual({ ok: true });
    await waitForJob(printer.jobs, 2);
    const receiptText = printer.jobs[printer.jobs.length - 1].toString('latin1');
    expect(receiptText).toContain(invoice.invoice_number);
    expect(receiptText).toContain('Spice Garden');

    // The table is free again on both sides; the order is billed and linked to the invoice.
    const after = (await restaurantApi.getLayout()).flatMap((f) => f.tables).find((t) => t.id === table.id)!;
    expect(after.active_order_id).toBeNull();
    const webAfter = (await web.call('/api/restaurant/layout')).flatMap((f: { tables: unknown[] }) => f.tables).find((t: { id: string }) => t.id === table.id);
    expect(webAfter.active_order_id).toBeNull();
    const billedOrder = await restaurantApi.getOrder(order.id);
    expect(billedOrder.status).toBe('billed');
    expect(billedOrder.invoice_id).toBe(bill.invoice_id);
  });

  it('refuses to bill the same order twice, even on a retried request', async () => {
    const orders = await restaurantApi.listOrders({ status: 'billed' });
    const billed = orders[0];
    await expect(restaurantApi.billOrder(billed.id, { payment_method: 'cash', mark_paid: true })).rejects.toThrow();
  });
});
