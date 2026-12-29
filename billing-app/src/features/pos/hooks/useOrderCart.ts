import { useMemo } from 'react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCart, type CartLine } from '@/features/pos/hooks/useCart';
import * as restaurantApi from '@/features/restaurant/api';
import type { RestaurantOrder } from '@/features/restaurant/api';
import { cartLinesFromOrder, orderItemForProduct } from '@/features/restaurant/lib/orderCartLines';
import { RESTAURANT_SYNC_INTERVAL_MS } from '@/features/restaurant/lib/sync';
import type { Product } from '@/features/products/api';
import { NO_TABLE } from '@/features/pos/components/TableSelector';
import { apiErrorMessage } from '@/lib/query-error';

/** One cart interface over two different backing stores.
 *
 * A counter sale keeps the local (zustand) cart it has always used: it is instant, works offline
 * until checkout, and a business with no tables should never have its till writing to the
 * restaurant module.
 *
 * The moment a table is selected, the cart becomes a *view over that table's open order on the
 * server*. That is what makes Billing and the Tables screen two interfaces to one order rather
 * than two ordering systems — the bug where the same table could end up with two carts and two
 * orders. The server is the source of truth, so the order survives a refresh, a navigation, or
 * being opened on a second till.
 *
 * Both modes expose the same shape, so every consumer (CartPanel, CheckoutPanel, totals) is
 * unchanged and cannot tell which one is active.
 */
export interface OrderCart {
  lines: CartLine[];
  addProduct: (product: Product, quantity?: number) => void;
  setQuantity: (productId: string, quantity: number) => void;
  setPrice: (productId: string, price: number | null) => void;
  removeLine: (productId: string) => void;
  clear: () => void;
  /** Replaces the whole cart at once — resuming a held bill. Counter-sale only: a held bill has
   * no table, so this is a no-op in table mode and callers clear the table first. */
  setLines: (lines: CartLine[]) => void;
  /** The server order behind this cart, when a table is selected. */
  order: RestaurantOrder | null;
  isTableMode: boolean;
  isSyncing: boolean;
}

export function useOrderCart(tableId: string): OrderCart {
  const localCart = useCart();
  const queryClient = useQueryClient();
  const isTableMode = tableId !== NO_TABLE;

  const { data: order } = useQuery({
    queryKey: ['restaurant', 'table-order', tableId],
    queryFn: () => restaurantApi.getTableActiveOrder(tableId),
    enabled: isTableMode,
    // The same table's order can be edited from another till or the Android app at the same time;
    // an item added there must appear in this cart within seconds, not only after this screen's
    // next own action (a print, a quantity change).
    refetchInterval: isTableMode ? RESTAURANT_SYNC_INTERVAL_MS : false,
  });

  /** Every mutation refreshes the order *and* the floor board, so a table taken or freed here is
   * reflected on the Tables screen without a reload — the "near real-time" half of keeping the
   * two screens honest with each other. */
  function refresh(updated?: RestaurantOrder) {
    if (updated) queryClient.setQueryData(['restaurant', 'table-order', tableId], updated);
    queryClient.invalidateQueries({ queryKey: ['restaurant'] });
  }

  const addItem = useMutation({
    mutationFn: ({ product, quantity }: { product: Product; quantity: number }) =>
      restaurantApi.openTableOrder(tableId, [{ product_id: product.id, quantity }]),
    onSuccess: (updated) => refresh(updated),
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not add that item to the table')),
  });

  const setQuantityMutation = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      restaurantApi.updateOrderItem(order!.id, itemId, { quantity }),
    onSuccess: (updated) => refresh(updated),
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not change that quantity')),
  });

  const clearMutation = useMutation({
    mutationFn: async (items: { id: string }[]) => {
      // Sequential on purpose: these all mutate one order, and firing them in parallel makes the
      // last write win over the others' view of it.
      for (const item of items) await restaurantApi.removeOrderItem(order!.id, item.id);
    },
    onSuccess: () => refresh(),
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not clear the table order')),
  });

  const removeMutation = useMutation({
    mutationFn: (itemId: string) => restaurantApi.removeOrderItem(order!.id, itemId),
    onSuccess: (updated) => refresh(updated),
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not remove that item')),
  });

  const lines = useMemo(
    () => cartLinesFromOrder(order),
    [order],
  );

  if (!isTableMode) {
    return {
      lines: localCart.lines,
      addProduct: localCart.addProduct,
      setQuantity: localCart.setQuantity,
      setPrice: localCart.setPrice,
      removeLine: localCart.removeLine,
      clear: localCart.clear,
      setLines: localCart.setLines,
      order: null,
      isTableMode: false,
      isSyncing: false,
    };
  }

  function itemIdFor(productId: string): string | undefined {
    return orderItemForProduct(order, productId)?.id;
  }

  return {
    lines,
    addProduct: (product, quantity = 1) => addItem.mutate({ product, quantity }),
    setQuantity: (productId, quantity) => {
      const itemId = itemIdFor(productId);
      if (!itemId) return;
      // Zero means gone: the order screen has no concept of a zero-quantity line, and leaving one
      // behind would send the kitchen a ticket for nothing.
      if (quantity <= 0) removeMutation.mutate(itemId);
      else setQuantityMutation.mutate({ itemId, quantity });
    },
    // Per-line price overrides are a counter-sale tool. A dine-in tab prices from the order, and
    // a discount on it goes through the bill, so this is a deliberate no-op in table mode.
    setPrice: () => undefined,
    removeLine: (productId) => {
      const itemId = itemIdFor(productId);
      if (itemId) removeMutation.mutate(itemId);
    },
    clear: () => clearMutation.mutate((order?.items ?? []).filter((item) => !item.is_cancelled && !item.sent_quantity)),
    setLines: () => undefined,
    order: order ?? null,
    isTableMode: true,
    isSyncing:
      addItem.isPending || setQuantityMutation.isPending || removeMutation.isPending || clearMutation.isPending,
  };
}
