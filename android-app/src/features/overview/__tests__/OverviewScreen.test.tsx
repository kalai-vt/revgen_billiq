/**
 * Renders the whole Overview tab against a realistic dashboard payload and checks that every
 * card shows up, that the view-drawn charts lay out without NaN/negative sizes once measured,
 * that tapping marks updates the readouts, and that the range picker refetches.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { DashboardData } from '@/features/analytics/api';
import type { Invoice } from '@/features/pos/api';
import type { Tenant } from '@/features/auth/api';
import { useAuthStore } from '~/lib/session';
import DashboardScreen from '../../../app/(app)/(tabs)/dashboard';

type Node = Awaited<ReturnType<typeof render>>['container'];

// Renders the whole screen; give it room when the machine is busy running other suites.
jest.setTimeout(60_000);

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false, replace: jest.fn() } }));
jest.mock('~/components/chrome', () => ({
  ...jest.requireActual('~/components/chrome'),
  BrandBar: () => null,
  ConnectionBanner: () => null,
}));
jest.mock('@/features/analytics/api', () => ({ getDashboard: jest.fn() }));
// Every module on (an empty map means nothing is switched off), so the restaurant tiles show.
jest.mock('@/features/settings/api', () => ({ ...jest.requireActual('@/features/settings/api'), getFeatureFlags: jest.fn(async () => ({})) }));
jest.mock('@/features/pos/api', () => ({ listInvoices: jest.fn() }));
jest.mock('@/features/restaurant/api', () => ({
  getLayout: jest.fn(async () => [
    {
      id: 'f1',
      name: 'Ground',
      tables: [
        { id: 't1', name: '1', is_active: true, status: 'occupied', active_order_total: 420 },
        { id: 't2', name: '2', is_active: true, status: 'available', active_order_total: null },
      ],
    },
  ]),
  listKots: jest.fn(async () => [{ id: 'k1', status: 'preparing' }]),
}));

const analytics = jest.requireMock('@/features/analytics/api') as { getDashboard: jest.Mock };
const restaurant = jest.requireMock('@/features/restaurant/api') as { getLayout: jest.Mock; listKots: jest.Mock };
const pos = jest.requireMock('@/features/pos/api') as { listInvoices: jest.Mock };

const hourly = Array.from({ length: 24 }, (_, hour) => ({
  hour,
  revenue: hour >= 8 && hour <= 14 ? (hour - 7) * 350 : 0,
  order_count: hour >= 8 && hour <= 14 ? hour - 6 : 0,
}));

const dashboard: DashboardData = {
  meta: { date_from: '2026-12-08', date_to: '2026-12-08', days: 1, granularity: 'day', preset: null },
  kpis: {
    total_sales: 9800,
    net_sales: 9500,
    total_orders: 35,
    average_order_value: 280,
    total_units_sold: 90,
    new_customers: 3,
    credit_sales: 0,
    cash_sales: 2800,
    card_payments: 1500,
    upi_payments: 5500,
    returned_orders: 0,
    returned_amount: 0,
    discount_amount: 240,
    tax_collected: 466,
    total_customers: 20,
    total_products: 40,
    outstanding_amount: 0,
  },
  sales_trend: [{ bucket_start: '2026-12-08', bucket_label: '08 Dec 2026', revenue: 9800, order_count: 35 }],
  hourly_sales: hourly,
  payment_methods: [
    { method: 'upi', amount: 5500, count: 20 },
    { method: 'cash', amount: 2800, count: 10 },
    { method: 'card', amount: 1500, count: 5 },
  ],
  top_products: [{ product_id: 'p1', name: 'Server Top Dosa', identifier_value: 'P1', qty_sold: 12, revenue: 1080 }],
  top_categories: [
    { category_id: 'c1', name: 'Tiffin', qty_sold: 40, revenue: 4200 },
    { category_id: 'c2', name: 'Beverages', qty_sold: 30, revenue: 1800 },
  ],
  sales_by_employee: [{ user_id: 'u1', name: 'Kalai', revenue: 9800, order_count: 35 }],
  tax_breakdown: [
    { tax_rate_percent: 5, taxable_amount: 9320, tax_amount: 466 },
    { tax_rate_percent: 0, taxable_amount: 0, tax_amount: 0 },
  ],
  discount_analysis: { total_discount: 240, discounted_invoice_count: 4, total_invoice_count: 35, avg_discount_percent: 6.5 },
  recent_invoices: [
    { id: 'i1', invoice_number: 'INV-000123', customer_name: null, total_amount: 336, payment_method: 'upi', status: 'paid', created_at: '2026-12-08T08:15:00' },
    { id: 'i2', invoice_number: 'INV-000122', customer_name: 'Ravi', total_amount: 120, payment_method: 'cash', status: 'paid', created_at: '2026-12-08T08:05:00' },
  ],
  customer_retention: { new_customers: 3, returning_customers: 9, retention_rate_percent: 75 },
  cash_flow_summary: { total_cash_in: 9800, by_method: [], daily: [] },
};

function billsToday(): Invoice[] {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: `it${i}`,
    product_id: `p${i}`,
    product_name: `Dish ${i}`,
    identifier_type: null,
    identifier_value: `D${i}`,
    quantity: i + 1,
    unit_price: 50,
    tax_rate_percent: 5,
    tax_amount: 0,
    line_subtotal: (i + 1) * 50,
    line_total: (i + 1) * 50,
    returned_quantity: 0,
  }));
  return [{ id: 'b1', status: 'paid', created_at: now.toISOString(), items } as unknown as Invoice];
}

async function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false, gcTime: Infinity } } });
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <QueryClientProvider client={client}>
        <DashboardScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

/** Jest has no layout pass: hand every measured box a phone-card width. */
async function measureAll(root: Node) {
  for (const node of root.queryAll((n) => typeof n.props.onLayout === 'function')) {
    await act(async () => node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 330, height: 180 } } }));
  }
}

function badNumbers(root: Node): string[] {
  const bad: string[] = [];
  const check = (style: unknown, where: string) => {
    if (!style) return;
    if (Array.isArray(style)) return style.forEach((s) => check(s, where));
    if (typeof style !== 'object') return;
    for (const [key, value] of Object.entries(style as Record<string, unknown>)) {
      if (typeof value === 'number' && (!Number.isFinite(value) || (['width', 'height'].includes(key) && value < 0))) bad.push(`${where}.${key}=${value}`);
      if (key === 'transform' && Array.isArray(value)) {
        for (const t of value) for (const v of Object.values(t as object)) if (typeof v === 'string' && /NaN|Infinity/.test(v)) bad.push(`${where}.transform=${v}`);
      }
    }
  };
  for (const node of root.queryAll(() => true)) check(node.props.style, String(node.type));
  return bad;
}

beforeEach(() => {
  analytics.getDashboard.mockReset().mockResolvedValue(dashboard);
  pos.listInvoices.mockReset().mockResolvedValue({ items: billsToday(), total: 1, page: 1, page_size: 100 });
  restaurant.getLayout.mockClear();
  restaurant.listKots.mockClear();
});

afterEach(() => {
  useAuthStore.setState({ tenant: null });
});

it('shows the hero, KPIs and all ten insight cards with real values', async () => {
  await renderScreen();
  await screen.findByText('Sales trend');
  for (const title of [
    'Orders by hour',
    'Payment methods',
    'Top 10 products',
    'Top categories',
    'Sales by staff',
    'Customers',
    'Discounts',
    'Tax summary',
    'Latest bills',
  ]) {
    expect(await screen.findByText(title)).toBeTruthy();
  }
  expect(screen.getAllByText('₹9,800.00').length).toBeGreaterThanOrEqual(1); // hero (and the one staff bar)
  expect(screen.getByText('Right now')).toBeTruthy();
  expect(screen.getByText('1 / 2')).toBeTruthy(); // tables in use
  expect(screen.getByText('Open kitchen tickets')).toBeTruthy();
  // Top 10 ranked from the bills (12 dishes → 10 rows, biggest first), not the server's top 5.
  expect(screen.getByText('Dish 11')).toBeTruthy();
  expect(screen.queryByText('Dish 1')).toBeNull();
  expect(screen.queryByText('Server Top Dosa')).toBeNull();
  // Tax: the zero-rate row with nothing in it is left out.
  expect(screen.getByText('5% GST')).toBeTruthy();
  expect(screen.queryByText('0% GST')).toBeNull();
  expect(screen.getByText('INV-000123')).toBeTruthy();
  expect(screen.getByText('Walk-in', { exact: false })).toBeTruthy();
});

it('shows a shop its counter numbers instead of tables and kitchen tickets', async () => {
  useAuthStore.setState({ tenant: { id: 't1', company_name: 'Tyre World', industry: 'retail', business_kind: 'retail' } as Tenant });
  await renderScreen();
  expect(await screen.findByText('At a glance')).toBeTruthy();
  expect(await screen.findByText('Items sold')).toBeTruthy();
  expect(screen.getByText('90')).toBeTruthy();
  expect(screen.getByText('New customers')).toBeTruthy();
  expect(screen.getByText('Returns')).toBeTruthy();
  expect(screen.queryByText('Tables in use')).toBeNull();
  expect(screen.queryByText('Open kitchen tickets')).toBeNull();
  // No polling of restaurant endpoints a shop can't use.
  expect(restaurant.getLayout).not.toHaveBeenCalled();
  expect(restaurant.listKots).not.toHaveBeenCalled();
});

it('lays the charts out with finite sizes once measured, and tapping marks updates the readouts', async () => {
  await renderScreen();
  await screen.findByText('Top 10 products');
  await measureAll(screen.container);
  expect(badNumbers(screen.container)).toEqual([]);

  // Peak hour by revenue is 2 PM (7 × 350 = ₹2,450).
  expect(screen.getByText('₹2,450.00')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('9 AM – 10 AM: ₹700.00'));
  expect(screen.getByText('₹700.00')).toBeTruthy();
  expect(screen.getByText('9 AM – 10 AM · 3 orders')).toBeTruthy();

  await fireEvent.press(screen.getByLabelText('10 AM – 11 AM: 4 orders'));
  expect(screen.getByText('4 orders')).toBeTruthy();

  // Payment legend row highlights its slice and puts its amount in the donut's centre.
  expect(screen.getByText('collected')).toBeTruthy();
  expect(screen.getByText('₹9.8K')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Card: ₹1,500.00, 15%'));
  expect(screen.queryByText('collected')).toBeNull();
  expect(screen.queryByText('₹9.8K')).toBeNull();
});

it('changing the range refetches every card for the new dates', async () => {
  await renderScreen();
  await screen.findByText('Sales trend');
  analytics.getDashboard.mockResolvedValue({
    ...dashboard,
    meta: { ...dashboard.meta, days: 7 },
    hourly_sales: [],
    sales_trend: [
      { bucket_start: '2026-12-07', bucket_label: '07 Dec 2026', revenue: 5000, order_count: 20 },
      { bucket_start: '2026-12-08', bucket_label: '08 Dec 2026', revenue: 9800, order_count: 35 },
    ],
  });
  await fireEvent.press(screen.getByLabelText('Date range: Today. Change'));
  await fireEvent.press(screen.getByText('Last 7 days'));
  await waitFor(() => expect(screen.getByText('Orders per day')).toBeTruthy());
  const [from, to] = analytics.getDashboard.mock.calls[analytics.getDashboard.mock.calls.length - 1];
  expect(from < to).toBe(true);
  await measureAll(screen.container);
  expect(badNumbers(screen.container)).toEqual([]);
});

it('falls back to the server top 5 when a range has too many bills to rank', async () => {
  pos.listInvoices.mockResolvedValue({ items: Array.from({ length: 100 }, () => billsToday()[0]), total: 5000, page: 1, page_size: 100 });
  await renderScreen();
  expect(await screen.findByText('Server Top Dosa')).toBeTruthy();
  await waitFor(() => expect(pos.listInvoices).toHaveBeenCalledTimes(10));
  expect(screen.getByText('Top products')).toBeTruthy();
});
