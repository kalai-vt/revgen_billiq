import { mayCancelOrder } from '@/features/restaurant/lib/useCancelOrder';
import { useState } from 'react';
import { usePreventRemove } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cancelTakeawayDraft, setTakeawayHold, type RestaurantOrder } from '@/features/restaurant/api';
import { Sheet } from '~/components/Sheet';
import { AppText, Button } from '~/components/ui';
import { errorMessage } from '~/lib/format';
import { colors } from '~/theme';

export function TakeawayLeaveSheet({ order, busy }: { order: RestaurantOrder; busy: boolean }) {
  const cache = useQueryClient();
  const [exit, setExit] = useState<(() => void) | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  usePreventRemove(true, ({ repeat }) => {
    const current = cache.getQueryData<RestaurantOrder>(['restaurant', 'order', order.id]);
    if (current && current.status !== 'open') repeat();
    else setExit(() => repeat);
  });
  const save = useMutation({
    mutationFn: (cancel: boolean) => cancel ? cancelTakeawayDraft(order.id) : setTakeawayHold(order.id, true),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ['restaurant', 'takeaway'] });
      setExit(null);
      exit?.();
    },
  });
  const canCancel = mayCancelOrder(order, false);
  function stay() {
    if (save.isPending) return;
    setExit(null);
    setConfirmCancel(false);
    save.reset();
  }
  return (
    <Sheet visible={exit !== null} title={confirmCancel ? 'Cancel this takeaway bill?' : 'Leave current bill?'} onClose={stay}>
      <AppText>{confirmCancel ? 'Cancelling closes this draft.' : canCancel ? 'Hold this takeaway bill to resume it later.' : 'This bill has kitchen history. You can hold it here and manage cancellation from the order.'}</AppText>
      {save.error && <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(save.error, 'Could not update the bill')}</AppText>}
      {!confirmCancel && <Button title="Hold & go back" disabled={busy || save.isPending} onPress={() => save.mutate(false)} />}
      {canCancel && <Button title={confirmCancel ? 'Confirm cancellation' : 'Cancel bill'} variant="destructive" disabled={busy || save.isPending} onPress={() => confirmCancel ? save.mutate(true) : setConfirmCancel(true)} />}
      <Button title="Continue billing" variant="outline" disabled={save.isPending} onPress={stay} />
    </Sheet>
  );
}
