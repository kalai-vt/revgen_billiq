import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { listModifiers, updateItemOptions, type FulfillmentMode, type OrderItem, type RestaurantOrder } from '../api';

export function useLineOptions(orderId: string, item: OrderItem, onSaved: (order: RestaurantOrder) => void) {
  const [quantity, setQuantity] = useState(String(item.quantity - item.sent_quantity));
  const [selectedMode, setMode] = useState<FulfillmentMode | null>(null);
  const mode = selectedMode ?? item.fulfillment_mode ?? 'dine_in';
  const [note, setNote] = useState(item.notes ?? '');
  const [addons, setAddons] = useState<Record<string, number> | null>(null);
  const [instructions, setInstructions] = useState<Record<string, string[]> | null>(null);
  const initialAddons = Object.fromEntries((item.modifier_snapshot?.addons ?? []).map((extra) => [extra.id, extra.quantity]));
  const initialInstructions = Object.fromEntries((item.modifier_snapshot?.instructions ?? []).map((group) => [group.id, group.choices]));
  const options = useQuery({ queryKey: ['restaurant', 'modifiers', item.product_id], queryFn: () => listModifiers(item.product_id) });
  const save = useMutation({
    mutationFn: () => updateItemOptions(orderId, item.id, {
      quantity: Number(quantity), notes: note.trim() || null,
      ...(selectedMode && { fulfillment_mode: selectedMode }),
      ...(addons && { addons: Object.entries(addons).filter(([, count]) => count > 0).map(([id, count]) => ({ id, quantity: count })) }),
      ...(instructions && { instructions: Object.entries(instructions).map(([id, choices]) => ({ id, choices })) }),
    }),
    onSuccess: onSaved,
  });
  return {
    remaining: item.quantity - item.sent_quantity, quantity, setQuantity, mode, setMode, note, setNote, options, save,
    addons: addons ?? initialAddons, instructions: instructions ?? initialInstructions,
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
