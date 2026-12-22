import type { KotTicketData, ReceiptBusinessInfo, ReceiptData } from '@/lib/printing/escpos';
import { toBytes } from '@/lib/printing/escposBytes';
import { columnsFor, toEscPos, wrap, type PrintDocument } from '../document';
import { buildKotDocument } from '../kotDocument';
import { DEFAULT_KOT_LAYOUT, DEFAULT_RECEIPT_LAYOUT, mergeLayout } from '../printLayout';
import { buildReceiptDocument, wrapForTotal } from '../receiptDocument';

const ticket: KotTicketData = {
  kotNumber: 'KOT-000018',
  orderNumber: 'ORD-000029',
  tableName: '3',
  orderType: 'dine_in',
  createdAt: '2026-12-08T03:31:53Z',
  items: [
    { name: 'ABC Juice', quantity: 1 },
    { name: 'Apple Milk Shake', quantity: 3 },
    { name: 'Hyderabadi Chicken Dum Biryani Family Pack', quantity: 2, notes: 'extra raita and less spicy' },
  ],
  notes: 'Birthday table',
};

function texts(doc: PrintDocument): string[] {
  return doc.lines.flatMap((l) => (l.kind === 'text' ? [l.text] : l.kind === 'rule' ? ['-'.repeat(doc.columns)] : []));
}

function widthOk(doc: PrintDocument) {
  for (const line of doc.lines) {
    if (line.kind !== 'text') continue;
    const limit = line.size === 'big' ? doc.columns / 2 : doc.columns;
    expect(line.text.length).toBeLessThanOrEqual(limit);
  }
}

describe('KOT document', () => {
  it('prints each dish as "qty x name" on one line, sized for 58 mm', () => {
    const doc = buildKotDocument(ticket, DEFAULT_KOT_LAYOUT, '58mm');
    expect(doc.columns).toBe(32);
    const lines = texts(doc);
    expect(lines).toContain('1 x ABC Juice');
    expect(lines).toContain('3 x Apple Milk Shake');
    widthOk(doc);
  });

  it('wraps a long dish name under the name, with its note indented below', () => {
    const lines = texts(buildKotDocument(ticket, DEFAULT_KOT_LAYOUT, '58mm'));
    const start = lines.findIndex((l) => l.startsWith('2 x Hyderabadi'));
    expect(start).toBeGreaterThan(-1);
    expect(lines[start + 1].startsWith('    ')).toBe(true); // under "Hyderabadi", not under "2"
    expect(lines.some((l) => l.trim().startsWith('>> extra raita'))).toBe(true);
  });

  it('keeps item lines normal size (no double-width) by default; the table line stays big', () => {
    const doc = buildKotDocument(ticket, DEFAULT_KOT_LAYOUT, '58mm');
    const item = doc.lines.find((l) => l.kind === 'text' && l.text === '1 x ABC Juice');
    expect(item).toMatchObject({ size: 'normal', bold: true });
    const table = doc.lines.find((l) => l.kind === 'text' && l.text === 'TABLE 3');
    expect(table).toMatchObject({ size: 'big' });
    // GS ! 0x11 (double width+height) appears exactly once: the table line.
    const bytes = toEscPos(doc).join('');
    expect(bytes.split('\x1D!\x11').length - 1).toBe(1);
  });

  it('small text uses Font B and its wider line (42 columns on 58 mm)', () => {
    const doc = buildKotDocument(ticket, { ...DEFAULT_KOT_LAYOUT, itemSize: 'small' }, '58mm');
    expect(doc.columns).toBe(42);
    expect(toEscPos(doc).join('')).toContain('\x1BM\x01');
    widthOk(doc);
  });

  it('large items are double height only, so a 58 mm line still holds 32 characters', () => {
    const doc = buildKotDocument(ticket, { ...DEFAULT_KOT_LAYOUT, itemSize: 'large' }, '58mm');
    expect(doc.lines.find((l) => l.kind === 'text' && l.text === '1 x ABC Juice')).toMatchObject({ size: 'tall' });
    widthOk(doc);
  });

  it('respects restaurant ticket fields and device toggles', () => {
    const fields = { restaurant_name: true, table_number: true, kot_number: false, date_time: true, customer_name: true, order_notes: true };
    const lines = texts(
      buildKotDocument(ticket, { ...DEFAULT_KOT_LAYOUT, showOrderNumber: false, showRestaurantName: true }, '80mm', { fields, restaurantName: 'Sri Bhavan' }),
    );
    expect(lines).toContain('Sri Bhavan');
    expect(lines.some((l) => l.includes('KOT-000018'))).toBe(false);
    expect(lines.some((l) => l.includes('ORD-000029'))).toBe(false);
  });

  it('marks reprints and prints TAKEAWAY for takeaway orders', () => {
    const lines = texts(buildKotDocument({ ...ticket, reprint: true, orderType: 'takeaway', tableName: null }, DEFAULT_KOT_LAYOUT, '80mm'));
    expect(lines).toContain('KOT-000018 (REPRINT)');
    expect(lines).toContain('TAKEAWAY');
  });

  it('is far shorter than the old two-lines-per-dish ticket', () => {
    const doc = buildKotDocument({ ...ticket, items: ticket.items.slice(0, 2), notes: null }, DEFAULT_KOT_LAYOUT, '58mm');
    // 2 header lines + rule + order/time + rule + 2 dishes + rule
    expect(doc.lines.length).toBeLessThanOrEqual(8);
  });

  it('produces bytes the printer can take (all single-byte characters)', () => {
    const bytes = toBytes(toEscPos(buildKotDocument(ticket, DEFAULT_KOT_LAYOUT, '58mm')));
    expect(bytes.length).toBeGreaterThan(50);
  });
});

const business: ReceiptBusinessInfo = {
  companyName: 'Sri Krishna Bhavan',
  addressLine1: '12 Gandhi Road',
  city: 'Coimbatore',
  gstNumber: '33ABCDE1234F1Z5',
  phone: '98400 00000',
};

const receiptData: ReceiptData = {
  invoiceNumber: 'INV-000123',
  createdAt: '2026-12-08T10:00:00Z',
  cashierName: 'Kalai',
  customerName: 'Ravi',
  items: [
    { name: 'Masala Dosa', quantity: 2, unitPrice: 90, lineTotal: 180 },
    { name: 'Fresh Lime Soda Sweet and Salt Special Large', quantity: 2, unitPrice: 70, lineTotal: 140 },
  ],
  subtotal: 320,
  discountAmount: 0,
  taxAmount: 16,
  taxPercentage: 5,
  totalAmount: 336,
  paymentMethod: 'upi',
  footer: 'Thank you, visit again!',
  currency: 'INR',
  decimalPrecision: 2,
};

describe('Receipt document', () => {
  it('compact items: "qty x name" and the amount on one line, within 58 mm', () => {
    const doc = buildReceiptDocument(business, receiptData, DEFAULT_RECEIPT_LAYOUT, '58mm');
    const lines = texts(doc);
    expect(lines.some((l) => l.startsWith('2 x Masala Dosa') && l.endsWith('180.00'))).toBe(true);
    widthOk(doc);
  });

  it('detailed items: name, then qty × rate and the amount', () => {
    const lines = texts(buildReceiptDocument(business, receiptData, { ...DEFAULT_RECEIPT_LAYOUT, itemStyle: 'detailed' }, '80mm'));
    const at = lines.indexOf('Masala Dosa');
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1]).toMatch(/^ {2}2 x 90\.00 +Rs\.180\.00$/);
  });

  it('hides fields switched off on the device and uses the footer override', () => {
    const layout = { ...DEFAULT_RECEIPT_LAYOUT, showGstin: false, showCashier: false, footerOverride: 'Free Wi-Fi: KRISHNA' };
    const lines = texts(buildReceiptDocument(business, receiptData, layout, '80mm'));
    expect(lines.some((l) => l.includes('GSTIN'))).toBe(false);
    expect(lines.some((l) => l.includes('Cashier'))).toBe(false);
    expect(lines).toContain('Free Wi-Fi: KRISHNA');
    expect(lines.some((l) => l.includes('visit again'))).toBe(false);
  });

  it('keeps a field the invoice template turned off hidden', () => {
    const lines = texts(buildReceiptDocument(business, { ...receiptData, visibility: { cashier: false } }, DEFAULT_RECEIPT_LAYOUT, '80mm'));
    expect(lines.some((l) => l.includes('Cashier'))).toBe(false);
  });

  it('left-aligns the header when asked', () => {
    const doc = buildReceiptDocument(business, receiptData, { ...DEFAULT_RECEIPT_LAYOUT, headerAlign: 'left' }, '80mm');
    expect(doc.lines.find((l) => l.kind === 'text' && l.text === 'Sri Krishna Bhavan')).toMatchObject({ align: 'left' });
  });

  it('prints loose quantities with their unit, pieces as a bare number', () => {
    const shop: ReceiptData = {
      ...receiptData,
      items: [
        { name: 'Urea', quantity: 2.5, unit: 'kg', unitPrice: 30, lineTotal: 75 },
        { name: 'Neem Oil', quantity: 2, unit: 'pcs', unitPrice: 120, lineTotal: 240 },
      ],
    };
    const compact = texts(buildReceiptDocument(business, shop, DEFAULT_RECEIPT_LAYOUT, '80mm'));
    expect(compact.some((l) => l.startsWith('2.5 kg x Urea'))).toBe(true);
    expect(compact.some((l) => l.startsWith('2 x Neem Oil'))).toBe(true);
    const detailed = texts(buildReceiptDocument(business, shop, { ...DEFAULT_RECEIPT_LAYOUT, itemStyle: 'detailed' }, '80mm'));
    expect(detailed[detailed.indexOf('Urea') + 1]).toMatch(/^ {2}2\.5 kg x 30\.00 +Rs\.75\.00$/);
    expect(detailed.some((l) => l.includes('pcs'))).toBe(false);
  });
});

describe('text fitting', () => {
  it('splits a word longer than the line instead of cutting it off', () => {
    expect(wrap('Supercalifragilisticexpialidocious', 10)).toEqual(['Supercalif', 'ragilistic', 'expialidoc', 'ious']);
  });

  it('leaves room for the amount on the last line, or gives it its own line', () => {
    expect(wrapForTotal('2 x Dosa', 32, 7, '    ')).toEqual(['2 x Dosa']);
    const long = wrapForTotal('2 x Paneer Butter Masala Special Combo', 32, 7, '    ');
    expect(long[long.length - 1].length + 7).toBeLessThanOrEqual(32);
  });

  it('column counts match the printer fonts', () => {
    expect([columnsFor('58mm', false), columnsFor('58mm', true), columnsFor('80mm', false), columnsFor('80mm', true)]).toEqual([32, 42, 48, 64]);
  });

  it('old saved layouts merge over the defaults', () => {
    expect(mergeLayout(DEFAULT_KOT_LAYOUT, { itemSize: 'small', bogus: 1, showTime: 'yes' })).toEqual({ ...DEFAULT_KOT_LAYOUT, itemSize: 'small' });
  });
});

describe('Receipt document — Multiple GST bill', () => {
  const gstData: ReceiptData = {
    ...receiptData,
    items: [
      { name: 'Urea', quantity: 1, unitPrice: 100, lineTotal: 105, taxRate: 5 },
      { name: 'Pesticide', quantity: 1, unitPrice: 100, lineTotal: 118, taxRate: 18 },
    ],
    subtotal: 200,
    taxAmount: 23,
    totalAmount: 223,
    gstSupplyType: 'intra',
    taxableAmount: 200,
    cgst: 11.5,
    sgst: 11.5,
    igst: null,
    gstBreakdown: [
      { rate: 5, taxable: 100, cgst: 2.5, sgst: 2.5, igst: 0, tax: 5 },
      { rate: 18, taxable: 100, cgst: 9, sgst: 9, igst: 0, tax: 18 },
    ],
  };

  it('prints the taxable value, its own CGST + SGST and the rate-wise summary, within 58 mm', () => {
    const doc = buildReceiptDocument(business, gstData, DEFAULT_RECEIPT_LAYOUT, '58mm');
    const lines = texts(doc);
    expect(lines.some((l) => /^Taxable Value +Rs\.200\.00$/.test(l))).toBe(true);
    expect(lines.some((l) => /^CGST +Rs\.11\.50$/.test(l))).toBe(true);
    expect(lines.some((l) => /^SGST +Rs\.11\.50$/.test(l))).toBe(true);
    expect(lines.some((l) => l.startsWith('IGST'))).toBe(false);
    expect(lines.some((l) => l.startsWith('Tax ('))).toBe(false);
    expect(lines).toContain('GST Summary');
    expect(lines.some((l) => /^18% +100\.00 +9\.00 +9\.00$/.test(l))).toBe(true);
    widthOk(doc);
  });

  it('shows the GST split even where the device layout hides tax, so the lines add up', () => {
    const lines = texts(buildReceiptDocument(business, gstData, { ...DEFAULT_RECEIPT_LAYOUT, showTax: false }, '80mm'));
    expect(lines.some((l) => l.startsWith('CGST'))).toBe(true);
  });

  it('prints IGST alone for another state, and each line’s rate in the detailed style', () => {
    const inter: ReceiptData = { ...gstData, gstSupplyType: 'inter', cgst: null, sgst: null, igst: 23 };
    const lines = texts(buildReceiptDocument(business, inter, { ...DEFAULT_RECEIPT_LAYOUT, itemStyle: 'detailed' }, '80mm'));
    expect(lines.some((l) => /^IGST +Rs\.23\.00$/.test(l))).toBe(true);
    expect(lines.some((l) => l.startsWith('CGST'))).toBe(false);
    expect(lines.some((l) => /^ {2}1 x 100\.00 @18% +Rs\.118\.00$/.test(l))).toBe(true);
  });
});
