import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedProductSearch } from '@/features/products/hooks/useDebouncedProductSearch';
import { createOrder, listTakeawayBills, setTakeawayHold } from '@/features/restaurant/api';
import { RESTAURANT_SYNC_INTERVAL_MS } from './sync';

const PAGE_SIZE = 30;

export function useTakeawayBills(openOrder: (id: string) => void) {
  const cache = useQueryClient();
  const [input, setInput] = useState('');
  const [page, setPage] = useState(0);
  const search = useDebouncedProductSearch(input);
  const bills = useQuery({
    queryKey: ['restaurant', 'takeaway', search, page],
    queryFn: () => listTakeawayBills(search, page * PAGE_SIZE),
    placeholderData: keepPreviousData,
    refetchInterval: RESTAURANT_SYNC_INTERVAL_MS,
  });
  const choose = useMutation({
    mutationFn: (id: string | null) => id ? setTakeawayHold(id, false) : createOrder({ order_type: 'takeaway' }),
    onSuccess: (order) => {
      cache.setQueryData(['restaurant', 'order', order.id], order);
      void cache.invalidateQueries({ queryKey: ['restaurant', 'takeaway'] });
      openOrder(order.id);
    },
  });
  return {
    bills, choose, input, setInput: (value: string) => { setInput(value); setPage(0); }, page, setPage,
    hasNextPage: (bills.data?.total ?? 0) > (page + 1) * PAGE_SIZE,
  };
}
