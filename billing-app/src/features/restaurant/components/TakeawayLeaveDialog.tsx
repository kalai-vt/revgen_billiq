import { mayCancelOrder } from '@/features/restaurant/lib/useCancelOrder';
import { useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cancelTakeawayDraft, setTakeawayHold, type RestaurantOrder, type TakeawayCheckoutDraft } from '@/features/restaurant/api';
import { apiErrorMessage } from '@/lib/query-error';

export function TakeawayLeaveDialog({ order, busy, checkoutDraft }: { order: RestaurantOrder; busy: boolean; checkoutDraft: TakeawayCheckoutDraft }) {
  const cache = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const current = cache.getQueryData<RestaurantOrder>(['restaurant', 'order', order.id]);
    return (current?.status ?? order.status) === 'open' && currentLocation.pathname !== nextLocation.pathname;
  });
  const save = useMutation({
    mutationFn: (cancel: boolean) => cancel ? cancelTakeawayDraft(order.id) : setTakeawayHold(order.id, true, checkoutDraft),
    onSuccess: (updated) => {
      cache.setQueryData(['restaurant', 'order', order.id], updated);
      void cache.invalidateQueries({ queryKey: ['restaurant', 'takeaway'] });
      if (blocker.state === 'blocked') blocker.proceed();
    },
  });
  const canCancel = mayCancelOrder(order, false);
  function stay() {
    if (save.isPending) return;
    setConfirmCancel(false);
    save.reset();
    if (blocker.state === 'blocked') blocker.reset();
  }
  return (
    <Dialog open={blocker.state === 'blocked'} onOpenChange={(open) => { if (!open) stay(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{confirmCancel ? 'Cancel this takeaway bill?' : 'Leave current bill?'}</DialogTitle>
          <DialogDescription>{confirmCancel ? 'Cancelling closes this draft.' : canCancel ? 'Hold this takeaway bill to resume it later.' : 'This bill has kitchen history. You can hold it here and manage cancellation from the order.'}</DialogDescription>
        </DialogHeader>
        {save.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(save.error, 'Could not update the bill.')}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={stay}>Continue billing</Button>
          {canCancel && <Button variant="destructive" disabled={busy || save.isPending} onClick={() => confirmCancel ? save.mutate(true) : setConfirmCancel(true)}>
            {confirmCancel ? 'Confirm cancellation' : 'Cancel bill'}
          </Button>}
          {!confirmCancel && <Button disabled={busy || save.isPending} onClick={() => save.mutate(false)}>Hold &amp; go back</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
