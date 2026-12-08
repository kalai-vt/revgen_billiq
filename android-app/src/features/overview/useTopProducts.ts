import { useQuery } from '@tanstack/react-query';
import type { TopProduct } from '@/features/analytics/api';
import * as posApi from '@/features/pos/api';
import { rankProducts, shiftIso } from './overviewData';

const PAGE_SIZE = 100;
/** Up to 1,000 bills — a busy restaurant's month is more than that, and then the dashboard's own
 * top-5 summary (exact, computed on the server) is shown instead of a partial top 10. */
const MAX_PAGES = 10;

export interface TopProductsResult {
  products: TopProduct[];
  /** False when the range had more bills than we fetch; the caller falls back to the server's top 5. */
  complete: boolean;
}

/** Top 10 products for a date range, ranked from the bills themselves. The invoice list filters
 * by UTC calendar day while the shop runs on local time, so the fetch is widened a day each side
 * and rankProducts() keeps only bills from the shop's own days. */
export async function fetchTopProducts(from: string, to: string): Promise<TopProductsResult> {
  const invoices: posApi.Invoice[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await posApi.listInvoices({
      page,
      page_size: PAGE_SIZE,
      date_from: shiftIso(from, -1),
      date_to: shiftIso(to, 1),
      sort_by: 'created_at',
      sort_dir: 'desc',
    });
    invoices.push(...result.items);
    if (invoices.length >= result.total || result.items.length < PAGE_SIZE) {
      return { products: rankProducts(invoices, from, to, 10), complete: true };
    }
  }
  return { products: rankProducts(invoices, from, to, 10), complete: false };
}

export function useTopProducts(from: string, to: string) {
  return useQuery({
    queryKey: ['analytics', 'top-products', from, to],
    queryFn: () => fetchTopProducts(from, to),
    // Heavier than the dashboard summary: refreshed every few minutes, not every minute.
    staleTime: 2 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
}
