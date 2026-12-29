import type { ModifierSelections, ModifierSnapshot } from '@/features/restaurant/api';
import type { CartLine } from '@/features/pos/store/cartStore';

export function effectivePrice(line: CartLine): number {
  const extra = line.modifierSnapshot?.addons?.reduce((sum, addon) => sum + addon.rate * addon.quantity, 0) ?? 0;
  return (line.overridePrice ?? line.product.selling_price) + extra;
}

export function modifierPayload(snapshot: ModifierSnapshot | null | undefined): { modifier_options?: ModifierSelections } {
  const addons = snapshot?.addons ?? [];
  const instructions = snapshot?.instructions ?? [];
  if (!addons.length && !instructions.length) return {};
  return { modifier_options: {
    addons: addons.map(({ id, quantity }) => ({ id, quantity })),
    instructions: instructions.map(({ id, choices }) => ({ id, choices })),
  } };
}
