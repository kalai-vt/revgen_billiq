import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedProductSearch } from '@/features/products/hooks/useDebouncedProductSearch';
import * as api from './api';

export type DeskAction =
  | { kind: 'start'; table: string | null }
  | { kind: 'add'; id: string; product: string }
  | { kind: 'quantity'; id: string; item: string; quantity: number }
  | { kind: 'kitchen'; id: string }
  | { kind: 'bill'; id: string; payment: 'cash' | 'upi' | 'card'; total: number };

export function useWaiterDesk(userId: string, enabled: boolean) {
  const client = useQueryClient();
  const key = ['waiter', userId];
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const menuSearch = useDebouncedProductSearch(search);
  const [page, setPage] = useState(1);
  const [billed, setBilled] = useState<{ id: string; number: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const workspace = useQuery({ queryKey: [...key, 'workspace'], queryFn: api.workspace, enabled, refetchInterval: 3000 });
  const order = useQuery({
    queryKey: [...key, 'order', selected], queryFn: () => api.order(selected!),
    enabled: enabled && !!selected, refetchInterval: 3000,
  });
  const menu = useQuery({
    queryKey: [...key, 'menu', menuSearch, page], queryFn: () => api.menu(menuSearch, page), enabled: enabled && !!selected,
  });
  const mutation = useMutation({
    mutationFn: async (action: DeskAction) => {
      setMessage(null);
      switch (action.kind) {
        case 'start': return { order: await api.startOrder(action.table) };
        case 'add': return { order: await api.addItem(action.id, action.product) };
        case 'quantity': return { order: await api.setQuantity(action.id, action.item, action.quantity) };
        case 'kitchen': return { ticket: await api.sendKitchen(action.id) };
        case 'bill': return { invoice: await api.bill(action.id, action.payment, action.total) };
      }
    },
    onSuccess: (result) => {
      if (result.order) {
        client.setQueryData([...key, 'order', result.order.id], result.order);
        setSelected(result.order.id);
      }
      if (result.ticket) setMessage('Sent to kitchen.');
      if (result.invoice) {
        setBilled(result.invoice);
        setSelected(null);
      }
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ['restaurant'] });
    },
    onError: () => { void client.invalidateQueries({ queryKey: key }); },
  });

  function select(id: string | null) {
    mutation.reset();
    setMessage(null);
    setSelected(id);
    setSearch('');
    setPage(1);
  }

  return {
    workspace, order, menu, selected, select, search, page, setPage,
    setSearch: (value: string) => { setSearch(value); setPage(1); },
    billed, dismissBill: () => setBilled(null), message,
    act: mutation.mutate, pending: mutation.isPending, error: mutation.error,
  };
}
