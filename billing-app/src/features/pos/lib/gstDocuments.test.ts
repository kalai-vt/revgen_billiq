/**
 * A Multiple GST bill reads the same everywhere it is shown: the thermal receipt, the on-screen /
 * A4 preview, the return receipt and the order bill all use the bill's own stored CGST/SGST/IGST
 * and its rate-wise summary, never a guessed 50/50 split. Simple bills keep their old output.
 */
import { describe, expect, it } from 'vitest';
import type { Invoice, Return } from '@/features/pos/api';
import type { Settings } from '@/features/settings/api';
import type { CartLine } from '@/features/pos/hooks/useCart';
import type { Product } from '@/features/products/api';
import { buildInvoiceReceiptPayload, buildProvisionalReceiptPayload } from '@/features/pos/lib/silentPrint';
import { buildReceiptCommands } from '@/lib/printing/escpos';
import { invoiceToPreviewData, returnToPreviewData } from '@/features/invoice-designer/lib/mapInvoiceToPreviewData';
import { buildProvisionalBillSnapshot, provisionalBillToPreviewData } from '@/features/pos/lib/provisionalBill';
import { computeGstCartTotals } from '@/features/pos/lib/gstCalc';

const settings = { currency: 'INR', decimal_precision: 2, gst_number: '33AAAAA0000A1Z5', receipt_footer: null } as Settings;
const ctx = { settings, template: undefined, promotionContent: null, tenant: null };

function item(id: string, rate: number, taxable: number, cgst: number, sgst: number, igst: number) {
  const tax = cgst + sgst + igst;
  return {
    id,
    product_id: id,
    product_name: `Item ${rate}%`,
    identifier_type: null,
    identifier_value: id,
    quantity: 1,
    unit: 'pcs',
    unit_price: taxable,
    tax_rate_percent: rate,
    tax_amount: tax,
    line_subtotal: taxable,
    line_total: taxable + tax,
    returned_quantity: 0,
    taxable_amount: taxable,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
  };
}

const gstInvoice = {
  id: 'inv-1',
  invoice_number: 'INV-000001',
  created_at: '2026-12-18T10:00:00Z',
  created_by_name: 'Ada',
  customer_id: 'c1',
  customer_name: 'Murugan Traders',
  customer_phone: null,
  gst_number: '33AAAAA0000A1Z5',
  status: 'paid',
  subtotal: 300,
  discount_type: null,
  discount_value: 0,
  discount_amount: 0,
  taxable_amount: 300,
  tax_percentage: 11.67,
  tax_amount: 35,
  total_amount: 335,
  payment_method: 'cash',
  payment_reference: null,
  amount_tendered: null,
  change_due: null,
  payment_status: 'paid',
  due_date: null,
  paid_amount: 335,
  outstanding_amount: 0,
  payment_terms: null,
  is_overdue: false,
  supply_type: 'intra',
  place_of_supply: '33',
  customer_gstin: '33BBBBB1111B1Z5',
  prices_include_tax: false,
  cgst_amount: 17.5,
  sgst_amount: 17.5,
  igst_amount: 0,
  items: [item('a', 5, 100, 2.5, 2.5, 0), item('b', 12, 100, 6, 6, 0), item('c', 18, 100, 9, 9, 0)],
  gst_breakdown: [
    { rate: 5, taxable_amount: 100, cgst_amount: 2.5, sgst_amount: 2.5, igst_amount: 0, tax_amount: 5 },
    { rate: 12, taxable_amount: 100, cgst_amount: 6, sgst_amount: 6, igst_amount: 0, tax_amount: 12 },
    { rate: 18, taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, igst_amount: 0, tax_amount: 18 },
  ],
} as unknown as Invoice;

const simpleInvoice = {
  ...gstInvoice,
  supply_type: null,
  customer_gstin: null,
  cgst_amount: 0,
  sgst_amount: 0,
  igst_amount: 0,
  gst_breakdown: [],
  tax_percentage: 10,
  tax_amount: 30,
  total_amount: 330,
  items: gstInvoice.items.map((i) => ({ ...i, taxable_amount: null, cgst_amount: 0, sgst_amount: 0, igst_amount: 0 })),
} as unknown as Invoice;

/** Printed text only — no ESC/GS control fragments. */
function printedText(commands: string[]): string {
  return commands.filter((c) => c[0] !== '\x1b' && c[0] !== '\x1d').join('');
}

describe('thermal receipt', () => {
  it('prints a GST bill’s own split, per-line rates and the rate-wise summary', () => {
    const { business, data } = buildInvoiceReceiptPayload(gstInvoice, ctx, null)!;
    expect(data).toMatchObject({ gstSupplyType: 'intra', taxableAmount: 300, cgst: 17.5, sgst: 17.5, igst: null });
    expect(data.customerGstin).toBe('33BBBBB1111B1Z5');
    expect(data.items.map((i) => i.taxRate)).toEqual([5, 12, 18]);

    for (const paper of ['58mm', '80mm'] as const) {
      const text = printedText(buildReceiptCommands(business, data, paper));
      expect(text).toContain('Taxable Value');
      expect(text).toMatch(/CGST\s+Rs\.17\.50/);
      expect(text).toMatch(/SGST\s+Rs\.17\.50/);
      expect(text).not.toMatch(/^IGST/m);
      expect(text).toContain('GST Summary');
      expect(text).toMatch(/^18%\s+100\.00\s+9\.00\s+9\.00$/m);
      expect(text).toContain('1 x 100.00 @5%');
      const width = paper === '58mm' ? 32 : 48;
      for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(width);
    }
  });

  it('prints IGST alone for an inter-state bill', () => {
    const inter = {
      ...gstInvoice,
      supply_type: 'inter',
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 35,
      gst_breakdown: gstInvoice.gst_breakdown!.map((r) => ({ ...r, cgst_amount: 0, sgst_amount: 0, igst_amount: r.tax_amount })),
    } as Invoice;
    const { business, data } = buildInvoiceReceiptPayload(inter, ctx, null)!;
    expect(data).toMatchObject({ cgst: null, sgst: null, igst: 35 });
    const text = printedText(buildReceiptCommands(business, data, '80mm'));
    expect(text).toMatch(/IGST\s+Rs\.35\.00/);
    expect(text).not.toContain('CGST');
    expect(text).toMatch(/^GST%\s+Taxable\s+IGST$/m);
  });

  it('leaves a Simple bill’s receipt as it was', () => {
    const { business, data } = buildInvoiceReceiptPayload(simpleInvoice, ctx, null)!;
    expect(data.gstSupplyType).toBeUndefined();
    expect(data.gstBreakdown).toBeUndefined();
    expect(data.items.every((i) => i.taxRate == null)).toBe(true);
    const text = printedText(buildReceiptCommands(business, data, '80mm'));
    expect(text).toContain('Tax (10%)');
    expect(text).not.toContain('GST Summary');
  });
});

describe('preview / A4 data', () => {
  it('uses the stored split, the buyer’s GSTIN and the rate-wise summary', () => {
    const data = invoiceToPreviewData(gstInvoice, 'DD/MM/YYYY', 2);
    expect(data.customer.gstin).toBe('33BBBBB1111B1Z5');
    expect(data.totals).toMatchObject({ taxable: 300, cgst: 17.5, sgst: 17.5, igst: 0, grand_total: 335 });
    expect(data.gst?.supplyType).toBe('intra');
    expect(data.gst?.breakdown.map((r) => r.rate)).toEqual([5, 12, 18]);
    expect(data.items[0].values.tax).toBe('5.00 (5%)');
  });

  it('keeps a Simple bill’s derived split and never shows the shop’s GSTIN as the customer’s', () => {
    const data = invoiceToPreviewData(simpleInvoice, 'DD/MM/YYYY', 2);
    expect(data.gst).toBeNull();
    expect(data.totals).toMatchObject({ cgst: 15, sgst: 15, igst: 30 });
    expect(data.customer.gstin).toBeNull();
  });

  it('refunds a return’s tax the way its bill charged it', () => {
    const ret = {
      return_number: 'RET-1',
      invoice_number: 'INV-000001',
      created_at: '2026-12-18T11:00:00Z',
      created_by_name: 'Ada',
      cashier_name: 'Ada',
      refund_method: 'cash',
      status: 'fully_refunded',
      customer_name: null,
      customer_phone: null,
      subtotal_amount: 100,
      discount_adjustment: 0,
      tax_adjustment: 12,
      round_off: 0,
      refund_amount: 112,
      items: [],
    };
    const inter = returnToPreviewData({ ...ret, supply_type: 'inter' } as unknown as Return, 'DD/MM/YYYY', 2);
    expect(inter.totals).toMatchObject({ taxable: 100, cgst: 0, sgst: 0, igst: 12 });
    expect(inter.gst?.supplyType).toBe('inter');
    const intra = returnToPreviewData({ ...ret, supply_type: 'intra' } as unknown as Return, 'DD/MM/YYYY', 2);
    expect(intra.totals).toMatchObject({ cgst: 6, sgst: 6, igst: 0 });
    const simple = returnToPreviewData({ ...ret, supply_type: null } as unknown as Return, 'DD/MM/YYYY', 2);
    expect(simple.gst).toBeNull();
    expect(simple.totals).toMatchObject({ cgst: 6, sgst: 6, igst: 12 });
  });
});

describe('order bill (provisional) on a Multiple GST till', () => {
  const lines: CartLine[] = [
    { product: { id: 'p5', name: 'Seeds', identifier_value: 'S', selling_price: 105, tax_rate_percent: 5, unit: 'pcs' } as unknown as Product, quantity: 1, overridePrice: null },
    { product: { id: 'p18', name: 'Spray', identifier_value: 'P', selling_price: 118, tax_rate_percent: 18, unit: 'pcs' } as unknown as Product, quantity: 1, overridePrice: null },
  ];

  it('carries the GST bill the till showed, prices including GST', () => {
    const { bill, totals } = computeGstCartTotals(lines, { discountType: null, discountValue: 0, pricesIncludeTax: true, supplyType: 'intra' });
    const snapshot = buildProvisionalBillSnapshot({
      lines,
      totals,
      customerName: '',
      customerPhone: '',
      discountType: null,
      discountValue: 0,
      taxPercentage: totals.effectiveTaxPercentage,
      paymentType: 'paid',
      paymentMethod: 'cash',
      gstBill: bill,
    });
    expect(snapshot.total).toBe(223);
    expect(snapshot.gst).toMatchObject({ supplyType: 'intra', pricesIncludeTax: true, taxable: 200, cgst: 11.5, sgst: 11.5, igst: 0 });
    expect(snapshot.lines.map((l) => [l.gstRate, l.gstAmount, l.lineTotal])).toEqual([
      [5, 5, 105],
      [18, 18, 118],
    ]);

    const preview = provisionalBillToPreviewData(snapshot, 'DD/MM/YYYY', 2);
    expect(preview.totals).toMatchObject({ taxable: 200, cgst: 11.5, sgst: 11.5, grand_total: 223 });
    expect(preview.gst?.pricesIncludeTax).toBe(true);

    const { data } = buildProvisionalReceiptPayload(snapshot, ctx, null);
    expect(data).toMatchObject({ gstSupplyType: 'intra', taxableAmount: 200, cgst: 11.5, sgst: 11.5, igst: null });
    expect(data.gstBreakdown).toHaveLength(2);
  });
});
