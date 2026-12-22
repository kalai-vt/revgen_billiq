import { request } from '@/lib/api-client';

import type { BillingLayout, BusinessKind } from '@/services/featuresApi';

export interface AdminCustomerListItem {
  tenant_id: string;
  company_name: string;
  /** Business type: 'restaurant' (Restaurant / Café) or 'retail'; null until it's set. */
  industry: string | null;
  industry_label?: string | null;
  business_kind?: BusinessKind;
  /** Which billing screen the shop's tills show (see featuresApi.BillingLayout). */
  billing_layout?: BillingLayout;
  owner_name: string | null;
  owner_email: string;
  plan: string;
  status: string;
  subscription_status: string;
  trial_ends_at: string | null;
  days_remaining: number | null;
  total_invoices: number;
  total_users: number;
  last_login: string | null;
  created_at: string;
}

export interface AdminCustomerProfile {
  tenant_id: string;
  company_name: string;
  legal_name: string;
  industry: string | null;
  industry_label?: string | null;
  business_kind?: BusinessKind;
  billing_layout?: BillingLayout;
  email: string;
  phone: string;
  country: string;
  status: string;
  plan: string;
  created_at: string;
  owner_name: string | null;
  owner_email: string;
  total_users: number;
  total_invoices: number;
  total_customers: number;
  monthly_revenue: number;
  outstanding_amount: number;
  last_login: string | null;
}

export function listCustomers(params: { search?: string; status?: string } = {}): Promise<AdminCustomerListItem[]> {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.status) query.set('status', params.status);
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request(`/api/admin/customers${suffix}`);
}

export function getCustomer(tenantId: string): Promise<AdminCustomerProfile> {
  return request(`/api/admin/customers/${tenantId}`);
}

export function suspendCustomer(tenantId: string): Promise<void> {
  return request(`/api/admin/customers/${tenantId}/suspend`, { method: 'POST' });
}

export function activateCustomer(tenantId: string): Promise<void> {
  return request(`/api/admin/customers/${tenantId}/activate`, { method: 'POST' });
}

export function resetCustomerPassword(tenantId: string): Promise<void> {
  return request(`/api/admin/customers/${tenantId}/reset-password`, { method: 'POST' });
}
