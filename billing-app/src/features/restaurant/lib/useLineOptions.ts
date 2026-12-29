import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useKotNoteDraft } from './useKotNotes';
import { listModifiers, updateItemOptions, type FulfillmentMode, type ModifierSnapshot, type OrderItem, type RestaurantOrder } from '../api';

export type LineOptionsTarget =
  | { orderId: string; item: OrderItem; onSaved: (order: RestaurantOrder) => void }
  | { productId: string; productName: string; snapshot?: ModifierSnapshot | null; onSaved: (snapshot: ModifierSnapshot) => void };

export function useLineOptions(target: LineOptionsTarget) {
  const item = 'orderId' in target ? target.item : null;
  const remaining = item ? item.quantity - item.sent_quantity : 0;
  const snapshot = 'orderId' in target ? target.item.modifier_snapshot : target.snapshot;
  const productId = 'orderId' in target ? target.item.product_id : target.productId;
  const [quantity, setQuantity] = useState(String(remaining));
  const [selectedMode, setMode] = useState<FulfillmentMode | null>(null);
  const mode = selectedMode ?? item?.fulfillment_mode ?? 'dine_in';
  const kitchenNote = useKotNoteDraft(item);
  const [addons, setAddons] = useState<Record<string, number> | null>(null);
  const [instructions, setInstructions] = useState<Record<string, string[]> | null>(null);
  const initialAddons = Object.fromEntries((snapshot?.addons ?? []).map((extra) => [extra.id, extra.quantity]));
  const initialInstructions = Object.fromEntries((snapshot?.instructions ?? []).map((group) => [group.id, group.choices]));
  const options = useQuery({ queryKey: ['restaurant', 'modifiers', productId], queryFn: () => listModifiers(productId) });
  const selectedAddons = addons ?? initialAddons;
  const selectedInstructions = instructions ?? initialInstructions;
  const save = useMutation({
    mutationFn: async () => {
      if (!('orderId' in target)) {
        const extras: NonNullable<ModifierSnapshot['addons']> = [];
        const groups: NonNullable<ModifierSnapshot['instructions']> = [];
        for (const option of options.data ?? []) {
          const count = selectedAddons[option.id] ?? 0;
          const choices = selectedInstructions[option.id] ?? [];
          if (option.kind === 'addon' && count > 0) extras.push({ id: option.id, name: option.name, quantity: count, rate: Number(option.rate) });
          if (option.kind === 'instruction' && choices.length) groups.push({ id: option.id, name: option.name, choices });
        }
        return () => target.onSaved({ addons: extras, instructions: groups });
      }
      const updated = await updateItemOptions(target.orderId, target.item.id, {
        quantity: Number(quantity), ...kitchenNote.payload,
        ...(selectedMode && { fulfillment_mode: selectedMode }),
        ...(addons && { addons: Object.entries(addons).filter(([, count]) => count > 0).map(([id, count]) => ({ id, quantity: count })) }),
        ...(instructions && { instructions: Object.entries(instructions).map(([id, choices]) => ({ id, choices })) }),
      });
      return () => target.onSaved(updated);
    },
    onSuccess: (commit) => commit(),
  });
  return {
    quantity, setQuantity, mode, setMode, kitchenNote, options, save,
    valid: options.isSuccess && (!item || (Number(quantity) > 0 && Number(quantity) <= remaining))
      && options.data.every((option) => {
        const count = selectedAddons[option.id] ?? 0;
        return Number.isInteger(count) && count >= 0 && count <= option.max_quantity;
      }),
    addons: selectedAddons, instructions: selectedInstructions,
    clearInstruction: (id: string) => setInstructions((prev) => ({ ...(prev ?? initialInstructions), [id]: [] })),
    setAddon: (id: string, count: number) => setAddons((prev) => ({ ...(prev ?? initialAddons), [id]: count })),
    setInstruction: (id: string, choice: string, multiple: boolean) => setInstructions((prev) => {
      const values = prev ?? initialInstructions;
      const current = values[id] ?? [];
      const next = current.includes(choice) ? current.filter((value) => value !== choice) : multiple ? [...current, choice] : [choice];
      return { ...values, [id]: next };
    }),
  };
}
