import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { updateOrder, type RestaurantOrder } from '@/features/restaurant/api';
import type { BusinessPreferences } from '@/features/settings/api';
import { parcelChargeFor } from '@/features/pos/lib/calc';

/** Counter selections live with the current cart. Table orders are shared across tills. */
export function useBillParcels(
  preferences: Pick<BusinessPreferences, 'parcel_charge_enabled' | 'parcel_charge_amount'> | undefined,
  order: RestaurantOrder | null | undefined,
  hasItems: boolean,
) {
  const client = useQueryClient();
  const [counterCount, setCounterCount] = useState(0);
  const rate = preferences?.parcel_charge_enabled ? preferences.parcel_charge_amount ?? 0 : 0;
  const enabled = rate > 0 && (!order || order.status === 'open');
  useEffect(() => {
    if (!enabled || !hasItems || order) setCounterCount(0);
  }, [enabled, hasItems, order]);

  // Serialize rapid taps per order. The last pending selection drives the display while
  // the server saves it. A refresh from another till can then change the saved value.
  const save = useMutation({
    scope: { id: 'parcels-' + order?.id },
    mutationFn: ({ id, count }: { id: string; count: number }) => updateOrder(id, { parcel_count: count }),
    onSuccess: (saved) => {
      const update = (current: RestaurantOrder | null | undefined) => {
        if (!current || current.id !== saved.id || current.status !== 'open') return current;
        return {
          ...current,
          parcel_count: saved.parcel_count,
          parcel_rate: saved.parcel_rate,
          parcel_charge: saved.parcel_charge,
        };
      };
      client.setQueryData(['restaurant', 'order', saved.id], update);
      if (saved.table_id) {
        client.setQueryData(['restaurant', 'table-order', saved.table_id], update);
        void client.invalidateQueries({ queryKey: ['restaurant', 'layout'] });
      }
    },
    onError: () => {
      toast.error('Could not save parcel charges. Check the order and try again.');
      void client.invalidateQueries({ queryKey: ['restaurant'] });
    },
  });
  const pending = save.isPending && save.variables.id === order?.id;
  const selected = pending ? save.variables.count : order ? order.parcel_count ?? 0 : counterCount;
  const count = enabled && hasItems ? selected : 0;

  function onChange(next: number) {
    if (order) save.mutate({ id: order.id, count: next });
    else setCounterCount(next);
  }

  return {
    count,
    charge: parcelChargeFor(count, preferences),
    control: enabled && hasItems ? { count, perParcel: rate, onChange } : null,
    checkout: { parcel_count: count, parcel_rate: count ? rate : 0 },
    setCounterCount,
    pending,
  };
}
