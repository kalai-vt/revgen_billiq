import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cancelSentItem, type Kot, type OrderItem, type RestaurantOrder } from '@/features/restaurant/api';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, Field } from '~/components/ui';
import { errorMessage } from '~/lib/format';
import { uuidV4 } from '~/lib/ids';
import { colors } from '~/theme';

export function CancelSentItemSheet({ order, item, onClose, onSaved }: {
  order: RestaurantOrder; item: OrderItem; onClose: () => void; onSaved: (updated: RestaurantOrder, newTickets: Kot[]) => void;
}) {
  const [quantity, setQuantity] = useState(String(item.sent_quantity));
  const [reason, setReason] = useState('');
  const [requestKey] = useState(uuidV4);
  const cache = useQueryClient();
  const save = useMutation({
    mutationFn: () => cancelSentItem(order.id, item.id, { quantity: Number(quantity), reason: reason.trim(), request_key: requestKey }),
    onSuccess: ({ order: updated, created, tickets }) => {
      onSaved(updated, created ? tickets : []);
      void cache.invalidateQueries({ queryKey: ['restaurant', 'kots'] });
      onClose();
    },
  });
  return <Sheet visible title={`Cancel ${item.product_name}?`} onClose={save.isPending ? () => undefined : onClose}>
    <AppText variant="caption">The kitchen receives a cancellation notice. To replace the item, add the replacement from the menu and send a new KOT.</AppText>
    <Field label="Quantity to cancel" value={quantity} keyboardType="decimal-pad" onChangeText={setQuantity} />
    <Field label="Cancellation reason" accessibilityLabel="Cancellation reason" value={reason} onChangeText={setReason} maxLength={300} />
    {save.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(save.error)}</AppText>}
    <Button title="Confirm cancellation" variant="destructive" loading={save.isPending} disabled={!reason.trim() || !(Number(quantity) > 0 && Number(quantity) <= item.sent_quantity)} onPress={() => save.mutate()} />
  </Sheet>;
}
