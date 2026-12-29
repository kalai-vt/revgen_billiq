import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiErrorMessage } from '@/lib/query-error';
import { useCancelOrder } from '../lib/useCancelOrder';
import type { RestaurantOrder } from '../api';

export function CancelOrderDialog({ order, onClose, onCancelled }: {
  order: RestaurantOrder; onClose: () => void; onCancelled: (order: RestaurantOrder) => void;
}) {
  const [reason, setReason] = useState('');
  const cancel = useCancelOrder(onCancelled);
  return <Dialog open onOpenChange={(open) => { if (!open && !cancel.isPending) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Cancel {order.order_number}?</DialogTitle>
        <DialogDescription>This closes the unpaid order and cancels any active kitchen tickets.</DialogDescription>
      </DialogHeader>
      <Input aria-label="Cancellation reason" placeholder="Cancellation reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
      {cancel.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(cancel.error, 'Could not cancel this order.')}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={cancel.isPending} onClick={onClose}>Keep order</Button>
        <Button variant="destructive" disabled={cancel.isPending || !reason.trim()} onClick={() => cancel.mutate({ order, reason })}>Confirm cancellation</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
