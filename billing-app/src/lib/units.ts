/**
 * Units a product is sold in (Products > Unit; the "Units & Loose Items" module).
 *
 * Price and stock are per the product's unit: Urea at ₹30 per kg is billed as 2.5 kg. Weighed and
 * measured units take decimal quantities at the till; counted ones take whole numbers. "pcs" is
 * the default and is never printed, so shops that don't use units — and restaurants — see bills
 * exactly as before.
 *
 * Keep in lockstep with backend/app/core/units.py.
 */

export type Unit = 'pcs' | 'kg' | 'g' | 'l' | 'ml' | 'm' | 'box' | 'pack' | 'bottle' | 'bag';

export interface UnitOption {
  value: Unit;
  label: string;
  decimals: boolean;
}

export const UNITS: readonly UnitOption[] = [
  { value: 'pcs', label: 'Pieces (pcs)', decimals: false },
  { value: 'kg', label: 'Kilogram (kg)', decimals: true },
  { value: 'g', label: 'Gram (g)', decimals: true },
  { value: 'l', label: 'Litre (l)', decimals: true },
  { value: 'ml', label: 'Millilitre (ml)', decimals: true },
  { value: 'm', label: 'Metre (m)', decimals: true },
  { value: 'box', label: 'Box', decimals: false },
  { value: 'pack', label: 'Packet', decimals: false },
  { value: 'bottle', label: 'Bottle', decimals: false },
  { value: 'bag', label: 'Bag', decimals: false },
];

export const DEFAULT_UNIT: Unit = 'pcs';

/** Whether quantities of this unit can be fractional (2.5 kg) rather than whole (2 pcs). */
export function unitAllowsDecimal(unit: string | null | undefined): boolean {
  return UNITS.find((u) => u.value === unit)?.decimals ?? false;
}

/** The unit as printed after a quantity, or '' for pieces (which are never printed). */
export function unitSuffix(unit: string | null | undefined): string {
  return !unit || unit === DEFAULT_UNIT ? '' : unit;
}

/** The Unit column of a printed invoice: "pc" for pieces (as before units existed), else the code.
 * Mirrors unit_label_for_documents in backend/app/core/units.py. */
export function unitLabelForDocuments(unit: string | null | undefined): string {
  return !unit || unit === DEFAULT_UNIT ? 'pc' : unit;
}

/** "2.5" → "2.5 kg"; pieces stay a bare number. Up to 3 decimals, trailing zeros dropped. */
export function formatQuantityWithUnit(quantity: number, unit: string | null | undefined): string {
  const number = Number.isInteger(quantity) ? String(quantity) : String(Number(quantity.toFixed(3)));
  const suffix = unitSuffix(unit);
  return suffix ? `${number} ${suffix}` : number;
}

/** A product's quick-add pack, e.g. "Bag (45 kg)", or null when it has none. */
export function packLabel(product: {
  pack_label?: string | null;
  pack_size?: number | null;
  unit?: string | null;
}): string | null {
  if (!product.pack_label || !product.pack_size) return null;
  return `${product.pack_label} (${formatQuantityWithUnit(product.pack_size, product.unit ?? DEFAULT_UNIT)})`;
}
