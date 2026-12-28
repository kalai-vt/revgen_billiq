import * as posApi from '@/features/pos/api';
import type { Invoice } from '@/features/pos/api';
import * as settingsApi from '@/features/settings/api';
import type { AutoPrintPaperSize, BusinessPreferences, Branding, Settings } from '@/features/settings/api';
import * as invoiceDesignerApi from '@/features/invoice-designer/api';
import { getPromotionConfig } from '@/features/invoice-designer/api';
import type { InvoiceTemplate, InvoiceTemplateConfig, PromotionContent } from '@/features/invoice-designer/api';
import { useAuthStore } from '@/features/auth/store/authStore';
import { buildPaymentQrEntry } from '@/lib/upi';
import type { Tenant } from '@/features/auth/api';
import * as qzTray from '@/lib/printing/qzTray';
import * as printAgentClient from '@/lib/printing/printAgentClient';
import * as webUsbPrinter from '@/lib/printing/webUsbPrinter';
import * as webBluetoothPrinter from '@/lib/printing/webBluetoothPrinter';
import { isVirtualPrinter, resolveDeviceMode } from '@/lib/printing/deviceProfile';
import {
  buildReceiptCommands,
  numberToWordsInr,
  type ReceiptBusinessInfo,
  type ReceiptData,
  type ReceiptPromotion,
  type ReceiptQrCode,
  type ThermalPaperSize,
} from '@/lib/printing/escpos';
import { buildLogoCommand, buildQrImageCommand } from '@/lib/printing/escposLogo';
import type { ProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';
import { lineDetails } from '@/features/restaurant/lib/lineDetails';

const THERMAL_PAPER_SIZES: AutoPrintPaperSize[] = ['58mm', '80mm'];
function isThermalPaperSize(size: AutoPrintPaperSize): size is ThermalPaperSize {
  return THERMAL_PAPER_SIZES.includes(size);
}

interface PrintContext {
  settings: Branding & Pick<Settings, 'currency' | 'gst_number' | 'receipt_footer' | 'decimal_precision' | 'upi_vpa' | 'upi_merchant_name'>;
  template: InvoiceTemplate | undefined;
  promotionContent: PromotionContent | null;
  tenant: Tenant | null;
}

export async function loadPrintContext(preferences: BusinessPreferences, creditNote: boolean): Promise<PrintContext> {
  const [branding, templates, promotionContent] = await Promise.all([
    settingsApi.getBranding(),
    invoiceDesignerApi.getDefaultTemplates(),
    getPromotionConfig().catch(() => null),
  ]);
  return {
    settings: {
      ...branding,
      ...preferences,
      currency: preferences.currency ?? 'INR',
      gst_number: preferences.gst_number ?? null,
      receipt_footer: preferences.receipt_footer ?? null,
    },
    template: creditNote ? templates.credit_note : templates.tax_invoice,
    promotionContent,
    tenant: useAuthStore.getState().tenant,
  };
}

function formatEnumLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The QR types a tenant can replace with their own uploaded image. Mirrors the backend's
 * `QrKind` in app/schemas/invoice_template.py. */
export type QrKind = 'invoice_qr' | 'payment_qr' | 'business_qr' | 'website_qr' | 'feedback_qr';

export type QrImageCommands = Partial<Record<QrKind, string | null>>;

/** Rasterizes every uploaded QR image the template uses, once, before the (synchronous) payload
 * builders run. Only types that are actually switched on are fetched, so an image left behind by
 * a toggle being turned off costs nothing. Any that fail come back absent and the caller falls
 * back to the generated code. */
export async function buildQrImageCommands(
  config: InvoiceTemplateConfig | undefined,
  paperSize: ThermalPaperSize,
): Promise<QrImageCommands> {
  const custom = config?.qr_barcode.custom_images;
  if (!custom) return {};
  const enabled: Record<QrKind, boolean> = {
    invoice_qr: config.qr_barcode.invoice_qr,
    payment_qr: config.qr_barcode.payment_qr || config.payment_qr.enabled,
    business_qr: config.qr_barcode.business_qr,
    website_qr: config.qr_barcode.website_qr,
    feedback_qr: config.qr_barcode.feedback_qr,
  };
  const kinds = (Object.keys(custom) as QrKind[]).filter((kind) => enabled[kind] && custom[kind]);
  const built = await Promise.all(kinds.map((kind) => buildQrImageCommand(custom[kind] as string, paperSize)));
  return Object.fromEntries(kinds.map((kind, i) => [kind, built[i]]));
}

/** A Multiple GST bill's split with the side that doesn't apply left out (null). */
function gstSplitFor(
  supplyType: 'intra' | 'inter',
  cgst: number | undefined,
  sgst: number | undefined,
  igst: number | undefined,
): { cgst: number | null; sgst: number | null; igst: number | null } {
  return supplyType === 'intra'
    ? { cgst: cgst ?? 0, sgst: sgst ?? 0, igst: null }
    : { cgst: null, sgst: null, igst: igst ?? 0 };
}

/** Ported from InvoiceSuccessDialog.tsx's own (formerly private) buildReceiptPayload, unchanged —
 * kept in sync there via a direct re-export so a real invoice's receipt looks identical whether it
 * was auto-printed after checkout or manually reprinted later from the Invoices list. */
export function buildInvoiceReceiptPayload(
  invoice: Invoice,
  ctx: PrintContext,
  logoCommand: string | null,
  qrImages: QrImageCommands = {},
): { business: ReceiptBusinessInfo; data: ReceiptData } {
  const { settings, template, promotionContent, tenant } = ctx;
  const companyName = tenant?.company_name ?? 'Receipt';
  const config = template?.config;

  const qrCodes: ReceiptQrCode[] = [];
  if (config?.qr_barcode.invoice_qr) {
    qrCodes.push({
      caption: 'Invoice QR',
      data: `Invoice:${invoice.invoice_number}|Amount:${invoice.total_amount.toFixed(2)}`,
      imageCommand: qrImages.invoice_qr,
    });
  }
  if (config) {
    // An invoice with no outstanding figure is unpaid in full as far as the QR is concerned —
    // the ordinary "here is your bill, please pay it" case. Same rule as the PDF renderer.
    const paymentQr = buildPaymentQrEntry({
      qrBarcodePaymentQr: config.qr_barcode.payment_qr,
      paymentQr: config.payment_qr,
      amountDue: invoice.outstanding_amount ?? invoice.total_amount,
      vpa: settings.upi_vpa,
      payeeName: settings.upi_merchant_name || companyName,
      reference: invoice.invoice_number,
    });
    if (paymentQr) qrCodes.push({ ...paymentQr, imageCommand: qrImages.payment_qr });
  }
  if (config?.qr_barcode.business_qr) {
    qrCodes.push({
      caption: 'Business Card',
      data: `${companyName}\n${tenant?.phone ?? ''}\n${tenant?.email ?? ''}`,
      imageCommand: qrImages.business_qr,
    });
  }
  if (config?.qr_barcode.website_qr && settings.website) {
    qrCodes.push({ caption: 'Visit Us', data: settings.website, imageCommand: qrImages.website_qr });
  }
  if (config?.qr_barcode.feedback_qr && settings.feedback_url) {
    qrCodes.push({ caption: 'Feedback', data: settings.feedback_url, imageCommand: qrImages.feedback_qr });
  }

  const footerSections = (config?.footer.sections ?? [])
    .filter((section) => section.enabled)
    .sort((a, b) => a.order - b.order)
    .map((section) => ({ text: section.text }));

  const promotion: ReceiptPromotion | null =
    config?.billiq_promotion.enabled && promotionContent
      ? {
          title: promotionContent.title,
          description: config.billiq_promotion.show_description ? promotionContent.description : null,
          website: promotionContent.website,
          phone: promotionContent.phone,
          qrUrl: config.billiq_promotion.qr_enabled ? promotionContent.qr_url : null,
        }
      : null;

  const info = config?.invoice_info.fields;
  const customerFields = config?.customer_details.fields;
  const tax = config?.tax_summary.fields;

  const business: ReceiptBusinessInfo = {
    companyName,
    addressLine1: settings.address_line1,
    addressLine2: settings.address_line2,
    city: settings.city,
    state: settings.state,
    pincode: settings.pincode,
    gstNumber: settings.gst_number,
    phone: config?.branding.show_phone ? tenant?.phone : null,
    logoCommand,
    companyNameSize: config?.branding.business_name_size,
  };
  const data: ReceiptData = {
    invoiceNumber: invoice.invoice_number,
    createdAt: invoice.created_at,
    cashierName: invoice.created_by_name,
    customerName: invoice.customer_name,
    customerPhone: invoice.customer_phone,
    items: invoice.items.map((item) => ({
      name: item.product_name,
      details: lineDetails(item.restaurant_snapshot?.fulfillment_mode, item.restaurant_snapshot),
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
      taxRate: invoice.supply_type ? item.tax_rate_percent : null,
    })),
    subtotal: invoice.subtotal,
    discountAmount: invoice.discount_amount,
    taxAmount: invoice.tax_amount,
    taxPercentage: invoice.tax_percentage,
    parcelCharge: invoice.parcel_charge ?? 0,
    parcelCount: invoice.parcel_count ?? 0,
    totalAmount: invoice.total_amount,
    paymentMethod: invoice.payment_method,
    paymentLegs: invoice.payment_legs,
    amountTendered: invoice.amount_tendered,
    changeDue: invoice.change_due,
    footer: settings.receipt_footer,
    currency: settings.currency,
    decimalPrecision: settings.decimal_precision,
    roundOff: tax?.round_off ? 0 : undefined,
    footerSections,
    qrCodes,
    dueDate: invoice.due_date,
    customerId: invoice.customer_id,
    paymentStatus: formatEnumLabel(invoice.payment_status),
    invoiceStatus: formatEnumLabel(invoice.status),
    customerGstin: invoice.customer_gstin ?? null,
    paidAmount: invoice.paid_amount,
    outstandingAmount: invoice.outstanding_amount,
    ...(invoice.supply_type
      ? {
          // A Multiple GST bill prints its own stored split and rate-wise summary, whatever the
          // template's tax rows say — the same as its PDF.
          gstSupplyType: invoice.supply_type,
          taxableAmount: invoice.taxable_amount,
          // Only the split that applies is sent, so a print agent too old to know gstSupplyType
          // still prints CGST + SGST or IGST, not both.
          ...gstSplitFor(invoice.supply_type, invoice.cgst_amount, invoice.sgst_amount, invoice.igst_amount),
          gstBreakdown: (invoice.gst_breakdown ?? []).map((row) => ({
            rate: row.rate,
            taxable: row.taxable_amount,
            cgst: row.cgst_amount,
            sgst: row.sgst_amount,
            igst: row.igst_amount,
            tax: row.tax_amount,
          })),
        }
      : {
          cgst: tax?.cgst ? invoice.tax_amount / 2 : null,
          sgst: tax?.sgst ? invoice.tax_amount / 2 : null,
          igst: tax?.igst ? invoice.tax_amount : null,
        }),
    amountInWords: tax?.amount_in_words ? numberToWordsInr(invoice.total_amount) : null,
    promotion,
    visibility:
      info && customerFields && tax
        ? {
            invoiceNumber: info.invoice_number,
            date: info.date,
            time: info.time,
            dueDate: info.due_date,
            cashier: info.cashier,
            customerId: info.customer_id,
            paymentMethod: info.payment_method,
            paymentStatus: info.payment_status,
            invoiceStatus: info.invoice_status,
            customerName: customerFields.name,
            customerMobile: customerFields.mobile,
            customerGstin: customerFields.gstin,
            subtotal: tax.subtotal,
            discount: tax.discount,
            grandTotal: tax.grand_total,
            paid: tax.paid,
            outstanding: tax.outstanding || tax.balance,
            amountInWords: tax.amount_in_words,
          }
        : undefined,
  };
  return { business, data };
}

/** Provisional Bill equivalent — there is no saved Invoice yet (see provisionalBill.ts), so this
 * mirrors buildInvoiceReceiptPayload's field derivations against a cart snapshot instead. QR
 * codes referencing an invoice number are skipped (there isn't one; ORD-prefixed references are
 * deliberately never treated as invoice numbers, see provisionalBill.ts). */
export function buildProvisionalReceiptPayload(
  snapshot: ProvisionalBillSnapshot,
  ctx: PrintContext,
  logoCommand: string | null,
  qrImages: QrImageCommands = {},
): { business: ReceiptBusinessInfo; data: ReceiptData } {
  const { settings, template, promotionContent, tenant } = ctx;
  const companyName = tenant?.company_name ?? 'Receipt';
  const config = template?.config;

  const qrCodes: ReceiptQrCode[] = [];
  if (config) {
    // A provisional bill has taken no payment yet, so the whole total is what's due.
    const paymentQr = buildPaymentQrEntry({
      qrBarcodePaymentQr: config.qr_barcode.payment_qr,
      paymentQr: config.payment_qr,
      amountDue: snapshot.total,
      vpa: settings.upi_vpa,
      payeeName: settings.upi_merchant_name || companyName,
    });
    if (paymentQr) qrCodes.push({ ...paymentQr, imageCommand: qrImages.payment_qr });
  }
  if (config?.qr_barcode.business_qr) {
    qrCodes.push({
      caption: 'Business Card',
      data: `${companyName}\n${tenant?.phone ?? ''}\n${tenant?.email ?? ''}`,
      imageCommand: qrImages.business_qr,
    });
  }
  if (config?.qr_barcode.website_qr && settings.website) {
    qrCodes.push({ caption: 'Visit Us', data: settings.website, imageCommand: qrImages.website_qr });
  }

  const footerSections = (config?.footer.sections ?? [])
    .filter((section) => section.enabled)
    .sort((a, b) => a.order - b.order)
    .map((section) => ({ text: section.text }));

  const promotion: ReceiptPromotion | null =
    config?.billiq_promotion.enabled && promotionContent
      ? {
          title: promotionContent.title,
          description: config.billiq_promotion.show_description ? promotionContent.description : null,
          website: promotionContent.website,
          phone: promotionContent.phone,
          qrUrl: config.billiq_promotion.qr_enabled ? promotionContent.qr_url : null,
        }
      : null;

  const business: ReceiptBusinessInfo = {
    companyName,
    addressLine1: settings.address_line1,
    addressLine2: settings.address_line2,
    city: settings.city,
    state: settings.state,
    pincode: settings.pincode,
    gstNumber: settings.gst_number,
    phone: config?.branding.show_phone ? tenant?.phone : null,
    logoCommand,
    companyNameSize: config?.branding.business_name_size,
  };
  const data: ReceiptData = {
    invoiceNumber: snapshot.reference,
    documentMode: 'order-bill',
    createdAt: snapshot.createdAtIso,
    cashierName: '',
    customerName: snapshot.customerName,
    customerPhone: snapshot.customerPhone,
    items: snapshot.lines.map((line) => ({
      name: line.productName,
      details: line.details,
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      taxRate: line.gstRate ?? null,
    })),
    subtotal: snapshot.subtotal,
    discountAmount: snapshot.discountAmount,
    taxAmount: snapshot.taxAmount,
    taxPercentage: snapshot.taxPercentage,
    ...(snapshot.gst
      ? {
          gstSupplyType: snapshot.gst.supplyType,
          taxableAmount: snapshot.gst.taxable,
          ...gstSplitFor(snapshot.gst.supplyType, snapshot.gst.cgst, snapshot.gst.sgst, snapshot.gst.igst),
          gstBreakdown: snapshot.gst.breakdown,
        }
      : {}),
    parcelCharge: snapshot.parcelCharge ?? 0,
    parcelCount: snapshot.parcelCount ?? 0,
    totalAmount: snapshot.total,
    footer: `PROVISIONAL BILL — NOT A FINAL INVOICE\n${settings.receipt_footer ?? ''}`.trim(),
    currency: settings.currency,
    decimalPrecision: settings.decimal_precision,
    footerSections,
    qrCodes,
    promotion,
  };
  return { business, data };
}

function returnReceipt(ret: posApi.Return, ctx: PrintContext, logoCommand: string | null) {
  const { tenant, settings } = ctx;
  const business: ReceiptBusinessInfo = {
    companyName: tenant?.company_name ?? 'Receipt',
    addressLine1: settings.address_line1,
    addressLine2: settings.address_line2,
    city: settings.city,
    state: settings.state,
    pincode: settings.pincode,
    gstNumber: settings.gst_number,
    phone: ctx.template?.config.branding.show_phone ? tenant?.phone : null,
    logoCommand,
  };
  const data: ReceiptData = {
    invoiceNumber: ret.return_number,
    createdAt: ret.created_at,
    cashierName: ret.cashier_name || ret.created_by_name,
    customerName: ret.customer_name,
    customerPhone: ret.customer_phone,
    items: ret.items.map((item) => ({
      name: item.product_name,
      quantity: item.quantity_returned,
      unit: item.unit,
      unitPrice: item.unit_price,
      lineTotal: item.line_refund_amount,
    })),
    subtotal: ret.subtotal_amount,
    discountAmount: ret.discount_adjustment,
    taxAmount: ret.tax_adjustment,
    taxPercentage: 0,
    ...gstSplitFor(ret.supply_type ?? 'intra', ret.tax_adjustment / 2, ret.tax_adjustment / 2, ret.tax_adjustment),
    roundOff: ret.round_off,
    totalAmount: ret.refund_amount,
    paymentMethod: ret.refund_method,
    currency: settings.currency,
    decimalPrecision: settings.decimal_precision,
    footer: 'RETURN RECEIPT - ' + ret.status.toUpperCase() + '\nAgainst invoice ' + ret.invoice_number,
  };
  return { business, data };
}

async function prepareReceipt(request: PrintRequest, preferences: BusinessPreferences, size: ThermalPaperSize) {
  const ctx = await loadPrintContext(preferences, request.kind === 'return');
  const config = ctx.template?.config;
  const logo = config?.branding.show_logo && ctx.settings.logo_url
    ? await buildLogoCommand(ctx.settings.logo_url, size)
    : null;
  if (request.kind === 'return') return returnReceipt(await posApi.getReturn(request.id), ctx, logo);
  const images = await buildQrImageCommands(config, size);
  if (request.kind === 'bill') return buildProvisionalReceiptPayload(request.snapshot, ctx, logo, images);
  return buildInvoiceReceiptPayload(request.invoice ?? await posApi.getInvoice(request.id), ctx, logo, images);
}

async function preparePdf(request: PrintRequest) {
  if (request.kind === 'bill') return posApi.downloadOrderBillPdf(request.snapshot);
  return request.kind === 'invoice' ? posApi.downloadInvoicePdf(request.id) : posApi.downloadReturnPdf(request.id);
}

export type PrintRequest =
  | { kind: 'invoice'; id: string; invoice?: Invoice }
  | { kind: 'return'; id: string }
  | { kind: 'bill'; snapshot: ProvisionalBillSnapshot };

type PrintResult = 'sent' | 'offline' | 'paper';

/** Shared by manual Print, automatic checkout, restaurant order bills and returns.
 * Printer failures are distinct from a document or settings API error. */
export async function printDocument(request: PrintRequest): Promise<PrintResult> {
  const preferences = await settingsApi.getBusinessPreferences();
  const mode = resolveDeviceMode(preferences.auto_print_device_mode);
  const name = preferences.auto_print_printer_name?.trim();
  const size = preferences.auto_print_paper_size;
  if (!mode || mode === 'browser-dialog') return 'offline';

  if (mode === 'web-usb' || mode === 'web-bluetooth') {
    const printer = mode === 'web-usb' ? webUsbPrinter : webBluetoothPrinter;
    if (!await printer.reconnect().catch(() => null)) return 'offline';
    if (!isThermalPaperSize(size)) return 'paper';
    const { business, data } = await prepareReceipt(request, preferences, size);
    const commands = buildReceiptCommands(business, data, size);
    return send(() => printer.printRaw(commands));
  }

  if (!name || isVirtualPrinter(name)) return 'offline';
  if (mode === 'revgenai-agent') {
    const printers = await printAgentClient.listPrinters().catch(() => []);
    const selected = printers.find((p) => p.printerId === name);
    // Network adapters report unknown until an actual socket write is attempted.
    if (!selected || isVirtualPrinter(selected.name) ||
        (selected.status !== 'connected' && selected.status !== 'unknown')) return 'offline';
  } else {
    const printers = await qzTray.listPrinters().catch(() => [] as string[]);
    if (!printers.includes(name)) return 'offline';
  }

  // Older installed agents can render a PDF laid out for the selected roll. This preserves the
  // order-bill and split-payment labels without depending on the agent's receipt schema version.
  if (!isThermalPaperSize(size) || (mode === 'revgenai-agent' && request.kind === 'bill')) {
    const pdf = await preparePdf(request);
    const printer = mode === 'revgenai-agent' ? printAgentClient : qzTray;
    return send(() => printer.printPdf(name, pdf));
  }
  const { business, data } = await prepareReceipt(request, preferences, size);
  if (mode === 'revgenai-agent') {
    if (data.paymentLegs?.length || data.items.some((item) => item.details?.length)) {
      const pdf = await preparePdf(request);
      return send(() => printAgentClient.printPdf(name, pdf));
    }
    return send(() => printAgentClient.printThermal(name, business, data, size));
  }
  const commands = buildReceiptCommands(business, data, size);
  return send(() => qzTray.printRaw(name, commands));
}

async function send(write: () => Promise<void>): Promise<PrintResult> {
  try {
    await write();
    return 'sent';
  } catch (err) {
    console.warn('Printer did not confirm the job', err);
    return 'offline';
  }
}
