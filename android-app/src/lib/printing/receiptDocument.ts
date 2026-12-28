import type { ReceiptBusinessInfo, ReceiptData, ThermalPaperSize } from '@/lib/printing/escpos';
import { DocBuilder, columnsFor, type LineSize, type PrintDocument } from './document';
import type { ReceiptLayout } from './printLayout';

const QR_ERROR_CORRECTION = { L: 48, M: 49, Q: 50, H: 51 } as const;

/** The standard ESC/POS "GS ( k" QR sequence — the printer draws the code itself (same as the
 * shared escpos.ts qrCode, which isn't exported). */
export function qrCommand(data: string, moduleSize = 6, errorCorrection: keyof typeof QR_ERROR_CORRECTION = 'M'): string {
  const GSk = '\x1D(k';
  const storeLength = data.length + 3;
  return (
    `${GSk}\x04\x00\x31\x41\x32\x00` +
    `${GSk}\x03\x00\x31\x43${String.fromCharCode(moduleSize)}` +
    `${GSk}\x03\x00\x31\x45${String.fromCharCode(QR_ERROR_CORRECTION[errorCorrection])}` +
    `${GSk}${String.fromCharCode(storeLength & 0xff)}${String.fromCharCode((storeLength >> 8) & 0xff)}\x31\x50\x30${data}` +
    `${GSk}\x03\x00\x31\x51\x30`
  );
}

function amount(value: number, data: ReceiptData): string {
  const prefix = data.currency === 'INR' ? 'Rs.' : `${data.currency} `;
  return `${prefix}${value.toFixed(data.decimalPrecision)}`;
}

function quantity(value: number, unit?: string | null): string {
  const number = Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  // Loose items print their unit ("2.5 kg"); pieces stay a bare number, as before units existed.
  return unit && unit !== 'pcs' ? `${number} ${unit}` : number;
}

/** A customer receipt with the content the shared web builders assembled (business details,
 * template field toggles, footer, QR codes, promotion) laid out per this device's ReceiptLayout.
 * A field is printed only when both the tenant's template and the device layout allow it. */
export function buildReceiptDocument(
  business: ReceiptBusinessInfo,
  data: ReceiptData,
  layout: ReceiptLayout,
  paper: ThermalPaperSize,
): PrintDocument {
  const smallFont = layout.textSize === 'small';
  const doc: PrintDocument = { paper, smallFont, columns: columnsFor(paper, smallFont), lines: [] };
  const b = new DocBuilder(doc);
  const v = { ...data.visibility };
  const on = (templateFlag: boolean | undefined) => templateFlag !== false;
  const createdAt = new Date(data.createdAt);
  const head = layout.headerAlign;

  // ---- Business header ----
  if (layout.showLogo && business.logoCommand) b.image(business.logoCommand, 'LOGO');
  const nameSize: LineSize =
    layout.businessNameSize === 'normal'
      ? 'normal'
      : layout.businessNameSize === 'large'
        ? 'big'
        : business.companyNameSize === 'sm'
          ? 'normal'
          : 'big';
  b.text(business.companyName, { align: head, bold: true, size: nameSize });
  if (layout.showAddress) {
    const second = [business.addressLine2, business.city, business.state, business.pincode].filter(Boolean).join(', ');
    for (const line of [business.addressLine1, second]) if (line && line.trim()) b.text(line, { align: head });
  }
  if (layout.showGstin && business.gstNumber) b.text(`GSTIN: ${business.gstNumber}`, { align: head });
  if (layout.showPhone && business.phone) b.text(`Ph: ${business.phone}`, { align: head });

  // ---- Bill details ----
  b.rule();
  const billNo = layout.showBillNumber && on(v.invoiceNumber) ? `Bill: ${data.invoiceNumber}` : '';
  const date = layout.showDateTime && on(v.date) ? createdAt.toLocaleDateString() : '';
  const time = layout.showDateTime && on(v.time) ? createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  if (billNo || date) b.pair(billNo, date);
  if (time || (layout.showCashier && on(v.cashier) && data.cashierName)) {
    b.pair(layout.showCashier && on(v.cashier) && data.cashierName ? `Cashier: ${data.cashierName}` : '', time);
  }
  if (on(v.dueDate) && data.dueDate) b.text(`Due: ${new Date(data.dueDate).toLocaleDateString()}`);
  if (layout.showCustomer) {
    const name = on(v.customerName) ? data.customerName : null;
    const phone = on(v.customerMobile) ? data.customerPhone : null;
    if (name || phone) b.text(`Customer: ${[name, phone ? `(${phone})` : null].filter(Boolean).join(' ')}`);
    if (on(v.customerId) && data.customerId) b.text(`Customer ID: ${data.customerId}`);
    if (on(v.customerGstin) && data.customerGstin && data.customerGstin !== business.gstNumber) b.text(`Customer GSTIN: ${data.customerGstin}`);
  }
  const isOrderBill = data.documentMode === 'order-bill';
  if (!isOrderBill && on(v.paymentStatus) && data.paymentStatus) b.text(`Payment Status: ${data.paymentStatus}`);
  if (on(v.invoiceStatus) && data.invoiceStatus) b.text(`Status: ${data.invoiceStatus}`);
  b.rule();

  // ---- Items ----
  for (const item of data.items) {
    if (layout.itemStyle === 'compact') {
      const lead = `${quantity(item.quantity, item.unit)} x `;
      const total = amount(item.lineTotal, data).replace(/^Rs\./, '');
      // Name wraps under itself; the amount sits on the line where the name ends.
      const width = doc.columns;
      const nameLines = wrapForTotal(`${lead}${item.name}`, width, total.length + 1, ' '.repeat(lead.length));
      nameLines.forEach((line, i) => {
        if (i === nameLines.length - 1) b.pair(line, total);
        else b.line(line);
      });
    } else {
      b.text(item.name, { indent: '  ' });
      b.pair(
        `  ${quantity(item.quantity, item.unit)} x ${item.unitPrice.toFixed(data.decimalPrecision)}${
          item.taxRate != null ? ` @${item.taxRate}%` : ''
        }`,
        amount(item.lineTotal, data),
      );
    }
    for (const detail of item.details ?? []) b.text(detail, { indent: '  ' });
  }
  b.rule();

  // ---- Totals ----
  if (layout.showSubtotal && on(v.subtotal)) b.pair('Subtotal', amount(data.subtotal, data));
  if (on(v.discount) && data.discountAmount > 0) b.pair('Discount', `-${amount(data.discountAmount, data)}`);
  if (data.gstSupplyType) {
    // A Multiple GST bill always prints its taxable value and its own split — the lines have to
    // add up to the total, whatever the receipt layout hides.
    if (data.taxableAmount != null) b.pair('Taxable Value', amount(data.taxableAmount, data));
    if (data.gstSupplyType === 'intra') {
      b.pair('CGST', amount(data.cgst ?? 0, data));
      b.pair('SGST', amount(data.sgst ?? 0, data));
    } else {
      b.pair('IGST', amount(data.igst ?? 0, data));
    }
  } else if (layout.showTax) {
    const hasSplit = data.cgst != null || data.sgst != null || data.igst != null;
    if (hasSplit) {
      if (data.cgst != null) b.pair('CGST', amount(data.cgst, data));
      if (data.sgst != null) b.pair('SGST', amount(data.sgst, data));
      if (data.igst != null) b.pair('IGST', amount(data.igst, data));
    } else if (data.taxAmount > 0) {
      b.pair(`Tax (${data.taxPercentage}%)`, amount(data.taxAmount, data));
    }
  }
  // Untaxed, after tax — and printed whenever it's on the bill, or the lines wouldn't add up.
  if (data.parcelCharge) {
    b.pair(data.parcelCount ? `Parcel charges (${data.parcelCount})` : 'Parcel charges', amount(data.parcelCharge, data));
  }
  if (data.roundOff != null) b.pair('Round Off', amount(data.roundOff, data));
  if (isOrderBill || on(v.grandTotal)) b.pair(isOrderBill ? 'Amount due' : 'TOTAL', amount(data.totalAmount, data), { bold: true, size: 'tall' });
  if (!isOrderBill) {
    for (const leg of data.paymentLegs ?? []) b.pair(leg.payment_method.toUpperCase(), amount(leg.amount, data));
  }

  if (!isOrderBill && layout.showPayment) {
    if (on(v.paymentMethod) && data.paymentMethod) b.text(`Payment: ${data.paymentMethod.toUpperCase()}`);
    if (data.amountTendered != null) b.pair('Tendered', amount(data.amountTendered, data));
    if (data.changeDue != null && data.changeDue > 0) b.pair('Change', amount(data.changeDue, data));
    if (on(v.paid) && data.paidAmount != null) b.pair('Paid', amount(data.paidAmount, data));
    if (on(v.outstanding) && data.outstandingAmount != null && data.outstandingAmount > 0) {
      b.pair('Outstanding', amount(data.outstandingAmount, data));
    }
  }
  if (layout.showAmountInWords && on(v.amountInWords) && data.amountInWords) b.text(data.amountInWords);

  // ---- GST summary (Multiple GST bills): one line per rate, as the web receipt and PDF print ----
  if (data.gstBreakdown?.length) {
    const intra = data.gstSupplyType !== 'inter';
    const header = intra ? ['GST%', 'Taxable', 'CGST', 'SGST'] : ['GST%', 'Taxable', 'IGST'];
    const rateWidth = 5;
    const valueWidth = Math.floor((doc.columns - rateWidth) / (header.length - 1));
    const row = (cells: string[]) => `${cells[0].padEnd(rateWidth)}${cells.slice(1).map((c) => c.padStart(valueWidth)).join('')}`;
    const fixed = (value: number) => value.toFixed(data.decimalPrecision);
    b.rule();
    b.line('GST Summary');
    b.line(row(header));
    for (const r of data.gstBreakdown) {
      b.line(row([`${r.rate}%`, fixed(r.taxable), ...(intra ? [fixed(r.cgst), fixed(r.sgst)] : [fixed(r.igst)])]));
    }
  }

  // ---- Footer, QR codes, promotion ----
  if (layout.showFooter) {
    const override = layout.footerOverride.trim();
    const footer = override
      ? [override]
      : [...(data.footerSections ?? []).map((s) => s.text), data.footer].filter((t): t is string => Boolean(t && t.trim()));
    if (footer.length > 0) {
      b.rule();
      for (const text of footer) b.text(text, { align: 'center' });
    }
  }
  if (layout.showQrCodes && data.qrCodes?.length) {
    for (const qr of data.qrCodes) {
      b.feed(1).text(qr.caption, { align: 'center' });
      b.image(qr.imageCommand || qrCommand(qr.data), `QR · ${qr.caption}`);
    }
  }
  if (data.promotion) {
    b.rule();
    b.text(data.promotion.title, { align: 'center', bold: true });
    if (data.promotion.description) b.text(data.promotion.description, { align: 'center' });
    b.text(`${data.promotion.website} · ${data.promotion.phone}`, { align: 'center' });
    // A smaller module than the default so the code still fits a 58 mm head.
    if (data.promotion.qrUrl) b.image(qrCommand(data.promotion.qrUrl, 4), 'QR · BillIQ');
  }

  doc.lines = b.lines;
  return doc;
}

/** Wraps `text` (continuation lines indented) so its last line leaves `reserve` columns free for
 * an amount; when it can't, the amount gets a line of its own. */
export function wrapForTotal(text: string, width: number, reserve: number, indent: string): string[] {
  const words = text.split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const piece = word.slice(0, Math.max(1, width - indent.length));
    const next = current ? `${current} ${piece}` : piece;
    if (next.length > width && current) {
      lines.push(current);
      current = `${indent}${piece}`;
    } else {
      current = next.slice(0, width);
    }
  }
  lines.push(current);
  if (lines[lines.length - 1].length + reserve > width) lines.push('');
  return lines;
}
