/**
 * The billing page picks its screen from the shop's billing_layout (set by RevGenIQ admins): it
 * draws nothing until the shop's preferences arrive, never the wrong screen and never both, and a
 * Multiple GST till sends the server what it needs (no bill-wide tax %, the cashier's tax type
 * only when they picked one).
 *
 * The cart, checkout and search panels are stubbed so these tests watch the page's own decisions:
 * which props each panel gets and what checkout posts.
 */
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { HeldBill } from '@/features/pos/api';
import type { BusinessPreferences } from '@/features/settings/api';
import type { CartLine } from '@/features/pos/hooks/useCart';
import type { Product } from '@/features/products/api';
import type { Customer } from '@/features/customers/api';
import type { CheckoutGstMode } from '@/features/pos/components/CheckoutPanel';
import type { GstBill } from '@/features/pos/lib/gstCalc';
import { useCartStore } from '@/features/pos/store/cartStore';

function product(id: string, name: string, price: number, rate: number): Product {
  return { id, name, identifier_value: id, selling_price: price, tax_rate_percent: rate, unit: 'pcs' } as unknown as Product;
}

const LINES: CartLine[] = [
  { product: product('p5', 'Seeds', 100, 5), quantity: 1, overridePrice: null },
  { product: product('p12', 'Sprayer', 100, 12), quantity: 1, overridePrice: null },
  { product: product('p18', 'Pesticide', 100, 18), quantity: 1, overridePrice: null },
];

const cart = {
  lines: LINES,
  addProduct: vi.fn(),
  setQuantity: vi.fn(),
  setPrice: vi.fn(),
  removeLine: vi.fn(),
  clear: vi.fn(),
  setLines: vi.fn(),
  order: null,
  isTableMode: false,
  isSyncing: false,
};

const createInvoice = vi.fn();

// What the stubbed panels were last rendered with.
const seen: {
  cart?: { gstBill?: GstBill | null; onClear?: () => void };
  resume?: (bill: HeldBill) => void;
  checkout?: {
    onHold: () => void;
    parcel?: { count: number; onChange: (count: number) => void } | null;
    gst?: CheckoutGstMode | null;
    totals: { total: number; taxAmount: number };
    onCheckout: () => void;
    onCustomerSelect: (customer: Customer | null) => void;
  };
} = {};

vi.mock('@/features/settings/api', () => ({
  getBusinessPreferences: vi.fn(),
  getCheckoutConfig: vi.fn().mockResolvedValue({ config: {} }),
}));
vi.mock('@/features/pos/api', () => ({
  listHeldBills: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  getHeldBillCount: vi.fn(),
  holdBill: vi.fn(),
  deleteHeldBill: vi.fn(),
  getInvoice: vi.fn(),
}));
vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ canOverridePrice: true }) }));
vi.mock('@/features/pos/hooks/useOrderCart', () => ({ useOrderCart: () => cart }));
vi.mock('@/features/settings/hooks/useFeatureFlags', () => ({ useFeatureFlag: vi.fn() }));
vi.mock('@/features/restaurant/api', () => ({ getTakeawayBillCount: vi.fn() }));
vi.mock('@/features/pos/hooks/useCreateInvoice', () => ({
  useCreateInvoice: () => ({ mutateAsync: createInvoice, isPending: false }),
}));
vi.mock('@/features/pos/hooks/useKeyboardShortcuts', () => ({ useKeyboardShortcuts: () => undefined }));
vi.mock('@/components/layout/pageActions', () => ({ PageHeaderAction: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/features/pos/components/ProductSearchPanel', () => ({ ProductSearchPanel: () => null }));
vi.mock('@/features/pos/components/HeldBillsDialog', () => ({ HeldBillsDialog: ({ onResume }: { onResume: (bill: HeldBill) => void }) => { seen.resume = onResume; return null; } }));
vi.mock('@/features/pos/components/InvoiceSuccessDialog', () => ({ InvoiceSuccessDialog: () => null }));
vi.mock('@/features/pos/components/ChangeTableDialog', () => ({ ChangeTableDialog: () => null }));
vi.mock('@/features/pos/components/CartPanel', () => ({
  CartPanel: (props: { gstBill?: GstBill | null }) => {
    seen.cart = props;
    return <div data-testid="cart">{props.gstBill ? 'gst-cart' : 'simple-cart'}</div>;
  },
}));
vi.mock('@/features/pos/components/CheckoutPanel', () => ({
  CheckoutPanel: (props: NonNullable<typeof seen.checkout>) => {
    seen.checkout = props;
    return <div data-testid="checkout">{props.gst ? 'gst-checkout' : 'simple-checkout'}</div>;
  },
}));

const settingsApi = await import('@/features/settings/api');
const posApi = await import('@/features/pos/api');
const restaurantApi = await import('@/features/restaurant/api');
const { useFeatureFlag } = await import('@/features/settings/hooks/useFeatureFlags');
const { POSPage } = await import('./POSPage');

function preferences(overrides: Partial<BusinessPreferences> = {}): BusinessPreferences {
  return {
    default_tax_percent: 0,
    allow_discounts: true,
    auto_print_after_checkout: false,
    auto_print_printer_name: null,
    auto_print_paper_size: '80mm',
    auto_print_device_mode: null,
    upi_vpa: null,
    upi_merchant_name: null,
    kot_printer_name: null,
    kot_paper_size: '80mm',
    enable_barcode: true,
    enable_customer_selection: true,
    default_payment_method: 'cash',
    decimal_precision: 2,
    date_format: 'DD/MM/YYYY',
    billing_layout: 'simple',
    prices_include_tax: false,
    shop_state_code: '33',
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<POSPage />, {
    wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter><QueryClientProvider client={client}>{children}</QueryClientProvider></MemoryRouter>,
  });
}

beforeEach(() => {
  useCartStore.getState().clear();
  cart.clear.mockImplementation(() => useCartStore.getState().clear());
  vi.mocked(useFeatureFlag).mockReturnValue(false);
  vi.mocked(posApi.getHeldBillCount).mockReset().mockResolvedValue({ total: 0 });
  vi.mocked(restaurantApi.getTakeawayBillCount).mockReset().mockResolvedValue({ open_count: 0 });
  seen.cart = undefined;
  seen.checkout = undefined;
  createInvoice.mockReset().mockResolvedValue({ id: 'inv-1' });
  vi.mocked(settingsApi.getBusinessPreferences).mockReset();
});

it('shows separate linked counts and hides the numbers for empty order lists', async () => {
  vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(preferences());
  vi.mocked(useFeatureFlag).mockImplementation((flag) => flag === 'restaurant');
  vi.mocked(posApi.getHeldBillCount).mockResolvedValue({ total: 3 });
  vi.mocked(restaurantApi.getTakeawayBillCount).mockResolvedValue({ open_count: 5 });
  const first = renderPage();
  const hold = await screen.findByRole('button', { name: 'Hold Bills 3 pending bills' });
  const takeaway = await screen.findByRole('link', { name: 'Takeaway 5 open orders' });
  expect(hold.querySelector('[data-slot="badge"]')).toHaveTextContent('3');
  expect(takeaway.querySelector('[data-slot="badge"]')).toHaveTextContent('5');
  expect(takeaway).toHaveAttribute('href', '/restaurant/takeaway');
  first.unmount();

  vi.mocked(posApi.getHeldBillCount).mockResolvedValue({ total: 0 });
  vi.mocked(restaurantApi.getTakeawayBillCount).mockResolvedValue({ open_count: 0 });
  renderPage();
  expect((await screen.findByRole('button', { name: 'Hold Bills' })).querySelector('[data-slot="badge"]')).toBeNull();
  expect(screen.getByRole('link', { name: 'Takeaway' }).querySelector('[data-slot="badge"]')).toBeNull();
});

describe('billing layout selection', () => {
  it('draws no billing screen at all until the shop’s layout is known', async () => {
    let resolve!: (value: BusinessPreferences) => void;
    vi.mocked(settingsApi.getBusinessPreferences).mockReturnValue(new Promise((r) => (resolve = r)));
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading billing');
    expect(screen.queryByTestId('cart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('checkout')).not.toBeInTheDocument();

    await act(async () => resolve(preferences({ billing_layout: 'multi_gst' })));
    // Straight to the right screen — the Simple one never appeared in between.
    expect(await screen.findByTestId('checkout')).toHaveTextContent('gst-checkout');
    expect(screen.getByTestId('cart')).toHaveTextContent('gst-cart');
    expect(screen.queryByText('simple-checkout')).not.toBeInTheDocument();
  });

  it('offers a retry, not a guessed screen, when the layout can’t be loaded', async () => {
    vi.mocked(settingsApi.getBusinessPreferences).mockRejectedValue(new Error('offline'));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByTestId('checkout')).not.toBeInTheDocument();
  });

  it('keeps today’s Simple screen for a Simple shop, and for an older server that sends no layout', async () => {
    const legacy = preferences();
    delete legacy.billing_layout;
    vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(legacy);
    renderPage();
    expect(await screen.findByTestId('checkout')).toHaveTextContent('simple-checkout');
    expect(screen.getByTestId('cart')).toHaveTextContent('simple-cart');
    expect(seen.checkout?.gst).toBeFalsy();
  });
});

describe('Multiple GST till', () => {
  it('prices 5%, 12% and 18% items on one bill, grouped by rate, as CGST + SGST', async () => {
    vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(preferences({ billing_layout: 'multi_gst' }));
    renderPage();
    await screen.findByTestId('checkout');

    const bill = seen.checkout!.gst!.bill;
    expect(bill.supplyType).toBe('intra');
    expect(bill.breakdown.map((row) => [row.rate, row.cgst, row.sgst, row.igst])).toEqual([
      [5, 2.5, 2.5, 0],
      [12, 6, 6, 0],
      [18, 9, 9, 0],
    ]);
    expect(seen.checkout!.totals.taxAmount).toBe(35);
    expect(seen.checkout!.totals.total).toBe(335);
    expect(seen.cart!.gstBill!.lines.map((line) => line.tax)).toEqual([5, 12, 18]);
  });

  it('never sends a bill-wide tax %, and leaves the tax type to the server unless the cashier picks one', async () => {
    vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(preferences({ billing_layout: 'multi_gst' }));
    renderPage();
    await screen.findByTestId('checkout');

    await act(async () => seen.checkout!.onCheckout());
    expect(createInvoice).toHaveBeenCalledTimes(1);
    const automatic = createInvoice.mock.calls[0][0];
    expect(automatic.tax_percentage).toBeNull();
    expect(automatic).not.toHaveProperty('supply_type');

    await act(async () => seen.checkout!.gst!.onOverrideChange('inter'));
    expect(seen.checkout!.gst!.bill.supplyType).toBe('inter');
    expect(seen.checkout!.gst!.bill.igst).toBe(35);
    await act(async () => seen.checkout!.onCheckout());
    expect(createInvoice.mock.calls[1][0]).toMatchObject({ tax_percentage: null, supply_type: 'inter' });
  });

  it('bills IGST on its own when the customer’s GSTIN is from another state', async () => {
    vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(preferences({ billing_layout: 'multi_gst' }));
    renderPage();
    await screen.findByTestId('checkout');
    expect(seen.checkout!.gst!.autoSupplyType).toBe('intra');

    await act(async () =>
      seen.checkout!.onCustomerSelect({ id: 'c1', name: 'Karnataka Agro', mobile: null, gstin: '29ABCDE1234F1Z5' } as Customer),
    );
    await waitFor(() => expect(seen.checkout!.gst!.autoSupplyType).toBe('inter'));
    expect(seen.checkout!.gst!.bill.cgst).toBe(0);
    expect(seen.checkout!.gst!.bill.igst).toBe(35);
  });

  it('takes the GST out of the price, not on top, when prices include GST', async () => {
    vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(
      preferences({ billing_layout: 'multi_gst', prices_include_tax: true }),
    );
    renderPage();
    await screen.findByTestId('checkout');
    const { totals, gst } = seen.checkout!;
    expect(totals.total).toBe(300);
    // 100 incl. 5% → 95.24 + 2.38 + 2.38; 12% → 89.28 + 5.36 + 5.36; 18% → 84.74 + 7.63 + 7.63
    // (each half rounded on its own, so CGST always equals SGST).
    expect(gst!.bill.taxable).toBe(269.26);
    expect(gst!.bill.tax).toBe(30.74);
  });
});

describe('Simple till', () => {
  it('posts exactly what it always has', async () => {
    vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(preferences());
    renderPage();
    await screen.findByTestId('checkout');
    await act(async () => seen.checkout!.onCheckout());
    const payload = createInvoice.mock.calls[0][0];
    expect(payload.tax_percentage).toBeNull();
    expect(payload).not.toHaveProperty('supply_type');
    // Each line at its own rate, one bill-level tax line (5 + 12 + 18).
    expect(seen.checkout!.totals.taxAmount).toBe(35);
  });
});

it('holds and resumes parcels without changing GST, then clears the selection after checkout', async () => {
  const api = await import('@/features/pos/api');
  vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(
    preferences({ billing_layout: 'multi_gst', parcel_charge_enabled: true, parcel_charge_amount: 10 }),
  );
  const bill = {
    id: 'held-1', parcel_count: 3, discount_type: null, discount_value: 0, tax_percentage: null,
    lines: LINES.map((line) => ({ product: line.product, quantity: line.quantity, unit_price: null })),
    payment_method: 'cash',
  } as HeldBill;
  vi.mocked(api.holdBill).mockResolvedValue(bill);
  vi.mocked(api.deleteHeldBill).mockResolvedValue(undefined);
  renderPage();
  await screen.findByTestId('checkout');
  expect(seen.checkout!.parcel?.count).toBe(0);
  await act(async () => seen.checkout!.parcel!.onChange(3));
  expect(seen.checkout!.totals).toMatchObject({ total: 365, taxAmount: 35 });
  await act(async () => seen.checkout!.onHold());
  await waitFor(() => expect(api.holdBill).toHaveBeenCalledWith(expect.objectContaining({ parcel_count: 3 }), null));
  await waitFor(() => expect(seen.checkout!.parcel?.count).toBe(0));
  await act(async () => seen.resume!(bill));
  expect(seen.checkout!.parcel?.count).toBe(3);
  await act(async () => seen.checkout!.onHold());
  await waitFor(() => expect(api.holdBill).toHaveBeenCalledWith(expect.objectContaining({ parcel_count: 3 }), 'held-1'));
  await act(async () => seen.resume!(bill));
  await act(async () => seen.checkout!.onCheckout());
  expect(createInvoice).toHaveBeenCalledWith(expect.objectContaining({ parcel_count: 3, parcel_rate: 10, held_bill_id: 'held-1' }));
  expect(seen.checkout!.parcel?.count).toBe(0);
  expect(api.deleteHeldBill).not.toHaveBeenCalled();
});

it('clears parcel choices with the cart and starts again at zero', async () => {
  vi.mocked(settingsApi.getBusinessPreferences).mockResolvedValue(
    preferences({ parcel_charge_enabled: true, parcel_charge_amount: 10 }),
  );
  renderPage();
  await screen.findByTestId('checkout');
  await act(async () => seen.checkout!.parcel!.onChange(2));
  expect(seen.checkout!.totals.total).toBe(355);
  await act(async () => seen.cart!.onClear!());
  expect(seen.checkout!.parcel?.count).toBe(0);
  expect(seen.checkout!.totals.total).toBe(335);
});
