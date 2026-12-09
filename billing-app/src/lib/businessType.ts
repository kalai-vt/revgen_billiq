/**
 * The two business types a customer signs up as, and the words the apps use for each.
 *
 *   Restaurant / Café → food: the product list is the "Menu"; tables, kitchen tickets and parcel
 *                       charges can be switched on by the admin.
 *   Retail            → the product list is "Products"; the restaurant parts never show.
 *
 * The list mirrors the server's `app.core.business_types.BUSINESS_TYPES` — same values, same
 * order, same kinds. `backend/tests/test_business_types.py` reads this file and fails if the two
 * drift, so keep each entry on one line in the `value: '…', label: '…', kind: '…'` shape.
 */

export type BusinessKind = 'food' | 'retail';

export interface BusinessTypeOption {
  value: string;
  label: string;
  kind: BusinessKind;
}

export const BUSINESS_TYPES: readonly BusinessTypeOption[] = [
  { value: 'restaurant', label: 'Restaurant / Café', kind: 'food' },
  { value: 'retail', label: 'Retail', kind: 'retail' },
];

/**
 * The kind of a tenant, preferring what the server worked out (`business_kind`). An older server
 * sends neither field; those accounts are treated as food so nothing they had disappears — the
 * same fallback the server uses for an unknown type.
 */
export function businessKind(tenant: { industry?: string | null; business_kind?: BusinessKind | null } | null | undefined): BusinessKind {
  if (tenant?.business_kind === 'food' || tenant?.business_kind === 'retail') return tenant.business_kind;
  const match = BUSINESS_TYPES.find((t) => t.value === tenant?.industry);
  return match ? match.kind : 'food';
}

export function businessTypeLabel(value: string | null | undefined): string | null {
  return BUSINESS_TYPES.find((t) => t.value === value)?.label ?? null;
}

/** Words for the product list, so a retail shop never sees "menu" or "dish". Labels only: the API
 * and database keep calling them products either way. */
export interface BusinessLabels {
  /** Tab and page title for the product list: "Menu" / "Products". */
  catalog: string;
  /** Mid-sentence form: "the menu" / "the product list". */
  theCatalog: string;
  /** Where an item sits: "on the menu" / "in the product list". */
  onCatalog: string;
  /** One sellable thing, lower case: "dish" / "item". */
  item: string;
  /** Plural of `item`. */
  items: string;
}

export const BUSINESS_LABELS: Record<BusinessKind, BusinessLabels> = {
  food: {
    catalog: 'Menu',
    theCatalog: 'the menu',
    onCatalog: 'on the menu',
    item: 'dish',
    items: 'dishes',
  },
  retail: {
    catalog: 'Products',
    theCatalog: 'the product list',
    onCatalog: 'in the product list',
    item: 'item',
    items: 'items',
  },
};

export function businessLabels(kind: BusinessKind): BusinessLabels {
  return BUSINESS_LABELS[kind];
}
