import type { ItemColumnKey, PreviewData, PreviewGst } from '@/features/invoice-designer/api';
import type { Invoice, Return, SupplyType } from '@/features/pos/api';
import type { DateFormat } from '@/features/settings/api';
import { unitLabelForDocuments } from '@/lib/units';
import { lineDetails } from '@/features/restaurant/lib/lineDetails';

const NOT_TRACKED = '—';

function formatDate(iso: string, dateFormat: DateFormat): string {
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  if (dateFormat === 'MM/DD/YYYY') return `${mm}/${dd}/${yyyy}`;
  if (dateFormat === 'YYYY-MM-DD') return `${yyyy}-${mm}-${dd}`;
  return `${dd}/${mm}/${yyyy}`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

function invoiceItemValues(item: Invoice['items'][number], decimalPrecision: number): Partial<Record<ItemColumnKey, string>> {
  return {
    product: item.product_name,
    sku: item.identifier_value,
    barcode: item.identifier_value,
    hsn_sac: NOT_TRACKED,
    batch: NOT_TRACKED,
    expiry: NOT_TRACKED,
    serial: NOT_TRACKED,
    description: item.product_name,
    qty: String(item.quantity),
    unit: unitLabelForDocuments(item.unit),
    mrp: NOT_TRACKED,
    selling_price: item.unit_price.toFixed(decimalPrecision),
    discount: NOT_TRACKED,
    // A GST line carries its own rate, which is half of what the customer needs to check it.
    tax:
      item.taxable_amount != null
        ? `${item.tax_amount.toFixed(decimalPrecision)} (${item.tax_rate_percent}%)`
        : item.tax_amount.toFixed(decimalPrecision),
    amount: item.line_total.toFixed(decimalPrecision),
  };
}

/** The bill's own stored split on a Multiple GST bill; a Simple bill's tax shown both ways, as
 * it always was (the template decides which rows print). */
function taxSplit(
  tax: number,
  stored: { supply_type?: SupplyType | null; cgst_amount?: number; sgst_amount?: number; igst_amount?: number },
) {
  if (stored.supply_type) {
    return { cgst: stored.cgst_amount ?? 0, sgst: stored.sgst_amount ?? 0, igst: stored.igst_amount ?? 0 };
  }
  return { cgst: tax / 2, sgst: tax / 2, igst: tax };
}

export function invoiceGst(invoice: Invoice): PreviewGst | null {
  if (!invoice.supply_type) return null;
  return {
    supplyType: invoice.supply_type,
    pricesIncludeTax: !!invoice.prices_include_tax,
    breakdown: (invoice.gst_breakdown ?? []).map((row) => ({
      rate: row.rate,
      taxable: row.taxable_amount,
      cgst: row.cgst_amount,
      sgst: row.sgst_amount,
      igst: row.igst_amount,
      tax: row.tax_amount,
    })),
  };
}

export function invoiceToPreviewData(invoice: Invoice, dateFormat: DateFormat, decimalPrecision: number): PreviewData {
  return {
    documentLabel: 'Tax Invoice',
    number: invoice.invoice_number,
    date: formatDate(invoice.created_at, dateFormat),
    time: formatTime(invoice.created_at),
    dueDate: invoice.due_date ? formatDate(invoice.due_date, dateFormat) : null,
    cashier: invoice.created_by_name,
    customerId: invoice.customer_id,
    paymentMethod: invoice.payment_method.toUpperCase(),
    paymentLegs: invoice.payment_legs,
    paymentStatus: invoice.payment_status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    invoiceStatus: invoice.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    customer: {
      name: invoice.customer_name,
      mobile: invoice.customer_phone,
      // The buyer's GSTIN. (invoice.gst_number is the shop's own, which this used to show as the
      // customer's.)
      gstin: invoice.customer_gstin ?? null,
    },
    items: invoice.items.map((item) => ({
      values: invoiceItemValues(item, decimalPrecision),
      details: lineDetails(item.restaurant_snapshot?.fulfillment_mode, item.restaurant_snapshot),
    })),
    gst: invoiceGst(invoice),
    totals: {
      subtotal: invoice.subtotal,
      discount: invoice.discount_amount,
      taxable: invoice.taxable_amount,
      ...taxSplit(invoice.tax_amount, invoice),
      cess: 0,
      round_off: 0,
      shipping: 0,
      packing: invoice.parcel_charge ?? 0,
      grand_total: invoice.total_amount,
      paid: invoice.paid_amount,
      outstanding: invoice.outstanding_amount,
      balance: invoice.outstanding_amount,
    },
  };
}

function returnItemValues(item: Return['items'][number], decimalPrecision: number): Partial<Record<ItemColumnKey, string>> {
  return {
    product: item.product_name,
    sku: item.identifier_value,
    barcode: item.identifier_value,
    hsn_sac: NOT_TRACKED,
    batch: NOT_TRACKED,
    expiry: NOT_TRACKED,
    serial: NOT_TRACKED,
    description: item.product_name,
    qty: String(item.quantity_returned),
    unit: unitLabelForDocuments(item.unit),
    mrp: NOT_TRACKED,
    selling_price: item.unit_price.toFixed(decimalPrecision),
    discount: item.reason.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    tax: NOT_TRACKED,
    amount: item.line_refund_amount.toFixed(decimalPrecision),
  };
}

/** A return stores only its total tax; split it the way the server's document_data.py does. */
function returnTaxSplit(ret: Return) {
  const tax = ret.tax_adjustment;
  if (ret.supply_type === 'inter') return { cgst: 0, sgst: 0, igst: tax };
  if (ret.supply_type === 'intra') {
    const cgst = Math.round((tax / 2) * 100) / 100;
    return { cgst, sgst: Math.round((tax - cgst) * 100) / 100, igst: 0 };
  }
  return { cgst: tax / 2, sgst: tax / 2, igst: tax };
}

export function returnToPreviewData(ret: Return, dateFormat: DateFormat, decimalPrecision: number): PreviewData {
  return {
    documentLabel: `Return Receipt (Against Invoice ${ret.invoice_number})`,
    number: ret.return_number,
    date: formatDate(ret.created_at, dateFormat),
    time: formatTime(ret.created_at),
    cashier: ret.cashier_name ?? ret.created_by_name,
    paymentMethod: ret.refund_method.toUpperCase(),
    invoiceStatus: ret.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    customer: {
      name: ret.customer_name,
      mobile: ret.customer_phone,
    },
    items: ret.items.map((item) => ({ values: returnItemValues(item, decimalPrecision) })),
    // A return refunds tax the way its bill charged it: CGST + SGST, or IGST. No rate summary.
    gst: ret.supply_type ? { supplyType: ret.supply_type, breakdown: [] } : null,
    totals: {
      subtotal: ret.subtotal_amount,
      discount: ret.discount_adjustment,
      taxable: Math.round((ret.subtotal_amount - ret.discount_adjustment) * 100) / 100,
      ...returnTaxSplit(ret),
      cess: 0,
      round_off: ret.round_off,
      shipping: 0,
      packing: 0,
      grand_total: ret.refund_amount,
      paid: ret.refund_amount,
      outstanding: 0,
      balance: 0,
    },
  };
}
