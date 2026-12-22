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

export type Unit =
  | 'pcs' | 'doz' | 'pair' | 'set' | 'box' | 'pack' | 'bag' | 'bottle' | 'can' | 'jar' | 'ctn' | 'bundle'
  | 'roll' | 'drum' | 'tube' | 'strip' | 'tab' | 'sachet'
  | 'g' | 'kg' | 'qtl' | 'tonne'
  | 'ml' | 'l'
  | 'cm' | 'in' | 'ft' | 'm' | 'yd'
  | 'sqft' | 'sqm'
  | 'hr';

export type UnitGroup = 'Count' | 'Weight' | 'Volume' | 'Length' | 'Area' | 'Time';

export interface UnitOption {
  value: Unit;
  /** The dropdown's name for it. Bills print the code after a quantity; it's in brackets when it
   * differs from the name. */
  label: string;
  /** A short name for chips on the phone. */
  short: string;
  group: UnitGroup;
  decimals: boolean;
}

/** Every unit a product can be sold in: the common GST units (UQC) Indian billing apps offer. */
export const UNITS: readonly UnitOption[] = [
  { value: 'pcs', label: 'Pieces / Nos (pcs)', short: 'Pieces', group: 'Count', decimals: false },
  { value: 'doz', label: 'Dozen (doz)', short: 'Dozen', group: 'Count', decimals: false },
  { value: 'pair', label: 'Pair', short: 'Pair', group: 'Count', decimals: false },
  { value: 'set', label: 'Set', short: 'Set', group: 'Count', decimals: false },
  { value: 'box', label: 'Box', short: 'Box', group: 'Count', decimals: false },
  { value: 'pack', label: 'Packet (pack)', short: 'Packet', group: 'Count', decimals: false },
  { value: 'bag', label: 'Bag', short: 'Bag', group: 'Count', decimals: false },
  { value: 'bottle', label: 'Bottle', short: 'Bottle', group: 'Count', decimals: false },
  { value: 'can', label: 'Can / Tin (can)', short: 'Can / Tin', group: 'Count', decimals: false },
  { value: 'jar', label: 'Jar', short: 'Jar', group: 'Count', decimals: false },
  { value: 'ctn', label: 'Carton (ctn)', short: 'Carton', group: 'Count', decimals: false },
  { value: 'bundle', label: 'Bundle', short: 'Bundle', group: 'Count', decimals: false },
  { value: 'roll', label: 'Roll', short: 'Roll', group: 'Count', decimals: false },
  { value: 'drum', label: 'Drum', short: 'Drum', group: 'Count', decimals: false },
  { value: 'tube', label: 'Tube', short: 'Tube', group: 'Count', decimals: false },
  { value: 'strip', label: 'Strip', short: 'Strip', group: 'Count', decimals: false },
  { value: 'tab', label: 'Tablet (tab)', short: 'Tablet', group: 'Count', decimals: false },
  { value: 'sachet', label: 'Sachet', short: 'Sachet', group: 'Count', decimals: false },
  { value: 'g', label: 'Gram (g)', short: 'g', group: 'Weight', decimals: true },
  { value: 'kg', label: 'Kilogram (kg)', short: 'kg', group: 'Weight', decimals: true },
  { value: 'qtl', label: 'Quintal, 100 kg (qtl)', short: 'Quintal', group: 'Weight', decimals: true },
  { value: 'tonne', label: 'Tonne, 1000 kg', short: 'Tonne', group: 'Weight', decimals: true },
  { value: 'ml', label: 'Millilitre (ml)', short: 'ml', group: 'Volume', decimals: true },
  { value: 'l', label: 'Litre (l)', short: 'Litre', group: 'Volume', decimals: true },
  { value: 'cm', label: 'Centimetre (cm)', short: 'cm', group: 'Length', decimals: true },
  { value: 'in', label: 'Inch (in)', short: 'Inch', group: 'Length', decimals: true },
  { value: 'ft', label: 'Feet (ft)', short: 'Feet', group: 'Length', decimals: true },
  { value: 'm', label: 'Metre (m)', short: 'Metre', group: 'Length', decimals: true },
  { value: 'yd', label: 'Yard (yd)', short: 'Yard', group: 'Length', decimals: true },
  { value: 'sqft', label: 'Square feet (sqft)', short: 'Sq ft', group: 'Area', decimals: true },
  { value: 'sqm', label: 'Square metre (sqm)', short: 'Sq m', group: 'Area', decimals: true },
  { value: 'hr', label: 'Hour (hr)', short: 'Hour', group: 'Time', decimals: true },
];

/** The units in dropdown order, under their group headings. */
export const UNIT_GROUPS: readonly { group: UnitGroup; units: readonly UnitOption[] }[] = (
  ['Count', 'Weight', 'Volume', 'Length', 'Area', 'Time'] as const
).map((group) => ({ group, units: UNITS.filter((u) => u.group === group) }));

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
