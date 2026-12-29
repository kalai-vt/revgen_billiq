import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cancelOrder, cancelTakeawayDraft, type RestaurantOrder } from '../api';

export function mayCancelOrder(order: RestaurantOrder, canCancelSent: boolean) {
  return order.status === 'open' && (canCancelSent || (
    order.order_type === 'takeaway' && !order.items.some((item) => item.sent_quantity > 0)
      && !order.kots.some((ticket) => !ticket.parent_kot_id && ['pending', 'preparing', 'ready'].includes(ticket.status))
  ));
}

export function useCancelOrder(onCancelled: (order: RestaurantOrder) => void) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ order, reason }: { order: RestaurantOrder; reason: string }) =>
      (order.order_type === 'takeaway' ? cancelTakeawayDraft : cancelOrder)(order.id, reason.trim()),
    onSuccess: (updated) => {
      cache.setQueryData(['restaurant', 'order', updated.id], updated);
      void cache.invalidateQueries({ queryKey: ['restaurant'] });
      onCancelled(updated);
    },
  });
}
