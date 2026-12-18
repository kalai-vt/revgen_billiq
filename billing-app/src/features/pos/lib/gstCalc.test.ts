import { describe, expect, it } from 'vitest';
import { autoSupplyType, computeGstBill, customerStateCode, type SupplyType } from '@/features/pos/lib/gstCalc';
import type { DiscountType } from '@/features/pos/api';
import cases from '@/features/pos/lib/gstCases.json';

interface SharedCase {
  name: string;
  input: {
    lines: { unit_price: number; quantity: number; rate: number }[];
    discount_type: DiscountType;
    discount_value: number;
    prices_include_tax: boolean;
    supply_type: SupplyType;
  };
  expected: {
    supply_type: SupplyType;
    prices_include_tax: boolean;
    subtotal: number;
    discount: number;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    tax: number;
    total: number;
    lines: { rate: number; amount: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number; total: number }[];
    breakdown: { rate: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number }[];
  };
}

describe('computeGstBill', () => {
  // The same cases backend/tests/test_gst_billing.py runs app/core/gst.py against: the till's
  // preview and the saved bill must agree to the paisa.
  it.each(cases as SharedCase[])('matches the server: $name', ({ input, expected }) => {
    const bill = computeGstBill(
      input.lines.map((line) => ({ unitPrice: line.unit_price, quantity: line.quantity, rate: line.rate })),
      {
        discountType: input.discount_type,
        discountValue: input.discount_value,
        pricesIncludeTax: input.prices_include_tax,
        supplyType: input.supply_type,
      },
    );
    expect(bill).toEqual({
      supplyType: expected.supply_type,
      pricesIncludeTax: expected.prices_include_tax,
      subtotal: expected.subtotal,
      discount: expected.discount,
      taxable: expected.taxable,
      cgst: expected.cgst,
      sgst: expected.sgst,
      igst: expected.igst,
      tax: expected.tax,
      total: expected.total,
      lines: expected.lines,
      breakdown: expected.breakdown,
    });
  });

  it('works the mockup bill: 5%, 12% and 18% on one bill', () => {
    const bill = computeGstBill(
      [
        { unitPrice: 100, quantity: 1, rate: 5 },
        { unitPrice: 500, quantity: 1, rate: 18 },
        { unitPrice: 200, quantity: 1, rate: 12 },
      ],
      { discountType: null, discountValue: 0, pricesIncludeTax: false, supplyType: 'intra' },
    );
    expect([bill.taxable, bill.cgst, bill.sgst, bill.total]).toEqual([800, 59.5, 59.5, 919]);
    expect(bill.breakdown.map((row) => [row.rate, row.tax])).toEqual([
      [5, 5],
      [12, 24],
      [18, 90],
    ]);
  });
});

describe('supply type', () => {
  it('is IGST only when both states are known and differ', () => {
    expect(autoSupplyType('33', '33')).toBe('intra');
    expect(autoSupplyType('33', '29')).toBe('inter');
    expect(autoSupplyType('33', null)).toBe('intra');
    expect(autoSupplyType(null, '29')).toBe('intra');
  });

  it("reads a customer's state from the GSTIN when none is saved", () => {
    expect(customerStateCode({ state_code: null, gstin: '29ABCDE1234F1Z5' })).toBe('29');
    expect(customerStateCode({ state_code: '32', gstin: '29ABCDE1234F1Z5' })).toBe('32');
    expect(customerStateCode({ state_code: null, gstin: null })).toBeNull();
  });
});
