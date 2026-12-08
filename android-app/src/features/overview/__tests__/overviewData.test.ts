import type { HourlyPoint } from '@/features/analytics/api';
import type { Invoice, InvoiceItem } from '@/features/pos/api';
import {
  compactMoney,
  hourLabel,
  hourWindow,
  inkOn,
  isoDate,
  niceMax,
  paymentParts,
  rangeDates,
  rankProducts,
  shiftIso,
  trendPoints,
} from '../overviewData';

function hours(values: Record<number, [number, number]>): HourlyPoint[] {
  return Array.from({ length: 24 }, (_, hour) => ({ hour, revenue: values[hour]?.[0] ?? 0, order_count: values[hour]?.[1] ?? 0 }));
}

describe('date presets', () => {
  const now = new Date(2026, 11, 8, 15, 30); // 8 Dec 2026, 3:30 PM local

  it('covers today, yesterday, rolling windows and this month', () => {
    expect(rangeDates('today', now)).toEqual({ from: '2026-12-08', to: '2026-12-08', singleDay: true });
    expect(rangeDates('yesterday', now)).toEqual({ from: '2026-12-07', to: '2026-12-07', singleDay: true });
    expect(rangeDates('7d', now)).toEqual({ from: '2026-12-02', to: '2026-12-08', singleDay: false });
    expect(rangeDates('30d', now)).toEqual({ from: '2026-11-09', to: '2026-12-08', singleDay: false });
    expect(rangeDates('month', now)).toEqual({ from: '2026-12-01', to: '2026-12-08', singleDay: false });
    expect(rangeDates('month', new Date(2026, 11, 1, 9))).toEqual({ from: '2026-12-01', to: '2026-12-01', singleDay: true });
  });

  it('shifts across month and year ends', () => {
    expect(shiftIso('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftIso('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('hour window', () => {
  it('runs from the hour before the first sale up to now for today', () => {
    const window = hourWindow(hours({ 9: [500, 2], 12: [1500, 6] }), 15);
    expect(window.map((p) => p.hour)).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
    expect(window.find((p) => p.hour === 12)?.revenue).toBe(1500);
  });

  it('for a past day ends an hour after the last sale, widening backwards to six hours', () => {
    expect(hourWindow(hours({ 20: [300, 1] }), null).map((p) => p.hour)).toEqual([16, 17, 18, 19, 20, 21]);
    expect(hourWindow(hours({ 0: [300, 1] }), null).map((p) => p.hour)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('is empty when the day had no sales', () => {
    expect(hourWindow(hours({}), 10)).toEqual([]);
  });

  it('labels hours on a 12-hour clock', () => {
    expect([0, 9, 12, 13, 23, 24].map(hourLabel)).toEqual(['12 AM', '9 AM', '12 PM', '1 PM', '11 PM', '12 AM']);
  });
});

describe('number formatting', () => {
  it('compacts rupees in Indian units', () => {
    expect([0, 950, 1250, 12_400, 150_000, 3_250_000, 11_000_000].map(compactMoney)).toEqual([
      '₹0',
      '₹950',
      '₹1.3K',
      '₹12.4K',
      '₹1.5L',
      '₹32.5L',
      '₹1.1Cr',
    ]);
  });

  it('rounds axis tops up to a clean value', () => {
    expect([0, 7, 13, 2_340, 9_100, 41_000].map(niceMax)).toEqual([1, 8, 20, 3_000, 10_000, 50_000]);
  });

  it('shortens server day labels for the axis', () => {
    const [p] = trendPoints([{ bucket_start: '2026-12-08', bucket_label: '08 Dec 2026', revenue: 10, order_count: 1 }], 'revenue');
    expect(p.short).toBe('8 Dec');
  });
});

describe('payment parts', () => {
  it('keeps each method on its own colour in a fixed ring order and folds unknown methods into Other', () => {
    const parts = paymentParts([
      { method: 'cash', amount: 300, count: 3 },
      { method: 'UPI', amount: 900, count: 6 },
      { method: 'credit', amount: 50, count: 1 },
      { method: 'card', amount: 0, count: 0 },
    ]);
    expect(parts.map((p) => [p.key, p.amount, p.count])).toEqual([
      ['upi', 900, 6],
      ['cash', 300, 3],
      ['other', 50, 1],
    ]);
    expect(parts[0].color).toBe('#6C47FF');
  });

  it('picks readable text on coloured fills', () => {
    expect(inkOn('#6C47FF')).toBe('#FFFFFF');
    expect(inkOn('#F2A600')).toBe('#191919');
  });
});

describe('top products from bills', () => {
  const item = (product_id: string, product_name: string, quantity: number, line_total: number, returned_quantity = 0): InvoiceItem => ({
    id: `${product_id}-${quantity}`,
    product_id,
    product_name,
    identifier_type: null,
    identifier_value: product_id,
    quantity,
    unit_price: line_total / quantity,
    tax_rate_percent: 0,
    tax_amount: 0,
    line_subtotal: line_total,
    line_total,
    returned_quantity,
  });
  const at = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h).toISOString();
  const bill = (created_at: string, items: InvoiceItem[], status: Invoice['status'] = 'paid') => ({ id: created_at, status, created_at, items }) as unknown as Invoice;

  it('ranks by quantity across bills, net of returns, on the shop’s own calendar days', () => {
    const invoices = [
      bill(at(2026, 12, 8, 13), [item('dosa', 'Masala Dosa', 2, 180), item('tea', 'Tea', 1, 20)]),
      bill(at(2026, 12, 8, 20), [item('tea', 'Tea', 4, 80), item('dosa', 'Masala Dosa', 1, 90, 1)]),
      bill(at(2026, 12, 7, 23), [item('tea', 'Tea', 9, 180)]), // the day before
      bill(at(2026, 12, 8, 9), [item('cake', 'Cake', 9, 900)], 'cancelled'),
    ];
    const ranked = rankProducts(invoices, '2026-12-08', '2026-12-08');
    expect(ranked.map((p) => [p.name, p.qty_sold, p.revenue])).toEqual([
      ['Tea', 5, 100],
      ['Masala Dosa', 2, 180],
    ]);
  });

  it('returns at most ten', () => {
    const items = Array.from({ length: 14 }, (_, i) => item(`p${i}`, `Item ${i}`, i + 1, (i + 1) * 10));
    const ranked = rankProducts([bill(at(2026, 12, 8, 12), items)], '2026-12-08', '2026-12-08');
    expect(ranked).toHaveLength(10);
    expect(ranked[0].name).toBe('Item 13');
  });

  it('uses local calendar dates', () => {
    expect(isoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
