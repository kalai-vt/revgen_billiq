import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as posApi from '@/features/pos/api';
import * as productsApi from '@/features/products/api';
import * as restaurantApi from '@/features/restaurant/api';
import { useCartStore } from '@/features/pos/store/cartStore';
import BillingScreen from '../app/(app)/(tabs)/billing';
import OrderScreen from '../app/(app)/order/[id]';
import TakeawayScreen from '../app/(app)/takeaway';
import { KotNotesConfiguration } from '~/components/KotNotesConfiguration';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { setServerUrl } from '~/lib/serverConfig';
import { useAuthStore } from '~/lib/session';
import { describeE2E, E2E_EMAIL, E2E_PASSWORD, E2E_URL, nodeFetch, routeNativeTcpToNode, startFakePrinter, waitForJob, webSession } from '~/testing/e2e';

let mockOrderId: string;
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: mockOrderId }),
  usePreventRemove: jest.fn(),
  useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
}));
jest.mock('~/lib/layout', () => ({
  useLayout: () => ({ width: 390, height: 844, isTablet: false, twoPane: false, gutter: 14 }),
  columnsFor: () => 2,
}));

jest.setTimeout(60_000);
configure({ asyncUtilTimeout: 6000 });

describeE2E('Android restaurant billing screens against BillIQ', () => {
  const run = Date.now().toString(36);
  const previousFetch = globalThis.fetch;
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = (children: ReactNode) => (
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    }}>
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    </SafeAreaProvider>
  );
  let meal: productsApi.Product;
  let replacement: productsApi.Product;
  const addon = 'UI Extra Cheese ' + run;

  beforeAll(async () => {
    globalThis.fetch = nodeFetch as typeof fetch;
    await setServerUrl(E2E_URL!);
    await useAuthStore.getState().login(E2E_EMAIL, E2E_PASSWORD, false);
    useDevicePrinters.setState({ autoPrintKot: false, autoPrintReceipt: false });
    meal = await productsApi.createProduct({
      name: 'UI Burger ' + run, identifier_value: 'UIM-' + run, identifier_type: 'sku', cost_price: 50, selling_price: 100, tax_rate_percent: 0,
    });
    replacement = await productsApi.createProduct({
      name: 'UI Replacement ' + run, identifier_value: 'UIR-' + run, identifier_type: 'sku', cost_price: 35, selling_price: 80, tax_rate_percent: 0,
    });
    const web = await webSession();
    await web.call('/api/restaurant/modifiers', {
      method: 'POST', body: JSON.stringify({ kind: 'addon', name: addon, rate: 10, max_quantity: 2, product_ids: [meal.id] }),
    });
  });

  afterEach(async () => {
    await act(() => {
      cache.clear();
      useCartStore.getState().clear();
    });
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await useAuthStore.getState().logout();
    globalThis.fetch = previousFetch;
  });

  it('selects a Web-configured add-on, holds and resumes the bill, and checks out with Cash and UPI', async () => {
    const initialCount = (await posApi.getHeldBillCount()).total;
    const ui = await render(wrap(<BillingScreen />));
    await fireEvent.changeText(await screen.findByPlaceholderText('Search items, codes or barcodes'), meal.name);
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`Add .*${meal.name}`) }));
    await fireEvent.press(await screen.findByRole('button', { name: /^View bill:/ }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit options' }));
    await fireEvent.press(await screen.findByLabelText(`Increase ${addon}`));
    await fireEvent.press(screen.getByRole('button', { name: 'Save options' }));
    await screen.findByText(new RegExp(addon));
    await fireEvent.press(screen.getByText(meal.name));
    await fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: /^Checkout .*110\.00$/ })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Hold' }));
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^Hold Bills, ${initialCount + 1} pending`) }));
    await fireEvent.press((await screen.findAllByRole('button', { name: 'Resume' }))[0]);
    await screen.findByText(new RegExp(addon));

    await fireEvent.press(screen.getByRole('button', { name: 'Payment' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Split payment' }));
    const methods = screen.getAllByRole('button', { name: 'UPI' });
    await fireEvent.press(methods[methods.length - 1]);
    await fireEvent.changeText(screen.getByLabelText('Payment amount 1'), '40');
    await fireEvent.changeText(screen.getByLabelText('Payment amount 2'), '70');
    await fireEvent.press(screen.getByRole('button', { name: /^Checkout / }));
    await waitFor(async () => expect((await posApi.getHeldBillCount()).total).toBe(initialCount));

    const web = await webSession();
    const invoices = await web.call('/api/invoices');
    const id = invoices.items[0].id;
    const invoice = await web.call(`/api/invoices/${id}`);
    expect(invoice.total_amount).toBe(110);
    expect(invoice.items[0].restaurant_snapshot.addons[0].name).toBe(addon);
    expect(invoice.payment_legs.map((leg: { payment_method: string; amount: number }) => [leg.payment_method, leg.amount]))
      .toEqual(expect.arrayContaining([['cash', 40], ['upi', 70]]));
    await ui.unmount();
  });

  it('shows a Web-created takeaway, cancels a sent line, sends the replacement, and cancels the full order', async () => {
    const web = await webSession();
    const count = (await restaurantApi.getTakeawayBillCount()).open_count;
    const order = await web.call('/api/restaurant/orders', {
      method: 'POST', body: JSON.stringify({ order_type: 'takeaway', items: [{ product_id: meal.id, quantity: 1 }] }),
    });
    mockOrderId = order.id;
    await web.call(`/api/restaurant/orders/${order.id}/kot`, { method: 'POST', body: '{}' });
    const billing = await render(wrap(<BillingScreen />));
    await screen.findByRole('button', { name: new RegExp(`^Takeaway, ${count + 1} open`) });
    await billing.unmount();

    const takeaway = await render(wrap(<TakeawayScreen />));
    expect(await screen.findByText(order.order_number)).toBeTruthy();
    await takeaway.unmount();
    const orderPage = await render(wrap(<OrderScreen />));
    await fireEvent.press(await screen.findByRole('button', { name: /^View (bill|order):/i }));
    await fireEvent.press(await screen.findByRole('button', { name: `Cancel / replace ${meal.name}` }));
    await fireEvent.changeText(screen.getByLabelText('Cancellation reason'), 'Customer requested a replacement');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm cancellation' }));
    await waitFor(async () => expect((await restaurantApi.getOrder(order.id)).items[0].is_cancelled).toBe(true));

    await fireEvent.press(screen.getAllByRole('button', { name: 'Menu' })[0]);
    await fireEvent.changeText(await screen.findByPlaceholderText('Search items, codes or barcodes'), replacement.name);
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`Add .*${replacement.name}`) }));
    await fireEvent.press(await screen.findByRole('button', { name: /^View (bill|order):/i }));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send to kitchen/i }));
    await waitFor(async () => expect((await restaurantApi.getOrder(order.id)).kots).toHaveLength(3));

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel order' }));
    await fireEvent.changeText(screen.getByPlaceholderText('Cancellation reason'), 'Customer cancelled order');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm cancellation' }));
    await waitFor(async () => expect((await restaurantApi.getOrder(order.id)).status).toBe('cancelled'));
    expect((await web.call('/api/restaurant/takeaway/count')).open_count).toBe(count);
    await orderPage.unmount();
  });

  (process.env.BILLIQ_E2E_KOT_NOTES === '1' ? it : it.skip)('configures quick instructions and prints them below the Android order item', async () => {
    const web = await webSession();
    const settings = await render(wrap(<KotNotesConfiguration />));
    await fireEvent.press(await screen.findByRole('button', { name: 'Add quick instruction' }));
    const label = 'Small glass ' + run;
    await fireEvent.changeText(screen.getByLabelText('Instruction'), label);
    await fireEvent.press(screen.getByRole('button', { name: 'Save instruction' }));
    await screen.findByText(label);

    await fireEvent.press(screen.getByRole('button', { name: `Edit ${label}` }));
    const revised = 'Small cup ' + run;
    await fireEvent.changeText(screen.getByLabelText('Instruction'), revised);
    await fireEvent(screen.getByLabelText('Enabled'), 'valueChange', false);
    await fireEvent.press(screen.getByRole('button', { name: 'Save instruction' }));
    await screen.findByText(revised);
    const catalog = await web.call('/api/restaurant/kot-quick-instructions');
    expect(catalog.items.find((item: { label: string }) => item.label === revised)?.enabled).toBe(false);
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, actions) => {
      actions?.find((action) => action.style === 'destructive')?.onPress?.();
    });
    await fireEvent.press(screen.getByRole('button', { name: `Delete ${revised}` }));
    await waitFor(() => expect(screen.queryByText(revised)).toBeNull());
    await settings.unmount();

    const order = await web.call('/api/restaurant/orders', {
      method: 'POST', body: JSON.stringify({ order_type: 'takeaway', items: [
        { product_id: meal.id, quantity: 1 }, { product_id: replacement.id, quantity: 1 },
      ] }),
    });
    mockOrderId = order.id;
    const printer = await startFakePrinter();
    routeNativeTcpToNode();
    await web.call('/api/printing/config/kot', {
      method: 'PUT',
      body: JSON.stringify({ enabled: true, connection_type: 'lan', ip_address: '127.0.0.1', port: printer.port }),
    });
    const previousPrinter = useDevicePrinters.getState().kot;
    useDevicePrinters.setState({ autoPrintKot: true, kot: { kind: 'lan', host: '127.0.0.1', port: printer.port, name: 'QC kitchen' } });
    const view = await render(wrap(<OrderScreen />));
    try {
      await fireEvent.press(await screen.findByRole('button', { name: /^View order:/ }));
      await fireEvent.press(screen.getAllByText('Add note')[0]);
      await fireEvent.press(await screen.findByRole('button', { name: 'Quick Instructions' }));
      await fireEvent.press(screen.getByRole('checkbox', { name: 'No Sugar' }));
      await fireEvent.press(screen.getByRole('checkbox', { name: 'Without Ice' }));
      await fireEvent.changeText(screen.getByLabelText('Custom Note'), 'Tall glass please');
      await fireEvent.press(screen.getByRole('button', { name: 'Save notes' }));
      await screen.findByText(/Tall glass please/);
      await fireEvent.press(screen.getByRole('button', { name: /^Send to kitchen/i }));
      await waitForJob(printer.jobs, 1);
      const text = printer.jobs[0].toString('latin1');
      expect(text).toContain('>> No Sugar');
      expect(text).toContain('>> Without Ice');
      expect(text).toContain('>> Tall glass please');
      expect(text.indexOf('No Sugar')).toBeGreaterThan(text.indexOf(meal.name));
      expect(text.indexOf(replacement.name)).toBeGreaterThan(text.indexOf('Tall glass please'));
      const updated = await web.call(`/api/restaurant/orders/${order.id}`);
      expect(updated.kots[0].items[0].notes).toBe('PARCEL\nNo Sugar\nWithout Ice\nTall glass please');
      expect(updated.kots[0].items[1].notes).toBe('PARCEL');
    } finally {
      await view.unmount();
      useDevicePrinters.setState({ autoPrintKot: false, kot: previousPrinter });
      await printer.close();
    }
  });

  (process.env.BILLIQ_E2E_KOT_NOTES === 'manual' ? it : it.skip)('keeps Android manual notes available when quick instructions is disabled', async () => {
    expect((await restaurantApi.getKotNotesConfiguration()).enabled).toBe(false);
    const order = await restaurantApi.createOrder({
      order_type: 'takeaway', items: [{ product_id: meal.id, quantity: 1 }],
    });
    mockOrderId = order.id;
    const view = await render(wrap(<OrderScreen />));
    await fireEvent.press(await screen.findByRole('button', { name: /^View order:/ }));
    await fireEvent.press(await screen.findByText('Add note'));
    expect(screen.queryByRole('button', { name: 'Quick Instructions' })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Kitchen note'), 'Keep warm');
    await fireEvent.press(screen.getByRole('button', { name: 'Save notes' }));
    await screen.findByText('Keep warm');
    await fireEvent.press(screen.getByRole('button', { name: /^Send to kitchen/i }));
    const web = await webSession();
    await waitFor(async () => {
      const updated = await web.call(`/api/restaurant/orders/${order.id}`);
      expect(updated.kots[0]?.items[0].notes).toBe('PARCEL\nKeep warm');
    });
    await view.unmount();
  });

  it('discards a resumed counter bill and removes its hold badge', async () => {
    const count = (await posApi.getHeldBillCount()).total;
    await posApi.holdBill({ lines: [{ product_id: meal.id, quantity: 1 }], payment_method: 'cash' });
    const ui = await render(wrap(<BillingScreen />));
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^Hold Bills, ${count + 1} pending`) }));
    await fireEvent.press((await screen.findAllByRole('button', { name: 'Resume' }))[0]);
    const confirm = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel bill' }));
    expect(confirm).toHaveBeenCalled();
    await waitFor(async () => expect((await posApi.getHeldBillCount()).total).toBe(count));
    await act(async () => { await ui.unmount(); });
  });
});
