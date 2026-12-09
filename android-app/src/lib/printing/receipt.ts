/** Customer receipts on the billing printer.
 *
 * All receipt content comes from the web app's own builders (`features/pos/lib/silentPrint.ts`):
 * `buildInvoiceReceiptPayload` for a billed invoice and `buildProvisionalReceiptPayload` for the
 * "order bill" a guest asks for before paying — fed the same context the web loads (settings,
 * default template, promotion, tenant). So the tablet prints the same details as the web till.
 * The layout — which of those fields this device prints, alignment, item style, text size — is
 * this device's Print layout (`receiptDocument.ts`), and the preview in Settings renders the very
 * same document.
 */
import * as posApi from '@/features/pos/api';
import * as settingsApi from '@/features/settings/api';
import { getDefaultTemplates, getPromotionConfig } from '@/features/invoice-designer/api';
import {
  buildInvoiceReceiptPayload,
  buildProvisionalReceiptPayload,
  buildQrImageCommands,
} from '@/features/pos/lib/silentPrint';
import { buildProvisionalBillSnapshot, type ProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';
import type { PaymentMethod, PaymentType } from '@/features/pos/api';
import { cartLinesFromOrder } from '@/features/restaurant/lib/orderCartLines';
import type { RestaurantOrder } from '@/features/restaurant/api';
import { buildTestPrintCommands, type ReceiptBusinessInfo, type ReceiptData, type ThermalPaperSize } from '@/lib/printing/escpos';
import type { CartLine } from '@/features/pos/store/cartStore';
import type { Product } from '@/features/products/api';
import { toBytes } from '@/lib/printing/escposBytes';
import { useAuthStore } from '~/lib/session';
import { useDevicePrinters, type PrinterTarget } from './devicePrinters';
import { toEscPos, type PrintDocument } from './document';
import type { ReceiptLayout } from './printLayout';
import { buildReceiptDocument } from './receiptDocument';
import { sendToPrinter } from './transport';

type ReceiptPayload = { business: ReceiptBusinessInfo; data: ReceiptData };

/** The ESC/POS for a receipt, laid out with this device's receipt layout. */
function receiptCommands(payload: ReceiptPayload, paperWidth: ThermalPaperSize): string[] {
  return toEscPos(buildReceiptDocument(payload.business, payload.data, useDevicePrinters.getState().receiptLayout, paperWidth));
}

export type ReceiptPrintResult = { ok: true } | { ok: false; message: string };

async function loadPrintContext() {
  const [settings, templates, promotionContent] = await Promise.all([
    settingsApi.getSettings(),
    getDefaultTemplates(),
    getPromotionConfig().catch(() => null),
  ]);
  return { settings, template: templates.tax_invoice, promotionContent, tenant: useAuthStore.getState().tenant };
}

function billingTarget(): { target: PrinterTarget; paperWidth: ThermalPaperSize } | null {
  const { billing, billingPaperWidth } = useDevicePrinters.getState();
  return billing ? { target: billing, paperWidth: billingPaperWidth } : null;
}

const NO_BILLING_PRINTER = 'No receipt printer is selected on this device. Pick one in Settings › Printers.';

async function send(target: PrinterTarget, commands: string[]): Promise<ReceiptPrintResult> {
  try {
    await sendToPrinter(target, toBytes(commands));
    return { ok: true };
  } catch (err) {
    return { ok: false, message: `The receipt printer didn't respond (${err instanceof Error ? err.message : 'unknown error'}).` };
  }
}

export async function printInvoiceReceipt(invoiceId: string): Promise<ReceiptPrintResult> {
  const destination = billingTarget();
  if (!destination) return { ok: false, message: NO_BILLING_PRINTER };
  const [invoice, ctx] = await Promise.all([posApi.getInvoice(invoiceId), loadPrintContext()]);
  const qrImages = await buildQrImageCommands(ctx.template?.config, destination.paperWidth);
  const payload = buildInvoiceReceiptPayload(invoice, ctx, null, qrImages);
  if (!payload) return { ok: false, message: 'This invoice has nothing to print.' };
  return send(destination.target, receiptCommands(payload, destination.paperWidth));
}

/** Prints a provisional ("order") bill from a snapshot built by the shared
 * `buildProvisionalBillSnapshot` — the Billing screen's "Print order bill". No invoice, payment or
 * stock change happens; only a real checkout does that. */
export async function printProvisionalBill(snapshot: ProvisionalBillSnapshot): Promise<ReceiptPrintResult> {
  const destination = billingTarget();
  if (!destination) return { ok: false, message: NO_BILLING_PRINTER };
  const ctx = await loadPrintContext();
  const qrImages = await buildQrImageCommands(ctx.template?.config, destination.paperWidth);
  const payload = buildProvisionalReceiptPayload(snapshot, ctx, null, qrImages);
  return send(destination.target, receiptCommands(payload, destination.paperWidth));
}

/** The provisional bill for an open order — same snapshot arguments as the web Table Order page's
 * "Print Order Bill". */
export async function printOrderBill(
  order: RestaurantOrder,
  paymentType: PaymentType = 'paid',
  paymentMethod: PaymentMethod = 'cash',
  /** Parcels the bill will carry (count × the shop's charge, untaxed); none when left out. */
  parcel: { count: number; charge: number } = { count: 0, charge: 0 },
): Promise<ReceiptPrintResult> {
  const destination = billingTarget();
  if (!destination) return { ok: false, message: NO_BILLING_PRINTER };
  const snapshot = buildProvisionalBillSnapshot({
    lines: cartLinesFromOrder(order),
    totals: {
      subtotal: order.totals?.subtotal ?? 0,
      taxableAmount: order.totals?.subtotal ?? 0,
      taxAmount: order.totals?.tax_amount ?? 0,
      parcelCharge: parcel.charge,
      total: (order.totals?.total ?? 0) + parcel.charge,
      discountAmount: 0,
      effectiveTaxPercentage: 0,
    },
    customerName: order.customer_name ?? '',
    customerPhone: order.customer_phone ?? '',
    discountType: null,
    discountValue: 0,
    taxPercentage: 0,
    paymentType,
    paymentMethod,
    parcelCount: parcel.count,
  });
  const ctx = await loadPrintContext();
  const qrImages = await buildQrImageCommands(ctx.template?.config, destination.paperWidth);
  const payload = buildProvisionalReceiptPayload(snapshot, ctx, null, qrImages);
  return send(destination.target, receiptCommands(payload, destination.paperWidth));
}

const SAMPLE_ITEMS: [string, number, number][] = [
  ['Masala Dosa', 2, 90],
  ['Paneer Butter Masala', 1, 240],
  ['Fresh Lime Soda (Sweet & Salt)', 2, 70],
  ['Filter Coffee', 3, 30],
];

/** A sample bill with the business's real header, template fields, footer and promotion — what
 * the Print layout preview shows and "Print sample" prints. Nothing is created on the server. */
export async function loadSampleReceipt(): Promise<ReceiptPayload> {
  const lines: CartLine[] = SAMPLE_ITEMS.map(([name, quantity, price], i) => ({
    product: { id: `sample-${i}`, name, identifier_value: null, selling_price: price, tax_rate_percent: 5 } as unknown as Product,
    quantity,
    overridePrice: null,
  }));
  const subtotal = lines.reduce((sum, l) => sum + l.quantity * Number(l.product.selling_price), 0);
  const tax = Math.round(subtotal * 5) / 100;
  const snapshot = buildProvisionalBillSnapshot({
    lines,
    totals: { subtotal, taxableAmount: subtotal, taxAmount: tax, parcelCharge: 0, total: subtotal + tax, discountAmount: 0, effectiveTaxPercentage: 5 },
    customerName: 'Walk-in guest',
    customerPhone: '',
    discountType: null,
    discountValue: 0,
    taxPercentage: 5,
    paymentType: 'paid',
    paymentMethod: 'upi',
  });
  const ctx = await loadPrintContext();
  return buildProvisionalReceiptPayload(snapshot, ctx, null);
}

export function sampleReceiptDocument(payload: ReceiptPayload, layout: ReceiptLayout, paperWidth: ThermalPaperSize): PrintDocument {
  return buildReceiptDocument(payload.business, payload.data, layout, paperWidth);
}

/** Prints the sample bill with the current layout — to check it on paper. */
export async function printSampleReceipt(target: PrinterTarget, paperWidth: ThermalPaperSize): Promise<ReceiptPrintResult> {
  const payload = await loadSampleReceipt();
  return send(target, receiptCommands(payload, paperWidth));
}

export async function printTestPage(target: PrinterTarget, paperWidth: ThermalPaperSize): Promise<ReceiptPrintResult> {
  return send(target, buildTestPrintCommands(paperWidth));
}
