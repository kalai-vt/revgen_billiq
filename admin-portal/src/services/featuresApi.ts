import { request } from '@/lib/api-client';

export type FlagStatus = 'enabled' | 'disabled' | 'suspended';
export type AccessLevel = 'full_access' | 'read_only';
export type FeatureCategory = 'core' | 'business' | 'ai' | 'premium';

export interface ConfigFieldSchema {
  key: string;
  label: string;
  type: 'number' | 'boolean' | 'text';
  default: unknown;
}

/** Must stay in lockstep with the backend's own Domain literal (app/core/feature_catalog.py and
 * app/schemas/admin_features.py) — a domain the backend can return but this type omits makes the
 * whole Feature Management response unusable here rather than just hiding one module. */
export type FeatureDomain =
  | 'customers'
  | 'templates'
  | 'analytics'
  | 'general'
  | 'procurement'
  | 'commerce'
  | 'restaurant'
  /** The Android POS app's own switches. Each one requires its web module, so a part shows on
   * Android only while both are on. */
  | 'android';

/** Restaurant / Café is 'food'; Retail is 'retail'. */
export type BusinessKind = 'food' | 'retail';

export interface BusinessTypeOption {
  value: string;
  label: string;
  kind: BusinessKind;
}

export interface TenantFeatureItem {
  module_key: string;
  label: string;
  description: string;
  category: FeatureCategory;
  domain: FeatureDomain;
  is_implemented: boolean;
  always_on: boolean;
  requires: string[];
  min_version: string;
  version_gated: boolean;
  config_schema: ConfigFieldSchema[];
  status: FlagStatus;
  /** What the customer actually gets. `status` is this module's own switch; a module can be
   * switched on and still unusable because something it requires is off. */
  effective_status: FlagStatus;
  blocked_by: string[];
  blocked_by_labels: string[];
  hidden_from_nav: boolean;
  access_level: AccessLevel;
  config: Record<string, unknown> | null;
  is_custom: boolean;
  updated_at: string | null;
  updated_by_admin_name: string | null;
  reason: string | null;
  /** Restaurant-only: tables, kitchen tickets, parcel charges and the like. */
  food_only?: boolean;
  /** Restaurant-only and this customer isn't a food business — it can't be switched on until
   * their business type changes. */
  restricted_by_business_type?: boolean;
}

export interface FeatureUpdatePayload {
  status?: FlagStatus;
  hidden_from_nav?: boolean;
  access_level?: AccessLevel;
  config?: Record<string, unknown>;
  reason?: string;
  force?: boolean;
}

export interface FeatureImpact {
  module_key: string;
  target_status: FlagStatus;
  affected_dependents: string[];
  data_impact: string;
  blocked: boolean;
  block_reason: string | null;
  requires_confirmation: boolean;
}

export interface BulkUpdateResult {
  updated: string[];
  skipped: { tenant_id: string; error: string }[];
}

export interface FeatureTemplateModule {
  module_key: string;
  status: FlagStatus;
  config: Record<string, unknown> | null;
}

export interface FeatureTemplateItem {
  id: string;
  name: string;
  description: string | null;
  modules: FeatureTemplateModule[];
  is_system: boolean;
  created_by_admin_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface FeatureHistoryItem {
  id: string;
  tenant_id: string;
  module_key: string;
  action: string;
  previous_state: Record<string, unknown> | null;
  new_state: Record<string, unknown> | null;
  changed_by_admin_name: string;
  reason: string | null;
  created_at: string;
}

export interface FeatureScheduleItem {
  id: string;
  tenant_id: string;
  module_key: string;
  action: string;
  scheduled_for: string;
  status: string;
  created_by_admin_name: string;
  created_at: string;
  applied_at: string | null;
}

export interface FeatureSummary {
  total_customers: number;
  active_customers: number;
  customers_with_custom_features: number;
  default_configuration_customers: number;
  modules_enabled_today: number;
  modules_disabled_today: number;
}

export interface CustomerFeaturePanelItem {
  tenant_id: string;
  company_name: string;
  /** Business type key ('restaurant' or 'retail'); `industry_label` is its display name. */
  industry: string | null;
  industry_label?: string | null;
  business_kind?: BusinessKind;
  billing_layout?: BillingLayout;
  plan: string;
  status: string;
  subscription_status: string;
  is_trial: boolean;
  country: string;
  app_version: string;
  modules_enabled_count: number;
  has_custom_features: boolean;
  last_login: string | null;
  created_at: string;
  trial_ends_at: string | null;
}

export interface FeatureAnalytics {
  most_enabled: { module_key: string; label: string; count: number; percentage: number }[];
  least_enabled: { module_key: string; label: string; count: number; percentage: number }[];
  adoption_rate: { category: string; label: string; percentage: number }[];
  premium_usage: { module_key: string; label: string; count: number; percentage: number }[];
  ai_usage: { module_key: string; label: string; count: number; percentage: number }[];
  customers_by_plan: { plan: string; count: number }[];
  customers_by_module_count: { bucket: string; count: number }[];
}

export interface TenantFeatureSummary {
  total_modules: number;
  enabled_count: number;
  disabled_count: number;
  suspended_count: number;
  custom_count: number;
  default_count: number;
  last_updated: string | null;
}

export interface CustomerFeatureFilters {
  search?: string;
  industry?: string;
  plan?: string;
  status?: string;
  subscription_status?: string;
  is_trial?: boolean;
  country?: string;
}

function toQuery(params: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const suffix = query.toString();
  return suffix ? `?${suffix}` : '';
}

export function getCatalog(): Promise<{ categories: Record<FeatureCategory, string>; modules: unknown[] }> {
  return request('/api/admin/features/catalog');
}

export function getSummary(): Promise<FeatureSummary> {
  return request('/api/admin/features/summary');
}

export function listFeatureCustomers(filters: CustomerFeatureFilters = {}): Promise<CustomerFeaturePanelItem[]> {
  return request(`/api/admin/features/customers${toQuery({ ...filters })}`);
}

export function getAnalytics(): Promise<FeatureAnalytics> {
  return request('/api/admin/features/analytics');
}

export function listBusinessTypes(): Promise<BusinessTypeOption[]> {
  return request('/api/admin/business-types');
}

/** simple: one bill-level tax %, as BillIQ always billed. multi_gst: each product taxed at its own
 * GST rate, grouped by rate, with CGST + SGST or IGST. Per customer, set only here (never by the
 * shop), and their tills show the new screen the next time billing opens. */
export type BillingLayout = 'simple' | 'multi_gst';

export function updateBillingLayout(
  tenantId: string,
  billingLayout: BillingLayout,
  reason?: string,
): Promise<{ billing_layout: BillingLayout }> {
  return request(`/api/admin/customers/${tenantId}/billing-layout`, {
    method: 'PUT',
    body: JSON.stringify({ billing_layout: billingLayout, reason }),
  });
}

export function updateBusinessType(tenantId: string, businessType: string, reason?: string): Promise<{ business_type: string }> {
  return request(`/api/admin/customers/${tenantId}/business-type`, {
    method: 'PUT',
    body: JSON.stringify({ business_type: businessType, reason }),
  });
}

export interface AiAssistUsage {
  month: string;
  used: number;
  limit: number;
  capabilities: Record<string, number>;
  provider_usage?: {
    models: Record<string, { calls: number; input_tokens: number; output_tokens: number }>;
    priced_calls: number;
    estimated_cost_usd: number | null;
  };
  review_activity: { id: string; capability: string; status: string; requested_at: string }[];
}

export function getAiAssistUsage(tenantId: string): Promise<AiAssistUsage> {
  return request(`/api/admin/customers/${encodeURIComponent(tenantId)}/ai-assist/usage`);
}

export function getFeatureFlags(tenantId: string): Promise<TenantFeatureItem[]> {
  return request(`/api/admin/customers/${tenantId}/features`);
}

export function getFeatureImpact(tenantId: string, moduleKey: string, targetStatus: FlagStatus): Promise<FeatureImpact> {
  return request(`/api/admin/customers/${tenantId}/features/${moduleKey}/impact?target_status=${targetStatus}`);
}

export function updateFeatureFlag(tenantId: string, moduleKey: string, payload: FeatureUpdatePayload): Promise<TenantFeatureItem> {
  return request(`/api/admin/customers/${tenantId}/features/${moduleKey}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function resetFeatures(tenantId: string, moduleKeys?: string[]): Promise<void> {
  return request(`/api/admin/customers/${tenantId}/features/reset`, {
    method: 'POST',
    body: moduleKeys ? JSON.stringify({ module_keys: moduleKeys }) : undefined,
  });
}

export function getTenantFeatureSummary(tenantId: string): Promise<TenantFeatureSummary> {
  return request(`/api/admin/customers/${tenantId}/features/summary`);
}

export function scopedBulkUpdate(
  tenantId: string,
  moduleKeys: string[],
  status: FlagStatus,
  reason?: string,
  force = false,
): Promise<BulkUpdateResult> {
  return request(`/api/admin/customers/${tenantId}/features/bulk-update`, {
    method: 'POST',
    body: JSON.stringify({ module_keys: moduleKeys, status, reason, force }),
  });
}

export function bulkUpdateFeature(
  tenantIds: string[],
  moduleKey: string,
  status: FlagStatus,
  reason?: string,
): Promise<BulkUpdateResult> {
  return request('/api/admin/features/bulk-update', {
    method: 'POST',
    body: JSON.stringify({ tenant_ids: tenantIds, module_key: moduleKey, status, reason }),
  });
}

export function listTemplates(): Promise<FeatureTemplateItem[]> {
  return request('/api/admin/features/templates');
}

export function createTemplate(
  name: string,
  description: string | undefined,
  modules: FeatureTemplateModule[],
): Promise<FeatureTemplateItem> {
  return request('/api/admin/features/templates', {
    method: 'POST',
    body: JSON.stringify({ name, description, modules }),
  });
}

export function deleteTemplate(templateId: string): Promise<void> {
  return request(`/api/admin/features/templates/${templateId}`, { method: 'DELETE' });
}

export function assignTemplate(templateId: string, tenantIds: string[], reason?: string): Promise<BulkUpdateResult> {
  return request(`/api/admin/features/templates/${templateId}/assign`, {
    method: 'POST',
    body: JSON.stringify({ tenant_ids: tenantIds, reason }),
  });
}

export function getFeatureHistory(tenantId: string, moduleKey?: string): Promise<FeatureHistoryItem[]> {
  return request(`/api/admin/customers/${tenantId}/features/history${toQuery({ module_key: moduleKey })}`);
}

export function rollbackFeature(tenantId: string, historyId: string): Promise<TenantFeatureItem> {
  return request(`/api/admin/customers/${tenantId}/features/history/${historyId}/rollback`, { method: 'POST' });
}

export function listSchedules(tenantId: string): Promise<FeatureScheduleItem[]> {
  return request(`/api/admin/customers/${tenantId}/features/schedules`);
}

export function createSchedule(
  tenantId: string,
  moduleKey: string,
  action: FlagStatus,
  scheduledFor: string,
): Promise<FeatureScheduleItem> {
  return request(`/api/admin/customers/${tenantId}/features/schedules`, {
    method: 'POST',
    body: JSON.stringify({ module_key: moduleKey, action, scheduled_for: scheduledFor }),
  });
}

export function cancelSchedule(tenantId: string, scheduleId: string): Promise<void> {
  return request(`/api/admin/customers/${tenantId}/features/schedules/${scheduleId}`, { method: 'DELETE' });
}
