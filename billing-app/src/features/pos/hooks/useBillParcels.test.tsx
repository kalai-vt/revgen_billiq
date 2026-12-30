import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import * as restaurantApi from '@/features/restaurant/api';
import type { RestaurantOrder } from '@/features/restaurant/api';
import { useBillParcels } from './useBillParcels';

it('keeps selections scoped to the current order, feature setting and cart', () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const counter = { enabled: true, items: true, order: null as RestaurantOrder | null };
  const { result, rerender } = renderHook(({ enabled, order, items }) => useBillParcels(
    { parcel_charge_enabled: enabled, parcel_charge_amount: 10 }, order, items,
  ), { initialProps: counter, wrapper });

  act(() => result.current.control!.onChange(3));
  expect(result.current.checkout).toEqual({ parcel_count: 3, parcel_rate: 10 });
  rerender({ ...counter, enabled: false });
  expect(result.current.control).toBeNull();
  expect(result.current.charge).toBe(0);
  rerender(counter);
  expect(result.current.count).toBe(0);
  act(() => result.current.control!.onChange(2));
  rerender({ ...counter, items: false });
  rerender(counter);
  expect(result.current.count).toBe(0);

  const table = { id: 'first', status: 'open', parcel_count: 2 } as RestaurantOrder;
  rerender({ ...counter, order: table });
  expect(result.current.charge).toBe(20);
  rerender({ ...counter, order: { ...table, id: 'second', parcel_count: 0 } });
  expect(result.current.count).toBe(0);
  rerender(counter);
  expect(result.current.count).toBe(0);
});

it('refreshes the table layout after parcel charges are saved', async () => {
  const client = new QueryClient();
  const layoutKey = ['restaurant', 'layout'];
  const order = { id: 'order', table_id: 'table', status: 'open', parcel_count: 0 } as RestaurantOrder;
  client.setQueryData(layoutKey, []);
  const save = vi.spyOn(restaurantApi, 'updateOrder').mockResolvedValue({
    ...order, parcel_count: 2, parcel_rate: 10, parcel_charge: 20,
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useBillParcels(
    { parcel_charge_enabled: true, parcel_charge_amount: 10 }, order, true,
  ), { wrapper });

  try {
    act(() => result.current.control!.onChange(2));
    await waitFor(() => expect(client.getQueryState(layoutKey)?.isInvalidated).toBe(true));
    expect(save).toHaveBeenCalledWith(order.id, { parcel_count: 2 });
  } finally {
    save.mockRestore();
  }
});
