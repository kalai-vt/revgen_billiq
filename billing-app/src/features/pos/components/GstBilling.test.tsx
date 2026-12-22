import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render as rtlRender, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CartPanel } from '@/features/pos/components/CartPanel';
import { CheckoutPanel } from '@/features/pos/components/CheckoutPanel';
import { DEFAULT_CHECKOUT_CONFIG } from '@/features/pos/lib/checkoutElements';
import { computeGstCartTotals } from '@/features/pos/lib/gstCalc';
import type { CartLine } from '@/features/pos/hooks/useCart';
import type { Product } from '@/features/products/api';

function product(id: string, name: string, price: number, rate: number): Product {
  return {
    id,
    name,
    identifier_value: id.toUpperCase(),
    category_name: null,
    selling_price: price,
    tax_rate_percent: rate,
    unit: 'pcs',
  } as unknown as Product;
}

const LINES: CartLine[] = [
  { product: product('p5', 'Paddy seeds', 200, 5), quantity: 2, overridePrice: null },
  { product: product('p18', 'Pesticide', 300, 18), quantity: 1, overridePrice: null },
];

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['feature-flags'], {});
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
}

function checkoutProps(supplyType: 'intra' | 'inter', onOverrideChange = vi.fn()) {
  const { bill, totals } = computeGstCartTotals(LINES, {
    discountType: null,
    discountValue: 0,
    pricesIncludeTax: false,
    supplyType,
  });
  return {
    lines: LINES,
    discountType: null,
    discountValue: 0,
    onDiscountChange: vi.fn(),
    taxPercentage: totals.effectiveTaxPercentage,
    onTaxPercentageChange: vi.fn(),
    paymentMethod: 'cash' as const,
    onPaymentMethodChange: vi.fn(),
    paymentType: 'paid' as const,
    onPaymentTypeChange: vi.fn(),
    outstandingEnabled: false,
    paymentReference: '',
    onPaymentReferenceChange: vi.fn(),
    tableId: '__no_table__',
    onTableIdChange: vi.fn(),
    isTableMode: false,
    onPrintKot: vi.fn(),
    isPrintingKot: false,
    amountTendered: null,
    onAmountTenderedChange: vi.fn(),
    paidNow: null,
    onPaidNowChange: vi.fn(),
    dueDate: '',
    onDueDateChange: vi.fn(),
    customerName: '',
    onCustomerNameChange: vi.fn(),
    customerPhone: '',
    onCustomerPhoneChange: vi.fn(),
    totals,
    onCheckout: vi.fn(),
    isSubmitting: false,
    error: null,
    onHold: vi.fn(),
    isHolding: false,
    onPrintOrderBill: vi.fn(),
    allowDiscounts: true,
    enableCustomerSelection: false,
    customerId: null,
    selectedCustomer: null,
    onCustomerSelect: vi.fn(),
    checkoutConfig: DEFAULT_CHECKOUT_CONFIG,
    gst: { bill, autoSupplyType: supplyType, override: null, onOverrideChange },
  };
}

describe('CheckoutPanel on a Multiple GST till', () => {
  it('swaps Tax % for the tax type, and shows the taxable value with CGST and SGST', () => {
    render(<CheckoutPanel {...checkoutProps('intra')} />);
    expect(screen.queryByLabelText('Tax %')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Tax type' })).toHaveTextContent('CGST + SGST (auto)');
    // 400 at 5% + 300 at 18% = 700 taxable; CGST = SGST = 10 + 27 = 37.
    expect(screen.getByText('Taxable value').nextSibling).toHaveTextContent('₹700.00');
    expect(screen.getByText('CGST').nextSibling).toHaveTextContent('+₹37.00');
    expect(screen.getByText('SGST').nextSibling).toHaveTextContent('+₹37.00');
    expect(screen.queryByText('IGST')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /checkout · ₹774\.00/i })).toBeInTheDocument();
  });

  it('shows IGST alone for another state', () => {
    render(<CheckoutPanel {...checkoutProps('inter')} />);
    expect(screen.getByText('IGST').nextSibling).toHaveTextContent('+₹74.00');
    expect(screen.queryByText('CGST')).not.toBeInTheDocument();
  });

  it('lets the cashier override the tax type for one bill', async () => {
    const user = userEvent.setup();
    const onOverrideChange = vi.fn();
    render(<CheckoutPanel {...checkoutProps('intra', onOverrideChange)} />);
    await user.click(screen.getByRole('combobox', { name: 'Tax type' }));
    await user.click(await screen.findByRole('option', { name: 'IGST (other state)' }));
    expect(onOverrideChange).toHaveBeenCalledWith('inter');
  });

  it('keeps the GST split even when the shop hides the Tax control', () => {
    render(<CheckoutPanel {...checkoutProps('intra')} checkoutConfig={{ ...DEFAULT_CHECKOUT_CONFIG, tax: false }} />);
    expect(screen.queryByRole('combobox', { name: 'Tax type' })).not.toBeInTheDocument();
    expect(screen.getByText('CGST')).toBeInTheDocument();
  });
});

describe('CheckoutPanel on a Simple till', () => {
  it('is unchanged: Tax % input and one Tax line', () => {
    const props = checkoutProps('intra');
    render(<CheckoutPanel {...props} gst={null} />);
    expect(screen.getByLabelText('Tax %')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Tax type' })).not.toBeInTheDocument();
    expect(screen.queryByText('CGST')).not.toBeInTheDocument();
    expect(screen.getByText(/^Tax \(/)).toBeInTheDocument();
  });
});

describe('CartPanel on a Multiple GST till', () => {
  const cartProps = {
    lines: LINES,
    onQuantityChange: vi.fn(),
    onPriceChange: vi.fn(),
    onRemove: vi.fn(),
    onClear: vi.fn(),
    canOverridePrice: false,
  };

  it('adds GST % and GST columns and the rate-wise summary', () => {
    const { bill } = computeGstCartTotals(LINES, { discountType: null, discountValue: 0, pricesIncludeTax: false, supplyType: 'intra' });
    render(<CartPanel {...cartProps} gstBill={bill} />);
    for (const heading of ['Unit price', 'Qty', 'GST %', 'GST', 'Line total']) {
      expect(screen.getByText(heading, { selector: 'div' })).toBeInTheDocument();
    }
    // The cart's own cells (divs), not the summary table's.
    expect(screen.getByText('5%', { selector: 'div' })).toBeInTheDocument();
    expect(screen.getByText('₹20.00', { selector: 'div' })).toBeInTheDocument(); // 400 × 5%
    expect(screen.getByText('₹420.00', { selector: 'div' })).toBeInTheDocument();
    expect(screen.getByText('₹354.00', { selector: 'div' })).toBeInTheDocument(); // 300 + 18%

    const summary = screen.getByRole('table', { name: 'GST breakdown' });
    const rows = within(summary).getAllByRole('row');
    expect(rows.map((row) => row.textContent)).toEqual([
      'GST rateTaxableCGSTSGSTTotal GST',
      'GST 5%₹400.00₹10.00₹10.00₹20.00',
      'GST 18%₹300.00₹27.00₹27.00₹54.00',
      'Total₹700.00₹37.00₹37.00₹74.00',
    ]);
  });

  it('looks as it always has on the Simple till', () => {
    render(<CartPanel {...cartProps} />);
    expect(screen.queryByText('GST %')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'GST breakdown' })).not.toBeInTheDocument();
    expect(screen.getByText('₹400.00')).toBeInTheDocument();
  });
});
