import { useFeatureFlags } from '@/features/settings/hooks/useFeatureFlags';
import { businessKind, businessLabels, type BusinessKind, type BusinessLabels } from '@/lib/businessType';
import { useAuthStore } from '~/lib/session';

/**
 * The parts of the Android app the RevGenAI admin can switch on and off per customer.
 *
 * Each part needs its web module(s) AND its own Android switch (admin portal › Feature Management ›
 * Android App), so the admin can hide a part on the phone without touching the web app. The server
 * already folds the web module into the Android switch; checking both here keeps an older server —
 * one that sends no `android_*` keys — working exactly as before, since a missing key counts as on.
 *
 * Restaurant parts also need the Restaurant / Café business type. The server enforces that
 * too; the check here covers the moment between a business-type change and the next flag refresh.
 */
export const ANDROID_PARTS = {
  billing: { web: ['pos_billing'], android: 'android_billing', foodOnly: false },
  invoices: { web: ['pos_billing'], android: 'android_invoices', foodOnly: false },
  creditSales: { web: ['payments_credit'], android: 'android_credit_sales', foodOnly: false },
  products: { web: ['products'], android: 'android_products', foodOnly: false },
  categories: { web: ['categories'], android: 'android_categories', foodOnly: false },
  overview: { web: ['reports_analytics'], android: 'android_overview', foodOnly: false },
  tables: { web: ['restaurant'], android: 'android_tables', foodOnly: true },
  kitchen: { web: ['restaurant', 'kot'], android: 'android_kitchen', foodOnly: true },
  tableTransfer: { web: ['table_transfer'], android: 'android_table_transfer', foodOnly: true },
  parcelCharges: { web: ['parcel_charges'], android: 'android_parcel_charges', foodOnly: true },
} as const satisfies Record<string, { web: readonly string[]; android: string; foodOnly: boolean }>;

export type AndroidPart = keyof typeof ANDROID_PARTS;

/** Pure form of {@link useAndroidPart}. No flags yet means off — the same fail-closed rule as the
 * web's useFeatureFlag. */
export function partEnabled(flags: Record<string, boolean> | undefined, part: AndroidPart, kind: BusinessKind): boolean {
  if (!flags) return false;
  const def = ANDROID_PARTS[part];
  if (def.foodOnly && kind !== 'food') return false;
  return [...def.web, def.android].every((key) => flags[key] !== false);
}

export function useBusinessKind(): BusinessKind {
  const tenant = useAuthStore((s) => s.tenant);
  return businessKind(tenant);
}

/** "Menu"/"dish" for a restaurant, "Products"/"item" for a shop. */
export function useBusinessLabels(): BusinessLabels {
  return businessLabels(useBusinessKind());
}

/** Icon for the product list: a service bell for food, a box for a shop. */
export function catalogIcon(kind: BusinessKind): 'room-service-outline' | 'package-variant-closed' {
  return kind === 'food' ? 'room-service-outline' : 'package-variant-closed';
}

export function useAndroidPart(part: AndroidPart): boolean {
  const { data } = useFeatureFlags();
  return partEnabled(data, part, useBusinessKind());
}

/** For screens that show a loading state rather than "not enabled" while the flags load. */
export function useAndroidPartState(part: AndroidPart): { enabled: boolean; isLoading: boolean } {
  const { data, isPending } = useFeatureFlags();
  return { enabled: partEnabled(data, part, useBusinessKind()), isLoading: isPending };
}
