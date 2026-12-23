import { request } from '@/lib/api-client';
import type { RestaurantOrder, Kot, TableStatus } from '@/features/restaurant/api';

export type Platform = 'web' | 'android';
export type Period = 'today' | 'last7' | 'last30';
export const periods = [{ value: 'today', label: 'Today' }, { value: 'last7', label: 'Last 7 days' }, { value: 'last30', label: 'Last 30 days' }] as const;

export interface WaiterWorkspace {
  tables: { id: string; name: string; floor: string | null; status: TableStatus; order_id: string | null }[];
  orders: { id: string; order_number: string; table_id: string | null; total: number }[];
  checkout_enabled: boolean;
  kitchen_enabled: boolean;
  currency: string;
}

export interface WaiterReport {
  waiters: {
    id: string; name: string; active: boolean; bills_served: number;
    bills_processed: number; orders_opened: number; net_billed: number;
  }[];
  bills: {
    id: string; invoice_number: string; created_at: string; net_billed: number;
    total_amount: number; payment_status: string; status: string; billed_by?: string | null;
  }[];
  date_from: string;
  date_to: string;
  timezone: string;
  currency: string;
}

export interface WaiterManagement {
  platforms: Record<Platform, boolean>;
  checkout_enabled: boolean;
  can_view_reports: boolean;
}

export type MenuItem = { id: string; name: string; selling_price: number; unit: string; image_url?: string | null };
type Payment = 'cash' | 'upi' | 'card';
const base = '/api/waiter';
function send<T>(path: string, method: 'POST' | 'PUT' | 'PATCH', body: unknown = {}): Promise<T> {
  return request<T>(base + path, { method, body: JSON.stringify(body) });
}
export const workspace = () => request<WaiterWorkspace>(base + '/workspace');
export const menu = (q: string, page: number) => request<{ items: MenuItem[]; has_more: boolean }>(
  base + '/menu?' + new URLSearchParams({ q, page: String(page) }),
);
export const order = (id: string) => request<RestaurantOrder>(base + '/orders/' + id);
export const startOrder = (table_id: string | null) => send<RestaurantOrder>('/orders', 'POST', { table_id });
export const addItem = (id: string, product_id: string) =>
  send<RestaurantOrder>(`/orders/${id}/items`, 'POST', { product_id });
export const setQuantity = (id: string, item: string, quantity: number) =>
  send<RestaurantOrder>(`/orders/${id}/items/${item}?quantity=${quantity}`, 'PUT');
export const sendKitchen = (id: string) => send<Kot>(`/orders/${id}/kot`, 'POST');
export const bill = (id: string, payment_method: Payment, expected_total: number) =>
  send<{ id: string; number: string }>(`/orders/${id}/bill`, 'POST', { payment_method, expected_total });
export const overview = (period: Period) => request<WaiterReport>(base + '/me/overview?period=' + period);
export const performance = (platform: Platform, period: Period, waiter?: string) => request<WaiterReport>(
  base + '/performance?' + new URLSearchParams({ platform, period, ...(waiter ? { waiter_id: waiter } : {}) }),
);
export const getManagement = () => request<WaiterManagement>(base + '/management');
export const openWaiterOrders = () => request<{ id: string; order_number: string; order_type: string; waiter_name: string }[]>(base + '/management/open-orders');
export const allowCheckout = (enabled: boolean) => send('/management/checkout', 'PUT', { enabled });
export const setMemberAccess = (id: string, body: { active?: boolean; can_view_waiter_reports?: boolean }) =>
  send(`/management/team/${id}`, 'PATCH', body);
export const assign = (id: string, waiter_id: string | null) =>
  send(`/management/orders/${id}/assignment`, 'PUT', { waiter_id });

export function amount(value: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(value);
}
