/**
 * The Android Billing flow, end to end against a REAL BillIQ backend:
 *   Login → Products (create, edit name/price, photo) → Billing (counter sale: units, price,
 *   tax, discount | table: live cart) → KOT → customer print → Checkout → Invoice → Analytics/Settings
 *
 * The table-mode test runs the web Billing screen's own `useOrderCart` hook exactly as the Android
 * Billing tab does, and proves the sync requirement directly: an item added on the device is on
 * the server — visible to the web app — immediately, before any KOT or print, and items the web
 * adds appear in the device's cart.
 *
 * Skipped unless pointed at a backend (see README › Develop & test).
 */
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import * as productsApi from '@/features/products/api';
import * as settingsApi from '@/features/settings/api';
import * as analyticsApi from '@/features/analytics/api';
import * as posApi from '@/features/pos/api';
import { useBillParcels } from '@/features/pos/hooks/useBillParcels';
import { useActiveOrderCounts } from '@/features/pos/hooks/useActiveOrderCounts';
import { useOrderCart } from '@/features/pos/hooks/useOrderCart';
import { useCartStore } from '@/features/pos/store/cartStore';
import { computeTotals } from '@/features/pos/lib/calc';
import { buildProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';
import { setServerUrl } from '~/lib/serverConfig';
import { useAuthStore } from '~/lib/session';
import { getAccessToken } from '~/lib/tokenStore';
import { productImageUri } from '~/lib/productImages';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { printInvoiceReceipt, printOrderBill, printProvisionalBill } from '~/lib/printing/receipt';
import { todayIso } from '~/lib/format';
import { uuidV4 } from '~/lib/ids';
import {
  E2E_EMAIL,
  E2E_PASSWORD,
  E2E_URL,
  describeE2E,
  nodeFetch,
  routeNativeTcpToNode,
  startFakePrinter,
  uploadFile,
  waitForJob,
  webSession,
} from '~/testing/e2e';

jest.setTimeout(180_000);

// A real 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describeE2E('Android Billing flow (real backend)', () => {
  let printer: Awaited<ReturnType<typeof startFakePrinter>>;
  const run = Date.now().toString(36).toUpperCase();
  let paneer: productsApi.Product;
  let naan: productsApi.Product;
  let lassi: productsApi.Product;
  let table: restaurantApi.RestaurantTable;
  const invoiceTotals: number[] = [];

  beforeAll(async () => {
    globalThis.fetch = nodeFetch as typeof fetch;
    printer = await startFakePrinter();
    routeNativeTcpToNode();
    await setServerUrl(E2E_URL!);
    await useAuthStore.getState().login(E2E_EMAIL, E2E_PASSWORD, true);
    useDevicePrinters.setState({ billing: { kind: 'lan', host: '127.0.0.1', port: printer.port, name: 'Counter' }, billingPaperWidth: '80mm' });
  });

  afterAll(async () => {
    await printer.close();
  });

  it('Products: create, change name & price, and add a photo', async () => {
    const config = await settingsApi.getProductConfig();
    const make = (name: string, price: number, code: string, tax = 5) =>
      productsApi.createProduct({
        name,
        identifier_type: config.default_identifier_type,
        identifier_value: `${code}-${run}`,
        cost_price: price / 2,
        selling_price: price,
        tax_rate_percent: tax,
      });
    paneer = await make('Paneer Tikka (draft)', 220, 'PT');
    naan = await make('Butter Naan', 45, 'BN');
    lassi = await make('Sweet Lassi', 80, 'SL', 12);

    // Name and price edits, as the Menu › item screen does.
    paneer = await productsApi.updateProduct(paneer.id, { name: 'Paneer Tikka', selling_price: 240 });
    expect(paneer.name).toBe('Paneer Tikka');
    expect(paneer.selling_price).toBe(240);

    // Photo upload — the same multipart request React Native's FormData sends.
    const upload = await uploadFile(`/api/products/${paneer.id}/image`, getAccessToken()!, 'file', 'photo.png', 'image/png', PNG);
    expect(upload.status).toBe(200);
    paneer = upload.body.data;
    expect(paneer.image_url).toBeTruthy();

    // It's on the product everywhere it's listed, and the URL the app builds actually serves it.
    const listed = await productsApi.listProducts({ page: 1, page_size: 100, q: 'Paneer Tikka' });
    expect(listed.items.find((p) => p.id === paneer.id)?.image_url).toBe(paneer.image_url);
    const image = await nodeFetch(productImageUri(paneer)!);
    expect(image.status).toBe(200);
    expect(Buffer.from(await image.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('Billing, counter sale: units, price override, tax override and discount match the invoice exactly', async () => {
    const cart = useCartStore.getState();
    cart.clear();
    cart.addProduct(paneer);
    cart.addProduct(paneer); // tap twice → 2
    cart.addProduct(naan);
    cart.setQuantity(naan.id, 1.5); // units — a decimal quantity
    cart.setPrice(paneer.id, 199); // the owner may override price (audited server-side)
    const lines = useCartStore.getState().lines;
    expect(lines.map((l) => [l.product.id, l.quantity, l.overridePrice])).toEqual([
      [paneer.id, 2, 199],
      [naan.id, 1.5, null],
    ]);

    // Exactly what the Billing screen shows as Total (shared pricing engine).
    const preview = computeTotals(lines, 'percent', 10, 12);
    const key = uuidV4();
    const payload: posApi.InvoiceCreatePayload = {
      customer_name: 'Walk-in Ravi',
      customer_phone: '9876500099',
      lines: lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity, unit_price: l.overridePrice })),
      discount_type: 'percent',
      discount_value: 10,
      tax_percentage: 12,
      payment_method: 'cash',
      amount_tendered: 1000,
      payment_type: 'paid',
      idempotency_key: key,
    };
    const invoice = await posApi.createInvoice(payload);
    expect(invoice.total_amount).toBeCloseTo(preview.total, 2);
    expect(invoice.tax_percentage).toBe(12);
    expect(invoice.items.find((i) => i.product_id === paneer.id)?.unit_price).toBe(199);
    expect(invoice.items.find((i) => i.product_id === naan.id)?.quantity).toBe(1.5);
    expect(invoice.change_due).toBeCloseTo(1000 - preview.total, 2);

    // A retried checkout (same idempotency key) returns the same invoice — never a second bill.
    const retried = await posApi.createInvoice(payload);
    expect(retried.id).toBe(invoice.id);
    invoiceTotals.push(invoice.total_amount);

    const receipt = await printInvoiceReceipt(invoice.id);
    expect(receipt).toEqual({ ok: true });
    await waitForJob(printer.jobs, 1);
    expect(printer.jobs[printer.jobs.length - 1].toString('latin1')).toContain(invoice.invoice_number);
    useCartStore.getState().clear();
  });

  it('Billing, table: each added item reaches the web immediately (before any KOT or print), and web edits sync back', async () => {
    table = await restaurantApi.createTable({ name: `B-${run}`, seats: 4 });
    const web = await webSession();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { result, unmount } = await renderHook(() => useOrderCart(table.id), { wrapper });
    expect(result.current.isTableMode).toBe(true);

    // Tap an item on the device…
    await act(async () => result.current.addProduct(paneer));
    // …and the web app already sees it on the table's order. No KOT, no print yet.
    await waitFor(async () => {
      const webOrder = await web.call(`/api/restaurant/tables/${table.id}/active-order`);
      expect(webOrder?.items.map((i: { product_id: string; quantity: number }) => [i.product_id, i.quantity])).toEqual([[paneer.id, 1]]);
      expect(webOrder.kots).toEqual([]);
    }, { timeout: 10_000 });
    const webBoard = (await web.call('/api/restaurant/layout')).flatMap((f: { tables: { id: string; status: string }[] }) => f.tables);
    expect(webBoard.find((t: { id: string }) => t.id === table.id)?.status).toBe('occupied');

    // Wait for the item to be visible in the cart before pressing its quantity control.
    await waitFor(() => expect(result.current.lines.some((line) => line.product.id === paneer.id)).toBe(true));
    // A quantity change on the device reaches the web the same way.
    await act(async () => result.current.setQuantity(paneer.id, 3));
    await waitFor(async () => {
      const o = await web.call(`/api/restaurant/tables/${table.id}/active-order`);
      expect(o.items.find((i: { product_id: string }) => i.product_id === paneer.id)?.quantity).toBe(3);
    });

    // The web rings up a lassi on the same table; the device's cart shows it (polling).
    await web.call(`/api/restaurant/tables/${table.id}/order`, { method: 'POST', body: JSON.stringify([{ product_id: lassi.id, quantity: 2 }]) });
    await waitFor(() => expect(result.current.lines.find((l) => l.product.id === lassi.id)?.quantity).toBe(2), { timeout: 15_000 });

    // KOT from Billing (table mode).
    const order = result.current.order!;
    const kot = await restaurantApi.createKot(order.id, {});
    expect(kot.items.map((i) => i.product_name).sort()).toEqual(['Paneer Tikka', 'Sweet Lassi']);

    // Customer print (provisional bill) with a tax override, before payment.
    const lines = result.current.lines;
    const preview = computeTotals(lines, null, 0, 18);
    const jobsBefore = printer.jobs.length;
    const printed = await printProvisionalBill(
      buildProvisionalBillSnapshot({
        lines,
        totals: preview,
        customerName: '',
        customerPhone: '',
        discountType: null,
        discountValue: 0,
        taxPercentage: 18,
      }),
    );
    expect(printed).toEqual({ ok: true });
    await waitForJob(printer.jobs, jobsBefore + 1);
    const orderBill = printer.jobs[printer.jobs.length - 1].toString('latin1');
    expect(orderBill).toContain('Paneer Tikka');
    expect(orderBill).toContain('Amount due');
    expect(orderBill).not.toMatch(/Payment:|Paid|Tendered|Change/);

    // Checkout from Billing: bills the table's order with the tax override → invoice.
    const billed = await restaurantApi.billOrder(order.id, {
      payment_method: 'upi',
      payment_reference: 'UPI-77',
      discount_type: null,
      discount_value: 0,
      tax_percentage: 18,
      mark_paid: true,
      client_reference_id: uuidV4(),
    });
    const invoice = await posApi.getInvoice(billed.invoice_id);
    expect(invoice.tax_percentage).toBe(18);
    expect(invoice.total_amount).toBeCloseTo(preview.total, 2);
    invoiceTotals.push(invoice.total_amount);

    // The table is free again on the server, and the device's table cart empties once it refreshes.
    expect(await restaurantApi.getTableActiveOrder(table.id)).toBeNull();
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['restaurant'] });
    });
    await waitFor(() => expect(result.current.order).toBeNull(), { timeout: 15_000 });
    await unmount();
    queryClient.clear();
  });

  it('Analytics include the sales; settings load', async () => {
    const today = todayIso();
    const dashboard = await analyticsApi.getDashboard(today, today);
    expect(dashboard.kpis.total_orders).toBeGreaterThanOrEqual(2);
    expect(dashboard.kpis.total_sales).toBeGreaterThanOrEqual(invoiceTotals.reduce((a, b) => a + b, 0) - 0.01);
    const settings = await settingsApi.getSettings();
    expect(settings).toBeTruthy();
  });

  (process.env.BILLIQ_E2E_RESTAURANT_WORKFLOW ? it : it.skip)('preserves a takeaway add-on and split settlement across clients and receipt reprints', async () => {
    const meal = await productsApi.createProduct({
      name: 'Takeaway meal', identifier_type: (await settingsApi.getProductConfig()).default_identifier_type,
      identifier_value: 'TAKE-' + run, cost_price: 40, selling_price: 100, tax_rate_percent: 0,
    });
    const web = await webSession();
    const addOn = await web.call('/api/restaurant/modifiers', {
      method: 'POST', body: JSON.stringify({ kind: 'addon', name: 'Extra Cheese', rate: 30, product_ids: [meal.id] }),
    });
    const order = await restaurantApi.createOrder({ order_type: 'takeaway', items: [{ product_id: meal.id, quantity: 1 }] });
    expect((await restaurantApi.listModifiers(meal.id)).map((option) => option.id)).toEqual([addOn.id]);
    await restaurantApi.updateItemOptions(order.id, order.items[0].id, { addons: [{ id: addOn.id, quantity: 1 }] });
    await restaurantApi.setTakeawayHold(order.id, true, {
      method: 'cash', payment_type: 'paid', discount_type: 'flat', discount_value: '5', payment_reference: '', due_date: '',
      split_active: true, split_rows: [{ method: 'cash', amount: '60', reference: '' }, { method: 'upi', amount: '65', reference: '' }],
    });
    const held = await web.call('/api/restaurant/takeaway');
    expect(held.items.find((item: { id: string }) => item.id === order.id)).toMatchObject({ held: true, total: 125 });
    const resumed = await restaurantApi.setTakeawayHold(order.id, false);
    expect(resumed.checkout_draft?.split_rows.map((leg) => leg.amount)).toEqual(['60', '65']);

    let job = printer.jobs.length;
    expect(await printOrderBill(resumed)).toEqual({ ok: true });
    await waitForJob(printer.jobs, job + 1);
    const draft = printer.jobs[job].toString('latin1');
    expect(draft).toContain('Extra Cheese');
    expect(draft).toMatch(/Amount due[^\n]*125\.00/);
    expect(draft).not.toMatch(/Payment:|Paid|Tendered|Change/);
    expect((await web.call(`/api/restaurant/orders/${order.id}`)).status).toBe('open');

    const payment = { expected_total: 125, discount_type: 'flat' as const, discount_value: 5, payment_legs: [
      { payment_method: 'cash' as const, amount: 60 }, { payment_method: 'upi' as const, amount: 65 },
    ] };
    const billed = await restaurantApi.billOrder(order.id, payment);
    expect(await restaurantApi.billOrder(order.id, payment)).toEqual(billed);
    const invoice = await web.call(`/api/invoices/${billed.invoice_id}`);
    expect(invoice).toMatchObject({ total_amount: 125, outstanding_amount: 0, payment_status: 'paid' });
    expect(invoice.payment_legs.map((leg: { payment_method: string; amount: number }) => [leg.payment_method, leg.amount])).toEqual([['cash', 60], ['upi', 65]]);
    for (let reprint = 0; reprint < 2; reprint += 1) {
      job = printer.jobs.length;
      expect(await printInvoiceReceipt(billed.invoice_id)).toEqual({ ok: true });
      await waitForJob(printer.jobs, job + 1);
      const receipt = printer.jobs[job].toString('latin1');
      expect(receipt).toContain('Extra Cheese');
      expect(receipt).toMatch(/CASH[^\n]*60\.00/);
      expect(receipt).toMatch(/UPI[^\n]*65\.00/);
    }
  });
  (process.env.BILLIQ_E2E_ACTIVE_COUNTS ? it : it.skip)('keeps Hold and Takeaway counts in sync with a separate web session', async () => {
    const web = await webSession();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result, unmount } = await renderHook(() => useActiveOrderCounts(true, true), { wrapper });
    const waitForCounts = (heldCount: number, takeawayCount: number) => waitFor(
      () => expect(result.current).toEqual({ heldCount, takeawayCount }), { timeout: 9_000 },
    );
    const lines = [{ product_id: lassi.id, quantity: 1 }];
    const body = JSON.stringify({ lines });

    try {
      const held = await web.call('/api/pos/held-bills', { method: 'POST', body });
      await waitForCounts(1, 0);
      await posApi.holdBill({ lines: [{ ...lines[0], quantity: 2 }] }, held.id);
      expect(await web.call('/api/pos/held-bills/count')).toEqual({ total: 1 });

      const takeaway = await restaurantApi.createOrder({ order_type: 'takeaway', items: lines });
      expect(await web.call('/api/restaurant/takeaway/count')).toEqual({ open_count: 1 });
      await waitForCounts(1, 1);
      await restaurantApi.setTakeawayHold(takeaway.id, true);
      await restaurantApi.setTakeawayHold(takeaway.id, false);
      expect((await restaurantApi.listTakeawayBills('', 0)).items.map((item) => item.id)).toEqual([takeaway.id]);

      const freshClient = new QueryClient();
      const fresh = await renderHook(() => useActiveOrderCounts(true, true), {
        wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={freshClient}>{children}</QueryClientProvider>,
      });
      try {
        await waitFor(() => expect(fresh.result.current).toEqual({ heldCount: 1, takeawayCount: 1 }));
      } finally {
        await fresh.unmount();
        freshClient.clear();
      }

      await web.call(`/api/restaurant/orders/${takeaway.id}/takeaway-cancel`, { method: 'POST' });
      await waitForCounts(1, 0);
      await web.call('/api/invoices', { method: 'POST', body: JSON.stringify({ lines, held_bill_id: held.id, payment_method: 'cash' }) });
      await waitForCounts(0, 0);
    } finally {
      await unmount();
      client.clear();
    }
  });

  // Run against a disposable restaurant with the parcel module enabled at 10 per parcel.
  (process.env.BILLIQ_E2E_PARCELS ? it : it.skip)('shares optional parcels with the web till and prints only applied charges', async () => {
    const preferences = await settingsApi.getBusinessPreferences();
    expect(preferences).toMatchObject({ parcel_charge_enabled: true, parcel_charge_amount: 10 });
    const web = await webSession();
    const product = await productsApi.createProduct({
      name: 'Meal', identifier_type: (await settingsApi.getProductConfig()).default_identifier_type,
      identifier_value: 'MEAL-' + run, cost_price: 100, selling_price: 250, tax_rate_percent: 0,
    });
    const lines = [{ product_id: product.id, quantity: 1 }];
    const held = await posApi.holdBill({ lines, parcel_count: 3 });
    expect((await web.call('/api/pos/held-bills/' + held.id)).parcel_count).toBe(3);
    const fromWeb = await web.call('/api/pos/held-bills', {
      method: 'POST', body: JSON.stringify({ lines, parcel_count: 1 }),
    });
    expect((await posApi.listHeldBills()).items.find((row) => row.id === fromWeb.id)?.parcel_count).toBe(1);
    await posApi.deleteHeldBill(held.id);
    await posApi.deleteHeldBill(fromWeb.id);

    const table = await restaurantApi.createTable({ name: 'Parcel-' + run, seats: 2 });
    const order = await restaurantApi.openTableOrder(table.id, lines);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result, unmount } = await renderHook(() => {
      const cart = useOrderCart(table.id);
      return useBillParcels(preferences, cart.order, cart.lines.length > 0);
    }, { wrapper });
    try {
      await waitFor(() => expect(result.current.control).toBeTruthy(), { timeout: 10000 });
      expect(result.current.count).toBe(0);
      await act(async () => result.current.control!.onChange(1));
      const path = '/api/restaurant/orders/' + order.id;
      await waitFor(async () => expect((await web.call(path)).parcel_count).toBe(1), { timeout: 10000 });
      await web.call(path, { method: 'PUT', body: JSON.stringify({ parcel_count: 3 }) });
      await waitFor(() => expect(result.current.charge).toBe(30), { timeout: 15000 });
      const androidLayout = await restaurantApi.getLayout();
      const webLayout = await web.call('/api/restaurant/layout') as typeof androidLayout;
      for (const layout of [androidLayout, webLayout]) {
        expect(layout.flatMap((floor) => floor.tables).find((row) => row.id === table.id)?.active_order_total).toBe(280);
      }
      const sale = await restaurantApi.billOrder(order.id, { payment_method: 'cash', ...result.current.checkout });
      const invoice = await web.call('/api/invoices/' + sale.invoice_id);
      expect(invoice).toMatchObject({ total_amount: 280, parcel_count: 3, parcel_rate: 10, parcel_charge: 30 });
      const plain = await posApi.createInvoice({ lines, payment_method: 'cash', payment_type: 'paid' });
      expect(plain.total_amount).toBe(250);
      for (const bill of [invoice, plain]) {
        const before = printer.jobs.length;
        expect(await printInvoiceReceipt(bill.id)).toEqual({ ok: true });
        await waitForJob(printer.jobs, before + 1);
        const text = printer.jobs[before].toString('latin1');
        expect(text.includes('Parcel charges')).toBe(bill.id === invoice.id);
      }
    } finally {
      await unmount();
      client.clear();
    }
  });

});
