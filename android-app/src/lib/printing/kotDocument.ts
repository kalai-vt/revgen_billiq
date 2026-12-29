import type { KotTicketData, ThermalPaperSize } from '@/lib/printing/escpos';
import type { TicketFields } from '@/features/settings/printerApi';
import { DocBuilder, columnsFor, type PrintDocument } from './document';
import type { KotLayout } from './printLayout';

/** "4" and "Table 4" are both common table names — never print TABLE TABLE 4 (same rule as the
 * shared escpos.ts kotTableLine). */
function tableLine(tableName: string | null | undefined): string {
  const trimmed = (tableName ?? '').trim().toUpperCase();
  if (!trimmed) return 'TABLE -';
  return /^TABLE\b/.test(trimmed) ? trimmed : `TABLE ${trimmed}`;
}

function quantity(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/** The kitchen ticket, compact enough for a 58 mm roll: one line per dish — "2 x Paneer Tikka" —
 * with long names wrapping under the name (not under the quantity), notes indented beneath.
 * The table line stays big by default because it is read across the pass; everything else is
 * normal size unless the device's layout asks for larger items.
 *
 * `fields` are the restaurant-wide ticket fields from the server (the shared buildKotTicket has
 * already applied table_number and order_notes); a field the restaurant turned off stays off
 * whatever this device's layout says. */
export function buildKotDocument(
  data: KotTicketData,
  layout: KotLayout,
  paper: ThermalPaperSize,
  opts: { restaurantName?: string | null; fields?: TicketFields | null } = {},
): PrintDocument {
  const smallFont = layout.itemSize === 'small';
  const doc: PrintDocument = { paper, smallFont, columns: columnsFor(paper, smallFont), lines: [] };
  const b = new DocBuilder(doc);
  const fields = opts.fields;
  const createdAt = new Date(data.createdAt);

  if (layout.showRestaurantName && fields?.restaurant_name !== false && opts.restaurantName) {
    b.text(opts.restaurantName, { align: 'center', bold: true });
  }
  if (layout.showKotNumber && fields?.kot_number !== false) {
    b.text(data.reprint ? `${data.kotNumber} (REPRINT)` : data.kotNumber, { align: 'center', bold: true });
  } else if (data.reprint) {
    b.text('*** REPRINT ***', { align: 'center', bold: true });
  }
  const where = data.orderType === 'takeaway' ? 'TAKEAWAY' : tableLine(data.tableName);
  b.text(where, { align: 'center', bold: true, size: layout.bigTable ? 'big' : 'normal' });

  const time = layout.showTime && fields?.date_time !== false ? createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const orderNo = layout.showOrderNumber ? data.orderNumber : '';
  if (orderNo || time) {
    b.rule();
    b.pair(orderNo, time);
  }
  b.rule();

  const itemSize = layout.itemSize === 'large' ? 'tall' : 'normal';
  for (const item of data.items) {
    const lead = `${quantity(item.quantity)} x `;
    // Continuation lines line up under the dish name, not under the quantity.
    b.text(`${lead}${item.name}`, { bold: true, size: itemSize, indent: ' '.repeat(lead.length) });
    if (layout.showItemNotes && item.notes) {
      const pad = ' '.repeat(lead.length);
      for (const note of item.notes.split(/\r?\n/)) {
        if (note.trim()) b.text(`>> ${note}`, { firstIndent: pad, indent: `${pad}   ` });
      }
    }
  }

  if (layout.showOrderNotes && data.notes) {
    b.rule();
    b.text(`NOTE: ${data.notes}`, { bold: true });
  }
  b.rule();

  doc.lines = b.lines;
  return doc;
}
