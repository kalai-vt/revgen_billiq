import type { FulfillmentMode, ModifierSnapshot } from '../api';

export function lineDetails(fulfillment?: FulfillmentMode | null, snapshot?: ModifierSnapshot | null, includeInstructions = false): string[] {
  const details = fulfillment === 'parcel' ? ['Parcel'] : [];
  for (const extra of snapshot?.addons ?? []) {
    details.push(`${extra.name} × ${extra.quantity}${extra.rate ? ` (+${(extra.rate * extra.quantity).toFixed(2)} per item)` : ''}`);
  }
  if (includeInstructions) {
    for (const group of snapshot?.instructions ?? []) details.push(`${group.name}: ${group.choices.join(', ')}`);
  }
  return details;
}
