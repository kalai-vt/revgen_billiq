import type { HourlyPoint, PaymentMethodBreakdown, TopProduct, TrendPoint } from '@/features/analytics/api';
import type { Invoice } from '@/features/pos/api';
import { parseServerDate } from '~/lib/format';

/** The Overview's date presets — one control at the top scopes every card below it. */
export type Range = 'today' | 'yesterday' | '7d' | '30d' | 'month';

export const RANGES: { value: Range; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
];

export function rangeLabel(range: Range): string {
  return RANGES.find((r) => r.value === range)?.label ?? 'Today';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A device-local calendar date as YYYY-MM-DD (the server reads ranges in the shop's zone). */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function shiftIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

export function rangeDates(range: Range, now = new Date()): { from: string; to: string; singleDay: boolean } {
  const today = isoDate(now);
  switch (range) {
    case 'yesterday': {
      const day = shiftIso(today, -1);
      return { from: day, to: day, singleDay: true };
    }
    case '7d':
      return { from: shiftIso(today, -6), to: today, singleDay: false };
    case '30d':
      return { from: shiftIso(today, -29), to: today, singleDay: false };
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today, singleDay: today.endsWith('-01') };
    default:
      return { from: today, to: today, singleDay: true };
  }
}

/** "9 AM", "12 PM", "11 PM". */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Hours worth plotting for one day: from just before the first sale to the last sale (or to now,
 * for today), at least six hours wide. Returns [] when the day had no sales at all. */
export function hourWindow(hourly: HourlyPoint[], currentHour: number | null): HourlyPoint[] {
  const byHour = new Map(hourly.map((p) => [p.hour, p]));
  const active = hourly.filter((p) => p.order_count > 0 || p.revenue !== 0).map((p) => p.hour);
  if (active.length === 0) return [];
  let start = Math.max(0, Math.min(...active) - 1);
  let end = currentHour != null ? Math.max(currentHour, Math.max(...active)) : Math.min(23, Math.max(...active) + 1);
  while (end - start < 5) {
    if (start > 0) start -= 1;
    else if (end < 23) end += 1;
    else break;
  }
  const out: HourlyPoint[] = [];
  for (let h = start; h <= end; h += 1) out.push(byHour.get(h) ?? { hour: h, revenue: 0, order_count: 0 });
  return out;
}

/** One plotted value: `label` names it in the readout, `short` is the axis tick. */
export interface ChartPoint {
  key: string;
  label: string;
  short: string;
  value: number;
}

export function hourlyRevenuePoints(hours: HourlyPoint[]): ChartPoint[] {
  return hours.map((p) => ({ key: `h${p.hour}`, label: `${hourLabel(p.hour)} – ${hourLabel(p.hour + 1)}`, short: hourLabel(p.hour).replace(' ', ''), value: p.revenue }));
}

export function hourlyOrderPoints(hours: HourlyPoint[]): ChartPoint[] {
  return hours.map((p) => ({ key: `h${p.hour}`, label: `${hourLabel(p.hour)} – ${hourLabel(p.hour + 1)}`, short: hourLabel(p.hour).replace(' ', ''), value: p.order_count }));
}

export function trendPoints(trend: TrendPoint[], measure: 'revenue' | 'orders'): ChartPoint[] {
  return trend.map((p) => ({
    key: p.bucket_start,
    label: p.bucket_label,
    short: shortBucket(p.bucket_label),
    value: measure === 'revenue' ? p.revenue : p.order_count,
  }));
}

/** "08 Dec 2026" → "8 Dec"; anything else is shown as the server labelled it. */
function shortBucket(label: string): string {
  const m = /^0?(\d{1,2}) ([A-Za-z]{3})/.exec(label);
  return m ? `${m[1]} ${m[2]}` : label;
}

/** ₹ in Indian short form for axes and tight spots: ₹950, ₹12.4K, ₹3.2L, ₹1.1Cr. */
export function compactMoney(value: number): string {
  const sign = value < 0 ? '-' : '';
  const a = Math.abs(value);
  const fmt = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, ''));
  if (a >= 1e7) return `${sign}₹${fmt(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}₹${fmt(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}₹${fmt(a / 1e3)}K`;
  return `${sign}₹${Math.round(a)}`;
}

export function compactCount(value: number): string {
  if (Math.abs(value) >= 1e5) return `${(value / 1e5).toFixed(1).replace(/\.0$/, '')}L`;
  if (Math.abs(value) >= 1e3) return `${(value / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(value));
}

/** A clean axis top at or above `max`, so the mid gridline lands on a round number too. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 3, 4, 5, 6, 8, 10]) {
    if (step * magnitude >= max) return step * magnitude;
  }
  return 10 * magnitude;
}

/** Fixed colour per payment method — the colour follows the method, never its rank, so UPI is
 * the same purple whether it's the biggest slice or the smallest. Ring order keeps orange and
 * yellow apart (they're the one pair too close to sit side by side). Validated with the dataviz
 * palette checker against the white card surface. */
export const PAYMENT_STYLE = {
  upi: { label: 'UPI', color: '#6C47FF' },
  card: { label: 'Card', color: '#F47230' },
  cash: { label: 'Cash', color: '#00B894' },
  other: { label: 'Other', color: '#F2A600' },
} as const;

export type PaymentKey = keyof typeof PAYMENT_STYLE;

export interface PaymentPart {
  key: PaymentKey;
  label: string;
  color: string;
  amount: number;
  count: number;
}

export function paymentParts(methods: PaymentMethodBreakdown[]): PaymentPart[] {
  const totals = new Map<PaymentKey, { amount: number; count: number }>();
  for (const m of methods) {
    const raw = (m.method || '').toLowerCase();
    const key: PaymentKey = raw === 'upi' || raw === 'card' || raw === 'cash' ? raw : 'other';
    const t = totals.get(key) ?? { amount: 0, count: 0 };
    totals.set(key, { amount: t.amount + Number(m.amount || 0), count: t.count + Number(m.count || 0) });
  }
  return (Object.keys(PAYMENT_STYLE) as PaymentKey[])
    .filter((key) => (totals.get(key)?.amount ?? 0) > 0)
    .map((key) => ({ key, ...PAYMENT_STYLE[key], ...totals.get(key)! }));
}

/** White or near-black — whichever reads better on a coloured fill. */
export function inkOn(hex: string): string {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
  const onWhite = 1.05 / (lum + 0.05);
  const onBlack = (lum + 0.05) / (0.0144 + 0.05); // #191919
  return onWhite >= onBlack ? '#FFFFFF' : '#191919';
}

const SALE_STATUSES = new Set(['paid', 'partial', 'refunded']);

/** Best sellers ranked by quantity, built from the bills themselves (the dashboard summary only
 * carries the top five). Counts the same bills the dashboard does — paid, part-paid or refunded
 * — on the shop's calendar days, net of anything returned. */
export function rankProducts(invoices: Invoice[], from: string, to: string, limit = 10): TopProduct[] {
  const products = new Map<string, TopProduct>();
  for (const invoice of invoices) {
    if (!SALE_STATUSES.has(invoice.status)) continue;
    const day = isoDate(parseServerDate(invoice.created_at));
    if (day < from || day > to) continue;
    for (const item of invoice.items ?? []) {
      const sold = Number(item.quantity) || 0;
      const net = sold - (Number(item.returned_quantity) || 0);
      if (net <= 0) continue;
      const revenue = sold > 0 ? (Number(item.line_total) * net) / sold : 0;
      const current = products.get(item.product_id);
      if (current) {
        current.qty_sold += net;
        current.revenue += revenue;
      } else {
        products.set(item.product_id, {
          product_id: item.product_id,
          name: item.product_name,
          identifier_value: item.identifier_value,
          qty_sold: net,
          revenue,
        });
      }
    }
  }
  return [...products.values()]
    .map((p) => ({ ...p, qty_sold: Math.round(p.qty_sold * 100) / 100, revenue: Math.round(p.revenue * 100) / 100 }))
    .sort((a, b) => b.qty_sold - a.qty_sold || b.revenue - a.revenue || a.name.localeCompare(b.name))
    .slice(0, limit);
}
