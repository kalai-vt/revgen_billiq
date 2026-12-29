import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cancelSentItem, type Kot, type OrderItem, type RestaurantOrder } from '../api';
import { apiErrorMessage } from '@/lib/query-error';

export function SentItemCancelDialog({ order, item, onClose, onSaved }: {
  order: RestaurantOrder; item: OrderItem; onClose: () => void; onSaved: (updated: RestaurantOrder, newTickets: Kot[]) => void;
}) {
  const [quantity, setQuantity] = useState(String(item.sent_quantity));
  const [reason, setReason] = useState('');
  const [requestKey] = useState(() => crypto.randomUUID());
  const cache = useQueryClient();
  const save = useMutation({
    mutationFn: () => cancelSentItem(order.id, item.id, { quantity: Number(quantity), reason: reason.trim(), request_key: requestKey }),
    onSuccess: ({ order: updated, created, tickets }) => {
      onSaved(updated, created ? tickets : []);
      void cache.invalidateQueries({ queryKey: ['restaurant', 'kots'] });
      onClose();
    },
  });
  const validQuantity = Number(quantity) > 0 && Number(quantity) <= item.sent_quantity;
  return <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Cancel {item.product_name}?</DialogTitle>
        <DialogDescription>The kitchen receives a cancellation notice. To replace the item, add the replacement from the menu and send a new KOT.</DialogDescription>
      </DialogHeader>
      <Input aria-label="Quantity to cancel" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
      <Input aria-label="Cancellation reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      {save.error && <p role="alert">{apiErrorMessage(save.error, 'Could not cancel this item.')}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={onClose}>Keep item</Button>
        <Button variant="destructive" disabled={!reason.trim() || !validQuantity || save.isPending} onClick={() => save.mutate()}>
          Confirm cancellation
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
