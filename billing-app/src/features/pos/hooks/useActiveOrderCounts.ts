import { useQuery } from '@tanstack/react-query';
import { getHeldBillCount } from '@/features/pos/api';
import { getTakeawayBillCount } from '@/features/restaurant/api';
import { RESTAURANT_SYNC_INTERVAL_MS } from '@/features/restaurant/lib/sync';

export function useActiveOrderCounts(showHeldBills: boolean, showTakeaway: boolean) {
  const options = {
    refetchInterval: RESTAURANT_SYNC_INTERVAL_MS, refetchOnMount: 'always', refetchOnWindowFocus: 'always',
  } as const;
  const held = useQuery({
    ...options,
    queryKey: ['held-bills', 'count'],
    queryFn: ({ signal }) => getHeldBillCount(signal),
    enabled: showHeldBills,
  });
  const takeaway = useQuery({
    ...options,
    queryKey: ['restaurant', 'takeaway', 'count'],
    queryFn: ({ signal }) => getTakeawayBillCount(signal),
    enabled: showTakeaway,
  });

  return { heldCount: held.data?.total ?? 0, takeawayCount: takeaway.data?.open_count ?? 0 };
}
