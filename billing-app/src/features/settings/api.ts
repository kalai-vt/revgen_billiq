import { request, requestBlob } from '@/lib/api-client';
import type { PlanId } from '@/features/auth/api';
import type { IdentifierType } from '@/features/products/api';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type PrimarySearchField = 'name' | 'identifier_value' | 'barcode' | 'category';
export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
export type DefaultPaymentMethod = 'cash' | 'card' | 'upi';
export type AutoPrintPaperSize = '58mm' | '80mm' | 'A5' | 'A4' | 'letter' | 'legal';
/** Tenant-wide transport used to reach the printer. `null` means never configured — the app
 * reports that rather than guessing one (see lib/printing/deviceProfile.ts). */
export type AutoPrintDeviceMode = 'qz' | 'revgenai-agent' | 'web-usb' | 'web-bluetooth' | 'browser-dialog';
/** A KOT is always a thermal kitchen ticket — an A4 kitchen ticket is not a thing. */
export type KotPaperSize = '58mm' | '80mm';

export interface Settings {
  id: string;
  tenant_id: string;
  logo_url: string | null;
  gst_number: string | null;
  invoice_prefix: string;
  currency: string;
  theme: ThemeChoice;
  plan: PlanId;
  allow_manager_price_override: boolean;
  primary_search_field: PrimarySearchField;
  default_identifier_type: IdentifierType;
  enable_multiple_identifiers: boolean;
  require_unique_identifier: boolean;
  starting_invoice_number: number;
  receipt_footer: string | null;
  decimal_precision: number;
  date_format: DateFormat;
  default_tax_percent: number;
  allow_discounts: boolean;
  simplified_kitchen_workflow?: boolean;
  /** Shop-wide parcel (takeaway packing) charge: on/off and the amount per parcel. Untaxed. */
  parcel_charge_enabled?: boolean;
  parcel_charge_amount?: number;
  auto_print_after_checkout: boolean;
  auto_print_printer_name: string | null;
  auto_print_paper_size: AutoPrintPaperSize;
  auto_print_device_mode: AutoPrintDeviceMode | null;
  upi_vpa: string | null;
  upi_merchant_name: string | null;
  /** Kitchen printer for KOTs. Null falls back to the billing printer, so a single-printer
   * shop needs no extra setup. */
  kot_printer_name: string | null;
  kot_paper_size: KotPaperSize;
  enable_barcode: boolean;
  enable_customer_selection: boolean;
  allow_negative_stock: boolean;
  default_low_stock_threshold: number;
  /** Batch & Expiry: alert this many days before stock expires. */
  expiry_alert_days?: number;
  default_payment_method: DefaultPaymentMethod;
  tagline: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  website: string | null;
  pan_number: string | null;
  fssai_number: string | null;
  drug_license_number: string | null;
  msme_udyam_number: string | null;
  social_links: Record<string, string> | null;
  feedback_url: string | null;
  /** Which billing screen the shop gets. Set only by RevGenIQ admins, never by the shop. */
  billing_layout?: BillingLayout;
  /** Multiple GST billing: product prices already include GST (MRP-style). */
  prices_include_tax?: boolean;
}

/** simple = today's screen with one bill-level tax %; multi_gst = each product's own GST rate,
 * grouped by rate, with CGST/SGST or IGST. */
export type BillingLayout = 'simple' | 'multi_gst';

export interface SettingsUpdatePayload {
  logo_url?: string | null;
  gst_number?: string | null;
  invoice_prefix?: string;
  currency?: string;
  theme?: ThemeChoice;
  allow_manager_price_override?: boolean;
  primary_search_field?: PrimarySearchField;
  default_identifier_type?: IdentifierType;
  enable_multiple_identifiers?: boolean;
  require_unique_identifier?: boolean;
  starting_invoice_number?: number;
  receipt_footer?: string | null;
  decimal_precision?: number;
  date_format?: DateFormat;
  default_tax_percent?: number;
  allow_discounts?: boolean;
  simplified_kitchen_workflow?: boolean;
  parcel_charge_enabled?: boolean;
  parcel_charge_amount?: number;
  auto_print_after_checkout?: boolean;
  auto_print_printer_name?: string | null;
  auto_print_paper_size?: AutoPrintPaperSize;
  auto_print_device_mode?: AutoPrintDeviceMode | null;
  upi_vpa?: string | null;
  upi_merchant_name?: string | null;
  kot_printer_name?: string | null;
  kot_paper_size?: KotPaperSize;
  enable_barcode?: boolean;
  enable_customer_selection?: boolean;
  allow_negative_stock?: boolean;
  default_low_stock_threshold?: number;
  /** 1–365. */
  expiry_alert_days?: number;
  default_payment_method?: DefaultPaymentMethod;
  tagline?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  website?: string | null;
  pan_number?: string | null;
  fssai_number?: string | null;
  drug_license_number?: string | null;
  msme_udyam_number?: string | null;
  social_links?: Record<string, string> | null;
  feedback_url?: string | null;
  prices_include_tax?: boolean;
}

export interface ProductConfig {
  default_identifier_type: IdentifierType;
  enable_multiple_identifiers: boolean;
  primary_search_field: PrimarySearchField;
}

export interface BusinessPreferences {
  currency?: string;
  gst_number?: string | null;
  receipt_footer?: string | null;
  default_tax_percent: number;
  allow_discounts: boolean;
  simplified_kitchen_workflow?: boolean;
  /** Shop-wide parcel (takeaway packing) charge: on/off and the amount per parcel. Untaxed. */
  parcel_charge_enabled?: boolean;
  parcel_charge_amount?: number;
  auto_print_after_checkout: boolean;
  auto_print_printer_name: string | null;
  auto_print_paper_size: AutoPrintPaperSize;
  auto_print_device_mode: AutoPrintDeviceMode | null;
  upi_vpa: string | null;
  upi_merchant_name: string | null;
  kot_printer_name: string | null;
  kot_paper_size: KotPaperSize;
  enable_barcode: boolean;
  enable_customer_selection: boolean;
  default_payment_method: DefaultPaymentMethod;
  decimal_precision: number;
  date_format: DateFormat;
  /** Absent from an older server → treat as 'simple'. */
  billing_layout?: BillingLayout;
  prices_include_tax?: boolean;
  /** The shop's GST state code (from its GSTIN, else its address state); null when unknown. */
  shop_state_code?: string | null;
}

export function getSettings(): Promise<Settings> {
  return request('/api/settings');
}

export function updateSettings(payload: SettingsUpdatePayload): Promise<Settings> {
  return request('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
}

export function getProductConfig(): Promise<ProductConfig> {
  return request('/api/settings/product-config');
}

export function getBusinessPreferences(): Promise<BusinessPreferences> {
  return request('/api/settings/business-preferences');
}

export interface Branding {
  logo_url: string | null;
  tagline: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  website: string | null;
  pan_number: string | null;
  fssai_number: string | null;
  drug_license_number: string | null;
  msme_udyam_number: string | null;
  social_links: Record<string, string> | null;
  feedback_url: string | null;
}

export function getBranding(): Promise<Branding> {
  return request('/api/settings/branding');
}

export function uploadLogo(file: File): Promise<Settings> {
  const formData = new FormData();
  formData.append('file', file);
  return request('/api/settings/logo', { method: 'POST', body: formData });
}

/** Per-module toggles set by RevGenIQ Admin Portal staff (e.g. suspending access to a module
 * without suspending the whole tenant). Absent keys default to enabled. */
export type FeatureFlags = Record<string, boolean>;

export function getFeatureFlags(): Promise<FeatureFlags> {
  return request('/api/feature-flags');
}

export function exportData(): Promise<Blob> {
  return requestBlob('/api/settings/export-data');
}

export function deleteAccount(password: string): Promise<null> {
  return request('/api/settings/delete-account', { method: 'POST', body: JSON.stringify({ password }) });
}

/** Settings > Billing Settings > Checkout Elements. Keys are dynamic (driven by
 * getCheckoutElementCatalog, see app/core/checkout_elements.py) — never hard-code the set of
 * keys here so a future element (Coupon, Loyalty, ...) needs no frontend type change. */
export type CheckoutConfig = Record<string, boolean>;

export interface CheckoutElementCatalogItem {
  key: string;
  label: string;
  group: string;
  depends_on_module: string | null;
}

export interface CheckoutElementCatalog {
  groups: Record<string, string>;
  elements: CheckoutElementCatalogItem[];
}

export function getCheckoutElementCatalog(): Promise<CheckoutElementCatalog> {
  return request('/api/settings/checkout-elements/catalog');
}

export function getCheckoutConfig(): Promise<{ config: CheckoutConfig }> {
  return request('/api/settings/checkout-config');
}

export function updateCheckoutConfig(config: CheckoutConfig): Promise<{ config: CheckoutConfig }> {
  return request('/api/settings/checkout-config', { method: 'PUT', body: JSON.stringify({ config }) });
}
