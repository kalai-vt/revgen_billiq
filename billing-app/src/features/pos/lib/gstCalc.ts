/**
 * Live preview of a Multiple GST bill: every line taxed at its own product's GST rate, split into
 * CGST + SGST (same state) or IGST (another state), prices with GST added or already included.
 *
 * A line-for-line mirror of the server's backend/app/core/gst.py, which is what the saved bill
 * actually uses: whole paise, integer arithmetic, half-up rounding, so the till shows exactly the
 * paise the bill will print. Both are tested against the same cases (gstCases.json); change one,
 * change the other and regenerate the cases.
 */
import type { DiscountType, SupplyType } from '@/features/pos/api';
import type { CartLine } from '@/features/pos/hooks/useCart';
import type { CartTotals } from '@/features/pos/lib/calc';
import { effectivePrice } from '@/features/pos/lib/pricing';

export type { SupplyType };

export interface GstLineInput {
  unitPrice: number;
  quantity: number;
  rate: number;
}

export interface GstLine {
  rate: number;
  /** price × quantity, before the bill discount */
  amount: number;
  discount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  total: number;
}

export interface GstRateRow {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
}

export interface GstBill {
  supplyType: SupplyType;
  pricesIncludeTax: boolean;
  /** Sum of line amounts at the prices as entered. */
  subtotal: number;
  discount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  /** Before parcel charges. */
  total: number;
  lines: GstLine[];
  breakdown: GstRateRow[];
}

/** numerator / denominator rounded half-up, for numerator >= 0 and denominator > 0. Exact for
 * the sizes a bill reaches (well under 2^53). */
function divHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** |value| × factor as a whole number, half-up: Math.floor(x + 0.5), the same expression the
 * server uses, so ties round the same way on both. */
function scaled(value: number, factor: number): number {
  return Math.floor(Math.abs(value) * factor + 0.5);
}

export function toPaise(amount: number): number {
  return divHalfUp(scaled(amount, 1000), 10) * (amount >= 0 ? 1 : -1);
}

const basisPoints = (rate: number) => scaled(rate, 100);
const rupees = (paise: number) => paise / 100;

/** price × quantity in paise; quantities carry up to 3 decimals (2.5 kg, 0.125 l). */
export function lineAmountPaise(unitPrice: number, quantity: number): number {
  return divHalfUp(toPaise(unitPrice) * scaled(quantity, 1000), 1000);
}

export function computeGstBill(
  lines: GstLineInput[],
  options: { discountType: DiscountType; discountValue: number; pricesIncludeTax: boolean; supplyType: SupplyType },
): GstBill {
  const { discountType, discountValue, pricesIncludeTax, supplyType } = options;
  const amounts = lines.map((line) => lineAmountPaise(line.unitPrice, line.quantity));
  const subtotal = amounts.reduce((sum, amount) => sum + amount, 0);

  let discount = 0;
  if (discountType === 'flat') {
    discount = Math.min(toPaise(Math.max(discountValue, 0)), subtotal);
  } else if (discountType === 'percent') {
    discount = divHalfUp(subtotal * basisPoints(Math.min(Math.max(discountValue, 0), 100)), 10000);
  }

  // Shared in proportion to each line's amount; the last line takes what rounding leaves.
  const shares: number[] = [];
  let remaining = discount;
  amounts.forEach((amount, index) => {
    let share: number;
    if (index === amounts.length - 1) {
      share = remaining;
    } else {
      share = subtotal ? divHalfUp(amount * discount, subtotal) : 0;
      share = Math.min(share, remaining);
    }
    shares.push(share);
    remaining -= share;
  });

  const outLines: GstLine[] = [];
  const byRate = new Map<number, [number, number, number, number]>();
  const totals: [number, number, number, number] = [0, 0, 0, 0]; // taxable, CGST, SGST, IGST
  lines.forEach((line, index) => {
    const bp = basisPoints(line.rate);
    const net = amounts[index] - shares[index];
    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    let taxable: number;
    if (pricesIncludeTax) {
      if (supplyType === 'intra') {
        cgst = sgst = divHalfUp(net * bp, 2 * (10000 + bp));
      } else {
        igst = divHalfUp(net * bp, 10000 + bp);
      }
      taxable = net - (cgst + sgst + igst);
    } else {
      taxable = net;
      if (supplyType === 'intra') {
        cgst = sgst = divHalfUp(taxable * bp, 20000);
      } else {
        igst = divHalfUp(taxable * bp, 10000);
      }
    }
    const tax = cgst + sgst + igst;
    outLines.push({
      rate: bp / 100,
      amount: rupees(amounts[index]),
      discount: rupees(shares[index]),
      taxable: rupees(taxable),
      cgst: rupees(cgst),
      sgst: rupees(sgst),
      igst: rupees(igst),
      tax: rupees(tax),
      total: rupees(taxable + tax),
    });
    const row = byRate.get(bp) ?? [0, 0, 0, 0];
    for (const parts of [row, totals]) {
      parts[0] += taxable;
      parts[1] += cgst;
      parts[2] += sgst;
      parts[3] += igst;
    }
    byRate.set(bp, row);
  });

  const breakdown: GstRateRow[] = [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([bp, [t, c, s, i]]) => ({
      rate: bp / 100,
      taxable: rupees(t),
      cgst: rupees(c),
      sgst: rupees(s),
      igst: rupees(i),
      tax: rupees(c + s + i),
    }));
  const [taxable, cgst, sgst, igst] = totals;
  return {
    supplyType,
    pricesIncludeTax,
    subtotal: rupees(subtotal),
    discount: rupees(discount),
    taxable: rupees(taxable),
    cgst: rupees(cgst),
    sgst: rupees(sgst),
    igst: rupees(igst),
    tax: rupees(cgst + sgst + igst),
    total: rupees(taxable + cgst + sgst + igst),
    lines: outLines,
    breakdown,
  };
}

/** The cart on a Multiple GST till: the GST bill itself, plus the same CartTotals shape the
 * Simple screen uses, so checkout, payment, held bills and the order bill read one set of numbers
 * whichever layout the shop is on. */
export function computeGstCartTotals(
  lines: CartLine[],
  options: {
    discountType: DiscountType;
    discountValue: number;
    pricesIncludeTax: boolean;
    supplyType: SupplyType;
    parcelCharge?: number;
  },
): { bill: GstBill; totals: CartTotals } {
  const bill = computeGstBill(
    lines.map((line) => ({ unitPrice: effectivePrice(line), quantity: line.quantity, rate: line.product.tax_rate_percent ?? 0 })),
    options,
  );
  const parcelCharge = rupees(toPaise(options.parcelCharge ?? 0));
  return {
    bill,
    totals: {
      subtotal: bill.subtotal,
      discountAmount: bill.discount,
      taxableAmount: bill.taxable,
      taxAmount: bill.tax,
      parcelCharge,
      total: rupees(toPaise(bill.total) + toPaise(parcelCharge)),
      effectiveTaxPercentage: bill.taxable > 0 ? Math.round((bill.tax / bill.taxable) * 10000) / 100 : 0,
    },
  };
}

/** CGST + SGST unless both states are known and differ (the server's resolve_supply). */
export function autoSupplyType(shopState: string | null | undefined, customerState: string | null | undefined): SupplyType {
  return shopState && customerState && shopState !== customerState ? 'inter' : 'intra';
}

/** A customer's GST state: the one saved on them, else the first two digits of their GSTIN. */
export function customerStateCode(customer: { state_code?: string | null; gstin?: string | null } | null | undefined): string | null {
  if (!customer) return null;
  if (customer.state_code) return customer.state_code;
  const fromGstin = (customer.gstin ?? '').trim().slice(0, 2);
  return /^\d{2}$/.test(fromGstin) ? fromGstin : null;
}
