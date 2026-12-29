/** ESC/POS command + receipt builder for silent thermal printing via QZ Tray (see qzTray.ts,
 * printRaw). Produces plain command/text fragments — QZ Tray sends string array items to the
 * printer as raw bytes with no rendering step, so the same output works identically whether the
 * printer is attached over USB, LAN/WiFi, or Bluetooth. */

import { formatQuantityWithUnit } from '@/lib/units';

const ESC = '\x1B';
const GS = '\x1D';

export type ThermalPaperSize = '58mm' | '80mm';
// Decoupled from invoice-designer's own FontSizeChoice type (this is a low-level printing module
// with no business-feature imports) but uses the same 'sm'|'md'|'lg' vocabulary by convention.
export type TextSizeChoice = 'sm' | 'md' | 'lg';

// Standard Font-A character width for commodity thermal printers at each paper size.
const CHARS_PER_LINE: Record<ThermalPaperSize, number> = {
  '58mm': 32,
  '80mm': 48,
};

function init(): string {
  return `${ESC}@`;
}
function align(pos: 'left' | 'center' | 'right'): string {
  return `${ESC}a${pos === 'left' ? '\x00' : pos === 'center' ? '\x01' : '\x02'}`;
}
function bold(on: boolean): string {
  return `${ESC}E${on ? '\x01' : '\x00'}`;
}
// GS ! n — n's low nibble is the height multiplier minus 1, high nibble is the width multiplier
// minus 1 (both 0-7, i.e. 1x-8x). `mult` scales both axes equally. 2 (0x11) is what this file
// always sent for the business-name header before per-template sizing existed — kept as the "md"
// default so existing templates print unchanged.
function textSize(mult: 1 | 2 | 3): string {
  const nibble = mult - 1;
  return `${GS}!${String.fromCharCode((nibble << 4) | nibble)}`;
}
const BUSINESS_NAME_SIZE_MULT: Record<TextSizeChoice, 1 | 2 | 3> = { sm: 1, md: 2, lg: 3 };
// Literal newline characters, not the `ESC d n` control sequence — confirmed on real hardware that
// `ESC d` is not reliably honored by some generic/clone ESC/POS firmware, while plain `\n`
// characters (normal printable-line advances, not a control command) work everywhere. See
// print-agent's escpos.ts for the physical-hardware repro this was confirmed against.
function feed(lines: number): string {
  return '\n'.repeat(lines);
}
function cut(): string {
  return `${GS}V\x01`;
}
function divider(width: number): string {
  return `${'-'.repeat(width)}\n`;
}

const QR_ERROR_CORRECTION = { L: 48, M: 49, Q: 50, H: 51 } as const;

/** Standard ESC/POS "GS ( k" QR code sequence (select model 2 → set module size → set error
 * correction → store data → print), supported across most modern ESC/POS thermal printers —
 * renders the QR on the printer itself, no bitmap/image library needed. `data` is written as raw
 * bytes (QR byte mode), same convention as the rest of this file. */
function qrCode(data: string, moduleSize = 6, errorCorrection: keyof typeof QR_ERROR_CORRECTION = 'M'): string {
  const GSk = `${GS}(k`;
  const selectModel = `${GSk}\x04\x00\x31\x41\x32\x00`;
  const setSize = `${GSk}\x03\x00\x31\x43${String.fromCharCode(moduleSize)}`;
  const setErrorCorrection = `${GSk}\x03\x00\x31\x45${String.fromCharCode(QR_ERROR_CORRECTION[errorCorrection])}`;
  const storeLength = data.length + 3;
  const storeData = `${GSk}${String.fromCharCode(storeLength & 0xff)}${String.fromCharCode((storeLength >> 8) & 0xff)}\x31\x50\x30${data}`;
  const printSymbol = `${GSk}\x03\x00\x31\x51\x30`;
  return selectModel + setSize + setErrorCorrection + storeData + printSymbol;
}

function wrapText(text: string, width: number): string[] {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > width) {
      if (current) lines.push(current);
      current = word.length > width ? word.slice(0, width) : word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function twoCol(left: string, right: string, width: number): string {
  const gap = Math.max(1, width - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}\n`;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function underThousand(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return (TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '')).trim();
  return (ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ` and ${underThousand(n % 100)}` : '')).trim();
}

function integerToWordsIndian(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1_000);
  n %= 1_000;
  if (crore) parts.push(`${underThousand(crore)} Crore`);
  if (lakh) parts.push(`${underThousand(lakh)} Lakh`);
  if (thousand) parts.push(`${underThousand(thousand)} Thousand`);
  if (n) parts.push(underThousand(n));
  return parts.join(' ');
}

/** Ports `backend/app/modules/invoice_designer/amount_words.py::amount_in_words_inr` so the
 * "Amount in Words" line reads identically whether it came from the thermal or PDF path — Indian
 * numbering (lakh/crore) regardless of tenant currency, matching that function's own tradeoff. */
export function numberToWordsInr(amount: number, currencyLabel = 'Rupees'): string {
  const rupees = Math.trunc(amount);
  const paise = Math.round((amount - rupees) * 100);
  let words = `${currencyLabel} ${integerToWordsIndian(rupees)}`;
  if (paise) words += ` and ${underThousand(paise)} Paise`;
  return `${words} Only`;
}

export interface ReceiptBusinessInfo {
  companyName: string;
  /** From Invoice Designer's branding.business_name_size — defaults to 'md' (the size this file
   * always printed the header at before per-template sizing existed) when unset. */
  companyNameSize?: TextSizeChoice | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  gstNumber?: string | null;
  /** Only passed when the tenant's Invoice Designer template has branding.show_phone enabled —
   * see InvoiceSuccessDialog.tsx. */
  phone?: string | null;
  /** Pre-rendered ESC/POS raster bit-image command for the tenant's logo — see
   * `escposLogo.ts::buildLogoCommand`. Built separately (it's async; loads and rasterizes an
   * image) and passed in already-built, so this function itself stays synchronous. */
  logoCommand?: string | null;
}

export interface ReceiptFooterSection {
  text: string;
}

export interface ReceiptQrCode {
  caption: string;
  data: string;
  /** A pre-rasterized ESC/POS bit-image of the tenant's own uploaded QR, when they supplied one
   * for this type. Built by `buildQrImageCommand` before printing, because rasterizing needs a
   * canvas and a network fetch and this renderer is synchronous. When present it replaces the
   * generated code; `data` stays as the fallback for when the image could not be loaded. */
  imageCommand?: string | null;
}

/** The RevGenAI lead-gen footer — always the compact title/description/website/phone/QR form
 * from the BillIQ Promotion spec regardless of the tenant's Invoice Designer layout choice
 * (compact/standard/banner only apply to A4/PDF; a 58mm/80mm strip has no room for those). */
export interface ReceiptPromotion {
  title: string;
  /** Omitted (or empty) when the tenant's billiq_promotion.show_description is off — the
   * slogan is an explicit opt-in extra line, never mandatory. See InvoiceSuccessDialog.tsx. */
  description?: string | null;
  website: string;
  phone: string;
  qrUrl?: string | null;
}

export interface ReceiptItem {
  details?: string[];
  name: string;
  quantity: number;
  /** Printed after the quantity ("2.5 kg x 30.00"); pieces print as a bare number. */
  unit?: string | null;
  unitPrice: number;
  lineTotal: number;
  /** Multiple GST bills: the line's GST rate, printed after its price ("2 x 30.00 @5%"). */
  taxRate?: number | null;
}

/** One rate's row of a Multiple GST bill's GST summary. */
export interface ReceiptGstRow {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
}

/** Mirrors the checkbox fields under Invoice Designer's Invoice Info / Customer Details / Tax &
 * Summary sections (`InvoiceInfoConfig.fields`, `CustomerDetailsConfig.fields`,
 * `TaxSummaryConfig.fields`) — every field here has real backing data on `Invoice`; fields with
 * no backing data anywhere in the system (counter, order_number, customer email/address,
 * cess/shipping/packing — see escpos.ts's module comment) aren't represented here since there's
 * nothing to gate. Defaults to all-`true` when omitted, matching this file's pre-toggle behavior. */
export interface ReceiptFieldVisibility {
  invoiceNumber: boolean;
  date: boolean;
  time: boolean;
  dueDate: boolean;
  cashier: boolean;
  customerId: boolean;
  paymentMethod: boolean;
  paymentStatus: boolean;
  invoiceStatus: boolean;
  customerName: boolean;
  customerMobile: boolean;
  customerGstin: boolean;
  subtotal: boolean;
  discount: boolean;
  grandTotal: boolean;
  paid: boolean;
  outstanding: boolean;
  amountInWords: boolean;
}

const DEFAULT_VISIBILITY: ReceiptFieldVisibility = {
  invoiceNumber: true,
  date: true,
  time: true,
  dueDate: true,
  cashier: true,
  customerId: true,
  paymentMethod: true,
  paymentStatus: true,
  invoiceStatus: true,
  customerName: true,
  customerMobile: true,
  customerGstin: true,
  subtotal: true,
  discount: true,
  grandTotal: true,
  paid: true,
  outstanding: true,
  amountInWords: true,
};

export interface ReceiptData {
  documentMode?: 'order-bill';
  invoiceNumber: string;
  createdAt: string;
  cashierName: string;
  customerName?: string | null;
  customerPhone?: string | null;
  items: ReceiptItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  taxPercentage: number;
  /** Parcel (takeaway packing) charges, untaxed; printed after tax when non-zero. */
  parcelCharge?: number;
  parcelCount?: number;
  totalAmount: number;
  paymentMethod?: string;
  paymentLegs?: { payment_method: string; amount: number }[];
  amountTendered?: number | null;
  changeDue?: number | null;
  footer?: string | null;
  currency: string;
  decimalPrecision: number;
  /** From the tenant's Invoice Designer tax_summary.fields.round_off toggle — always 0 for
   * regular invoices today (see backend document_data.py), but a real, tenant-enabled line item
   * rather than a fabricated one, so it's shown when enabled for parity with the on-screen/PDF
   * receipt. */
  roundOff?: number;
  /** Enabled sections from the Designer template's footer.sections, already filtered/ordered by
   * the caller. Printed before the legacy single `footer` string above, so tenants using either
   * or both fields see everything they've configured. */
  footerSections?: ReceiptFooterSection[];
  /** Enabled QR codes from the Designer template's qr_barcode.* flags, already built by the
   * caller (see InvoiceSuccessDialog.tsx for the exact payload per QR type). */
  qrCodes?: ReceiptQrCode[];
  dueDate?: string | null;
  customerId?: string | null;
  /** Already formatted ("Partially Paid", "Paid" — title-cased, underscores replaced), matching
   * backend document_data.py's own formatting so thermal/PDF read identically. */
  paymentStatus?: string | null;
  invoiceStatus?: string | null;
  /** The buyer's GSTIN (a business customer's, saved on the bill). Never the shop's own, which
   * prints in the header. */
  customerGstin?: string | null;
  paidAmount?: number | null;
  outstandingAmount?: number | null;
  /** CGST/SGST/IGST are a derived 50/50 (or full) split of the single stored `taxAmount`, not a
   * real stored breakdown — same convention backend document_data.py already uses. When any of
   * these are present, they replace the combined "Tax (X%)" line. */
  cgst?: number | null;
  sgst?: number | null;
  igst?: number | null;
  /** Multiple GST bills only: the stored split replaces the derived one above, and these print a
   * Taxable Value line and a rate-wise GST summary. `supplyType` picks CGST + SGST or IGST. */
  gstSupplyType?: 'intra' | 'inter' | null;
  taxableAmount?: number | null;
  gstBreakdown?: ReceiptGstRow[] | null;
  amountInWords?: string | null;
  visibility?: Partial<ReceiptFieldVisibility>;
  /** Present only when the tenant's Designer template has billiq_promotion.enabled — see
   * InvoiceSuccessDialog.tsx. Printed last, after everything else, never before it. */
  promotion?: ReceiptPromotion | null;
}

function money(value: number, data: ReceiptData): string {
  const prefix = data.currency === 'INR' ? 'Rs.' : `${data.currency} `;
  return `${prefix}${value.toFixed(data.decimalPrecision)}`;
}

/** "GST Summary" — one line per rate, columns right-aligned to fit the paper: Rate, Taxable, then
 * CGST and SGST, or IGST. The PDF and the on-screen bill print the same table. */
function gstSummaryLines(data: ReceiptData, width: number): string[] {
  const rows = data.gstBreakdown ?? [];
  if (rows.length === 0) return [];
  const intra = data.gstSupplyType !== 'inter';
  const header = intra ? ['GST%', 'Taxable', 'CGST', 'SGST'] : ['GST%', 'Taxable', 'IGST'];
  const rateWidth = 5;
  const valueWidth = Math.floor((width - rateWidth) / (header.length - 1));
  const line = (cells: string[]) =>
    `${cells[0].padEnd(rateWidth)}${cells.slice(1).map((cell) => cell.padStart(valueWidth)).join('')}\n`;
  const amount = (value: number) => value.toFixed(data.decimalPrecision);
  return [
    'GST Summary\n',
    line(header),
    ...rows.map((row) =>
      line([
        `${row.rate}%`,
        amount(row.taxable),
        ...(intra ? [amount(row.cgst), amount(row.sgst)] : [amount(row.igst)]),
      ]),
    ),
  ];
}

/** Builds the ordered list of ESC/POS command/text fragments for a full receipt, sized to the
 * given thermal paper width. Pass the result straight to `qzTray.printRaw`. */
export function buildReceiptCommands(
  business: ReceiptBusinessInfo,
  data: ReceiptData,
  paperSize: ThermalPaperSize,
): string[] {
  const width = CHARS_PER_LINE[paperSize];
  const out: string[] = [];
  const createdAt = new Date(data.createdAt);
  const v: ReceiptFieldVisibility = { ...DEFAULT_VISIBILITY, ...data.visibility };
  const isOrderBill = data.documentMode === 'order-bill';

  out.push(init());
  if (business.logoCommand) {
    out.push(align('center'), business.logoCommand, feed(1));
  }
  out.push(align('center'), bold(true), textSize(BUSINESS_NAME_SIZE_MULT[business.companyNameSize ?? 'md']));
  out.push(`${business.companyName}\n`);
  out.push(textSize(1), bold(false));

  const addressLines = [
    business.addressLine1,
    [business.addressLine2, business.city, business.state, business.pincode].filter(Boolean).join(', '),
    business.gstNumber ? `GSTIN: ${business.gstNumber}` : null,
    business.phone ? `Ph: ${business.phone}` : null,
  ].filter((line): line is string => Boolean(line && line.trim()));
  for (const line of addressLines) {
    for (const wrapped of wrapText(line, width)) out.push(`${wrapped}\n`);
  }

  out.push(align('left'), divider(width));
  if (v.invoiceNumber || v.date) {
    out.push(twoCol(v.invoiceNumber ? `Bill: ${data.invoiceNumber}` : '', v.date ? createdAt.toLocaleDateString() : '', width));
  }
  if (v.time) out.push(`${createdAt.toLocaleTimeString()}\n`);
  if (v.dueDate && data.dueDate) out.push(`Due: ${new Date(data.dueDate).toLocaleDateString()}\n`);
  if (v.cashier) out.push(`Cashier: ${data.cashierName}\n`);
  if (v.customerId && data.customerId) out.push(`Customer ID: ${data.customerId}\n`);
  {
    const name = v.customerName ? data.customerName : null;
    const phone = v.customerMobile ? data.customerPhone : null;
    if (name || phone) out.push(`Customer: ${[name, phone ? `(${phone})` : null].filter(Boolean).join(' ')}\n`);
  }
  if (v.customerGstin && data.customerGstin) out.push(`Customer GSTIN: ${data.customerGstin}\n`);
  if (!isOrderBill && v.paymentStatus && data.paymentStatus) out.push(`Payment Status: ${data.paymentStatus}\n`);
  if (v.invoiceStatus && data.invoiceStatus) out.push(`Status: ${data.invoiceStatus}\n`);
  out.push(divider(width));

  for (const item of data.items) {
    for (const wrapped of wrapText(item.name, width)) out.push(`${wrapped}\n`);
    for (const detail of item.details ?? []) {
      for (const wrapped of wrapText(detail, width - 2)) out.push(`  ${wrapped}\n`);
    }
    out.push(
      twoCol(
        `  ${formatQuantityWithUnit(item.quantity, item.unit)} x ${item.unitPrice.toFixed(data.decimalPrecision)}${
          item.taxRate != null ? ` @${item.taxRate}%` : ''
        }`,
        money(item.lineTotal, data),
        width,
      ),
    );
  }
  out.push(divider(width));

  if (v.subtotal) out.push(twoCol('Subtotal', money(data.subtotal, data), width));
  if (v.discount && data.discountAmount > 0) out.push(twoCol('Discount', `-${money(data.discountAmount, data)}`, width));

  const hasGstSplit = data.cgst != null || data.sgst != null || data.igst != null;
  if (data.gstSupplyType) {
    // A Multiple GST bill always prints its taxable value and its own split, never both splits.
    if (data.taxableAmount != null) out.push(twoCol('Taxable Value', money(data.taxableAmount, data), width));
    if (data.gstSupplyType === 'intra') {
      out.push(twoCol('CGST', money(data.cgst ?? 0, data), width));
      out.push(twoCol('SGST', money(data.sgst ?? 0, data), width));
    } else {
      out.push(twoCol('IGST', money(data.igst ?? 0, data), width));
    }
  } else if (hasGstSplit) {
    if (data.cgst != null) out.push(twoCol('CGST', money(data.cgst, data), width));
    if (data.sgst != null) out.push(twoCol('SGST', money(data.sgst, data), width));
    if (data.igst != null) out.push(twoCol('IGST', money(data.igst, data), width));
  } else if (data.taxAmount > 0) {
    out.push(twoCol(`Tax (${data.taxPercentage}%)`, money(data.taxAmount, data), width));
  }

  if (data.parcelCharge) {
    const label = data.parcelCount ? `Parcel charges (${data.parcelCount})` : 'Parcel charges';
    out.push(twoCol(label, money(data.parcelCharge, data), width));
  }
  if (data.roundOff != null) out.push(twoCol('Round Off', money(data.roundOff, data), width));
  if (isOrderBill || v.grandTotal) {
    out.push(bold(true));
    out.push(twoCol(isOrderBill ? 'Amount due' : 'TOTAL', money(data.totalAmount, data), width));
    out.push(bold(false));
  }
  if (!isOrderBill) {
    if (v.paymentMethod && data.paymentMethod) out.push(`Payment: ${data.paymentMethod.toUpperCase()}\n`);
    for (const leg of data.paymentLegs ?? []) out.push(twoCol(leg.payment_method.toUpperCase(), money(leg.amount, data), width));
    if (data.amountTendered != null) out.push(twoCol('Tendered', money(data.amountTendered, data), width));
    if (data.changeDue != null && data.changeDue > 0) out.push(twoCol('Change', money(data.changeDue, data), width));
    if (v.paid && data.paidAmount != null) out.push(twoCol('Paid', money(data.paidAmount, data), width));
    if (v.outstanding && data.outstandingAmount != null && data.outstandingAmount > 0) {
      out.push(twoCol('Outstanding', money(data.outstandingAmount, data), width));
    }
  }
  if (v.amountInWords && data.amountInWords) {
    for (const wrapped of wrapText(data.amountInWords, width)) out.push(`${wrapped}\n`);
  }

  const gstLines = gstSummaryLines(data, width);
  if (gstLines.length > 0) out.push(divider(width), ...gstLines);

  const footerLines = [
    ...(data.footerSections ?? []).map((section) => section.text),
    data.footer,
  ].filter((text): text is string => Boolean(text && text.trim()));
  if (footerLines.length > 0) {
    out.push(divider(width), align('center'));
    for (const text of footerLines) {
      for (const wrapped of wrapText(text, width)) out.push(`${wrapped}\n`);
    }
  }

  if (data.qrCodes && data.qrCodes.length > 0) {
    out.push(align('center'));
    for (const { caption, data: qrData, imageCommand } of data.qrCodes) {
      out.push(feed(1), `${caption}\n`, imageCommand || qrCode(qrData), feed(1));
    }
  }

  if (data.promotion) {
    // Always exactly two text lines (title, then website+phone combined) — the slogan is an
    // explicit opt-in extra line, never mandatory. See ReceiptPromotion's own comment.
    out.push(divider(width), align('center'), bold(true));
    for (const wrapped of wrapText(data.promotion.title, width)) out.push(`${wrapped}\n`);
    out.push(bold(false));
    if (data.promotion.description) {
      for (const wrapped of wrapText(data.promotion.description, width)) out.push(`${wrapped}\n`);
    }
    for (const wrapped of wrapText(`${data.promotion.website} · ${data.promotion.phone}`, width)) out.push(`${wrapped}\n`);
    if (data.promotion.qrUrl) {
      // Smaller module size than the default (6) so the QR still fits a 58mm head comfortably.
      out.push(feed(1), qrCode(data.promotion.qrUrl, 4), feed(1));
    }
  }

  // 3 lines before cutting — kept in sync with print-agent's escpos.ts (see feed()'s own comment
  // for why this switched to literal newlines; tuned down from 6 on real hardware) so QZ Tray/Web
  // USB/Web Bluetooth receipts eject the same way as this agent's.
  out.push(feed(3), cut());
  return out;
}

/** A standalone printer/connectivity check for Settings > Automatic Printing's "Test Print"
 * button. Deliberately independent of ReceiptData/any invoice — no amount, customer, or
 * transaction data of any kind, so it can never be mistaken for (or accidentally create) a real
 * sale record. */
export function buildTestPrintCommands(paperSize: ThermalPaperSize): string[] {
  const width = CHARS_PER_LINE[paperSize];
  const now = new Date();
  const out: string[] = [];
  out.push(init(), align('center'), bold(true), textSize(2));
  out.push('RevGen BillIQ\n');
  out.push(textSize(1));
  out.push('Printer Test\n');
  out.push(bold(false));
  out.push(`${paperSize}\n`);
  out.push(`${now.toLocaleDateString()} ${now.toLocaleTimeString()}\n`);
  out.push(divider(width));
  out.push('Printer connection successful\n');
  out.push(divider(width));
  out.push(feed(3), cut());
  return out;
}

/** What the kitchen needs to cook one ticket. Deliberately has no prices, totals, tax or
 * customer contact details on it: a KOT is a work order for the pass, and putting money on it
 * only invites it being handed to a customer as a bill. */
export interface KotTicketData {
  kotNumber: string;
  orderNumber: string;
  /** Null for takeaway — printed as TAKEAWAY so the kitchen plates it differently. */
  tableName?: string | null;
  orderType: 'dine_in' | 'takeaway';
  createdAt: string;
  /** Reprints must be obvious, or the kitchen cooks the same ticket twice. */
  reprint?: boolean;
  items: { name: string; quantity: number; notes?: string | null }[];
  notes?: string | null;
}

/** The big line at the top of a kitchen ticket that tells a cook where the food is going.
 *
 * Restaurants name their tables both ways — "4" and "Table 4" are both common — so prefixing
 * unconditionally prints TABLE TABLE 4 for half of them. Kept in step with
 * `features/restaurant/lib/tableLabel.ts`, which does the same job on screen.
 */
function kotTableLine(tableName: string | null | undefined): string {
  const trimmed = (tableName ?? '').trim().toUpperCase();
  if (!trimmed) return 'TABLE -';
  return /^TABLE\b/.test(trimmed) ? trimmed : `TABLE ${trimmed}`;
}

/** "2", "2.5", "0.25" on a ticket, never "2.5000000001". */
function kotQuantity(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

/** `lead` followed by `text` wrapped to the ticket, with continuation lines indented under the
 * text rather than under the lead, so the quantities stay a clean column down the left edge. */
function hangingWrap(lead: string, text: string, width: number): string[] {
  const pad = ' '.repeat(lead.length);
  return wrapText(text, Math.max(8, width - lead.length)).map((line, i) => `${i === 0 ? lead : pad}${line}`);
}

/** Builds the ESC/POS for a kitchen ticket.
 *
 * Compact enough for a 58 mm roll: one line per dish — "2 x Paneer Tikka" — in bold normal-size
 * text, with a long name wrapping under the name rather than under the quantity. Only the table /
 * TAKEAWAY line is double size, because that is what a cook reads across the pass. The earlier
 * layout printed a double-size "2 x" on a line of its own above every dish, which doubled the
 * length of the ticket and looked oversized on 58 mm kitchen printers.
 *
 * Same layout as the Android app's kotDocument.ts. The Print Agent has a copy of this function
 * (print-agent/src/renderer/escpos.ts) — change both together.
 */
export function buildKotCommands(data: KotTicketData, paperSize: ThermalPaperSize): string[] {
  const width = CHARS_PER_LINE[paperSize];
  const out: string[] = [];
  const createdAt = new Date(data.createdAt);

  out.push(init(), align('center'), bold(true));
  out.push(`${data.kotNumber}\n`);
  if (data.reprint) {
    out.push('*** REPRINT ***\n');
  }

  // Double width halves the columns, so a long table name wraps at half the ticket width.
  const where = data.orderType === 'takeaway' ? 'TAKEAWAY' : kotTableLine(data.tableName);
  out.push(textSize(2));
  for (const line of wrapText(where, Math.floor(width / 2))) out.push(`${line}\n`);
  out.push(textSize(1), bold(false));

  out.push(align('left'), divider(width));
  const time = createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  out.push(twoCol(`Order: ${data.orderNumber}`, time, width));
  out.push(divider(width));

  for (const item of data.items) {
    const lead = `${kotQuantity(item.quantity)} x `;
    out.push(bold(true));
    for (const line of hangingWrap(lead, item.name, width)) out.push(`${line}\n`);
    out.push(bold(false));
    for (const note of item.notes?.split(/\r?\n/) ?? []) {
      if (!note.trim()) continue;
      for (const line of hangingWrap(`${' '.repeat(lead.length)}>> `, note, width)) out.push(`${line}\n`);
    }
  }

  out.push(divider(width));
  if (data.notes) {
    for (const wrapped of wrapText(`NOTE: ${data.notes}`, width)) out.push(`${wrapped}\n`);
    out.push(divider(width));
  }

  out.push(feed(3), cut());
  return out;
}
