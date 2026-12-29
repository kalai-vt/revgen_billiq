import { WaiterAssignment } from '~/features/waiter/WaiterAssignment';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import type { ItemNotesInput, Kot, OrderItem, RestaurantOrder } from '@/features/restaurant/api';
import type { Product } from '@/features/products/api';
import { kotPrintFailureMessage, printKot, type KotPrintResult } from '@/features/restaurant/lib/kotPrint';
import { orderLocationLabel } from '@/features/restaurant/lib/tableLabel';
import { useBillParcels } from '@/features/pos/hooks/useBillParcels';
import * as settingsApi from '@/features/settings/api';
import { CART_BAR_SPACE, CartBar } from '~/components/CartBar';
import { Header, StackFrame } from '~/components/chrome';
import { TextPrompt } from '~/components/TextPrompt';
import { toast } from '~/components/toast';
import { Button, EmptyState, ErrorState, LoadingState, Row, Segmented, formatQuantity } from '~/components/ui';
import { MenuPanel } from '~/features/order/MenuPanel';
import { TablePickerModal } from '~/features/order/TablePickerModal';
import { TakeawayLeaveSheet } from '~/features/order/TakeawayLeaveSheet';
import { mayCancelOrder, useCancelOrder } from '@/features/restaurant/lib/useCancelOrder';
import { CancelSentItemSheet } from '~/features/order/CancelSentItemSheet';
import { ItemNotesSheet } from '~/features/order/ItemNotesSheet';
import { LineOptionsSheet } from '~/features/order/LineOptionsSheet';
import { TicketPanel, unsentCount, type TicketActions } from '~/features/order/TicketPanel';
import {
  planAddProduct,
  planGroupStep,
  planRemoveProduct,
  productQuantities,
  type LineChange,
  type OrderLineGroup,
} from '~/features/order/orderLines';
import { errorMessage, money } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { printOrderBill } from '~/lib/printing/receipt';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { SYNC_INTERVAL_MS } from '~/lib/query';
import { useAndroidPart, useBusinessLabels } from '~/lib/modules';
import { isManagerOrOwner, useAuthStore } from '~/lib/session';
import { colors, space } from '~/theme';

const TICKET_WIDTH = 400;

/** A tap that can't be done (units already with the kitchen) — explained, not reported as a failure. */
class BlockedChange extends Error {}

/** One +/− tap. The change is planned when the tap's turn comes (taps run one at a time), against
 * the order as the server last returned it — so five quick taps make five correct edits rather
 * than five edits of the same stale line. */
interface LineTap {
  productId: string;
  delta: 1 | -1;
  plan: (order: RestaurantOrder) => LineChange;
}

export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { width, twoPane } = useLayout();
  const role = useAuthStore((s) => s.user?.role);
  const autoPrintKot = useDevicePrinters((s) => s.autoPrintKot);

  // Separately enableable per tenant, exactly as on the web Table Order page (plus each part's
  // Android switch); the endpoints reject a disabled one with 402, so the button is hidden instead.
  const kotEnabled = useAndroidPart('kitchen');
  const transferEnabled = useAndroidPart('tableTransfer');
  const parcelEnabled = useAndroidPart('parcelCharges');
  // Restaurant / Café → "Menu", Retail → "Products".
  const labels = useBusinessLabels();

  const [pane, setPane] = useState<'menu' | 'order'>('menu');
  const [noteGroup, setNoteGroup] = useState<OrderLineGroup | null>(null);
  const [cancellingKot, setCancellingKot] = useState<Kot | null>(null);
  const [cancelWholeOrder, setCancelWholeOrder] = useState(false);
  const [cancellingItem, setCancellingItem] = useState<OrderItem | null>(null);
  const [optionsItem, setOptionsItem] = useState<OrderItem | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);

  // Item edits and "Send to kitchen" share one queue: a KOT sent right after a few quick taps
  // waits for them, so it carries every unit the cashier added.
  const lineScope = { id: `order-lines:${id}` };
  const editsInFlight = useIsMutating({ mutationKey: ['order-lines', id] });
  const orderQuery = useQuery({
    queryKey: ['restaurant', 'order', id],
    queryFn: () => restaurantApi.getOrder(id!),
    enabled: !!id,
    // Paused while edits are queued: a poll answered mid-edit would briefly show the old order.
    refetchInterval: editsInFlight > 0 ? false : SYNC_INTERVAL_MS,
  });
  const order = orderQuery.data;
  const preferences = useQuery({ queryKey: ['settings', 'business-preferences'], queryFn: settingsApi.getBusinessPreferences, refetchInterval: 30_000 });
  const parcels = useBillParcels(parcelEnabled ? preferences.data : undefined, order, !!order?.items.some((item) => !item.is_cancelled));

  function refresh(updated?: RestaurantOrder) {
    if (updated) queryClient.setQueryData(['restaurant', 'order', id], updated);
    void queryClient.invalidateQueries({ queryKey: ['restaurant', 'order', id] });
    void queryClient.invalidateQueries({ queryKey: ['restaurant', 'layout'] });
    if ((updated ?? order)?.order_type === 'takeaway') {
      void queryClient.invalidateQueries({ queryKey: ['restaurant', 'takeaway'] });
    }
  }
  const cancelOrder = useCancelOrder((updated) => {
    refresh(updated);
    setCancelWholeOrder(false);
    toast.success('Order cancelled');
    router.replace(updated.order_type === 'takeaway' ? '/takeaway' : '/tables');
  });
  const fail = (fallback: string) => (err: unknown) => toast.error(errorMessage(err, fallback));

  /** Taps not yet answered by the server, per product — added to the server's quantities so a
   * card's badge and stepper move the instant it is tapped. */
  const [pending, setPending] = useState<ReadonlyMap<string, number>>(new Map());
  const bumpPending = useCallback((productId: string, delta: number) => {
    setPending((prev) => {
      const next = new Map(prev);
      const value = (next.get(productId) ?? 0) + delta;
      if (value === 0) next.delete(productId);
      else next.set(productId, value);
      return next;
    });
  }, []);

  const lineEdit = useMutation({
    mutationKey: ['order-lines', id],
    scope: lineScope,
    mutationFn: async (tap: LineTap) => {
      const current = queryClient.getQueryData<RestaurantOrder>(['restaurant', 'order', id]);
      if (!current) throw new BlockedChange('This order is still loading — try again in a moment.');
      const change = tap.plan(current);
      switch (change.kind) {
        case 'add':
          return restaurantApi.addOrderItems(id!, [{ product_id: change.productId, quantity: 1 }]);
        case 'set':
          return restaurantApi.updateOrderItem(id!, change.itemId, { quantity: change.quantity });
        case 'remove':
          return restaurantApi.removeOrderItem(id!, change.itemId);
        case 'cancel-sent': {
          const item = current.items.find((line) => line.id === change.itemId);
          if (!item || !isManagerOrOwner(role)) throw new BlockedChange('Ask an owner or manager to cancel this sent item.');
          setCancellingItem(item);
          return current;
        }
        case 'blocked':
          throw new BlockedChange(change.message);
      }
    },
    onMutate: (tap) => bumpPending(tap.productId, tap.delta),
    onSuccess: (updated) => refresh(updated),
    onSettled: (_data, _error, tap) => bumpPending(tap.productId, -tap.delta),
    onError: (err) => (err instanceof BlockedChange ? toast.warning(err.message) : toast.error(errorMessage(err, 'Could not update the order'))),
  });

  const addProduct = (product: Product) =>
    lineEdit.mutate({ productId: product.id, delta: 1, plan: (o) => planAddProduct(o, product) });
  const removeProduct = (product: Product) =>
    lineEdit.mutate({ productId: product.id, delta: -1, plan: (o) => planRemoveProduct(o, product.id, product.name) });

  /** A note belongs to the whole row: every line behind it gets it, so the row stays one row. */
  const saveNote = useMutation({
    mutationKey: ['order-lines', id],
    scope: lineScope,
    mutationFn: ({ itemIds, payload }: { itemIds: string[]; payload: ItemNotesInput }) =>
      restaurantApi.updateItemNotes(id!, itemIds, payload),
    onSuccess: (updated) => {
      setNoteGroup(null);
      refresh(updated);
    },
  });

  /** Same contract as the web page's printAndRecord: printing never fails the KOT (it already
   * exists and shows in the kitchen); a real print bumps print_count, a failure is recorded so the
   * ticket shows as unprinted and can be retried. */
  async function printAndRecord(kot: Kot, current: RestaurantOrder, reprint: boolean): Promise<KotPrintResult> {
    const result = await printKot(kot, current, reprint);
    if (result.ok) await restaurantApi.markKotPrinted(kot.id).catch(() => undefined);
    else await restaurantApi.markKotPrintFailed(kot.id, kotPrintFailureMessage(result)).catch(() => undefined);
    return result;
  }

  const sendKot = useMutation({
    scope: lineScope,
    mutationFn: async () => {
      const kot = await restaurantApi.createKot(id!, {});
      // Print from the order as it is now — queued taps before this have landed.
      const current = queryClient.getQueryData<RestaurantOrder>(['restaurant', 'order', id]) ?? order!;
      const print = autoPrintKot ? await printAndRecord(kot, current, false) : null;
      return { kot, print };
    },
    onSuccess: ({ kot, print }) => {
      toast.success(`${kot.kot_number} sent to the kitchen`);
      if (print && !print.ok) toast.warning(kotPrintFailureMessage(print));
      refresh();
    },
    onError: fail('Could not send this order to the kitchen'),
  });

  const reprintKot = useMutation({
    mutationFn: (kot: Kot) => printAndRecord(kot, order!, true),
    onSuccess: (print) => {
      if (print.ok) toast.success('KOT reprinted');
      else toast.warning(kotPrintFailureMessage(print));
      refresh();
    },
    onError: fail('Could not reprint that KOT'),
  });

  const cancelKot = useMutation({
    mutationFn: ({ kotId, reason }: { kotId: string; reason: string }) => restaurantApi.cancelKot(kotId, reason),
    onSuccess: () => {
      toast.success('KOT cancelled');
      setCancellingKot(null);
      refresh();
    },
    onError: fail('Could not cancel that KOT'),
  });

  const printBill = useMutation({
    mutationFn: () => printOrderBill(order!, { count: parcels.count, charge: parcels.charge }),
    onSuccess: (result) => {
      if (result.ok) toast.success('Order bill sent to printer');
      else toast.warning(result.message);
    },
    onError: fail('Could not print the order bill'),
  });

  const transfer = useMutation({
    mutationFn: (toTableId: string) => restaurantApi.transferOrder(id!, toTableId),
    onSuccess: (updated) => {
      toast.success(`Moved to ${orderLocationLabel(updated.table_name)}`);
      setTransferOpen(false);
      refresh(updated);
    },
    onError: fail('Could not move this order'),
  });

  const quantities = useMemo(() => {
    const map = productQuantities(order);
    for (const [productId, delta] of pending) map.set(productId, Math.max(0, (map.get(productId) ?? 0) + delta));
    return map;
  }, [order, pending]);

  const actions: TicketActions = {
    onIncrement: (group) => lineEdit.mutate({ productId: group.productId, delta: 1, plan: (o) => planGroupStep(o, group.key, 1) }),
    onDecrement: (group) => lineEdit.mutate({ productId: group.productId, delta: -1, plan: (o) => planGroupStep(o, group.key, -1) }),
    onNote: (group) => setNoteGroup(group),
    onEditOptions: setOptionsItem,
    onSendKot: () => sendKot.mutate(),
    onReprintKot: (kot) => reprintKot.mutate(kot),
    onCancelKot: (kot) => setCancellingKot(kot),
    onCancelSentItem: setCancellingItem,
    onCancelOrder: order && mayCancelOrder(order, isManagerOrOwner(role)) ? () => setCancelWholeOrder(true) : undefined,
    onPrintBill: () => printBill.mutate(),
    onCheckout: () => router.push(`/bill/${id}`),
  };

  if (orderQuery.isPending) {
    return (
      <StackFrame>
        <Header title="Order" back />
        <LoadingState label="Loading order…" />
      </StackFrame>
    );
  }
  if (!order) {
    return (
      <StackFrame>
        <Header title="Order" back />
        <ErrorState title="Couldn't load this order" message={errorMessage(orderQuery.error)} onRetry={() => orderQuery.refetch()} />
      </StackFrame>
    );
  }

  const location = orderLocationLabel(order.table_name, 'Takeaway');
  const isOpen = order.status === 'open';
  const unsent = unsentCount(order);
  const itemCount = order.items.reduce((sum, item) => sum + (item.is_cancelled ? 0 : item.quantity), 0);

  const ticket = (
    <TicketPanel
      order={order}
      parcel={parcels.control}
      parcelCharge={parcels.charge}
      savingParcels={parcels.pending}
      kotEnabled={kotEnabled}
      canCancelKot={isManagerOrOwner(role)}
      busy={{ sendKot: sendKot.isPending, printBill: printBill.isPending }}
      actions={actions}
    />
  );

  return (
    <StackFrame>
      {isOpen && order.order_type === 'takeaway' && (itemCount > 0 || editsInFlight > 0) && (
        <TakeawayLeaveSheet order={order} busy={editsInFlight > 0 || parcels.pending} />
      )}
      {cancellingItem && <CancelSentItemSheet order={order} item={cancellingItem} onClose={() => setCancellingItem(null)} onSaved={(updated, tickets) => {
        refresh(updated);
        if (autoPrintKot) void (async () => {
          for (const ticket of tickets) {
            const printed = await printAndRecord(ticket, updated, false);
            if (!printed.ok) toast.warning(kotPrintFailureMessage(printed));
          }
          refresh();
        })();
      }} />}
      {optionsItem && <LineOptionsSheet orderId={order.id} item={optionsItem} onClose={() => setOptionsItem(null)} onSaved={(updated: RestaurantOrder) => { refresh(updated); setOptionsItem(null); }} />}
      <Header
        title={location}
        subtitle={`${order.order_number}${order.guest_count ? ` · ${order.guest_count} guests` : ''}`}
        back
        right={isOpen ? <Row style={{ gap: space.xs }}>
          {isManagerOrOwner(role) && <WaiterAssignment orderId={order.id} waiterId={order.waiter_id} />}
          {transferEnabled && order.table_id && (
            <Button icon="shuffle" variant="outline" size="sm" accessibilityLabel="Move to another table" onPress={() => setTransferOpen(true)} />
          )}
        </Row> : undefined}
      />

      {!isOpen ? (
        <EmptyState
          icon={order.status === 'billed' ? 'check-circle' : 'x-circle'}
          title={order.status === 'billed' ? 'This order has been billed' : `This order is ${order.status}`}
          message={order.status === 'billed' ? 'It moved to invoices — view or reprint the receipt there.' : undefined}
          action={
            order.invoice_id ? (
              <Button title="View invoice" icon="file-text" onPress={() => router.replace(`/invoice/${order.invoice_id}`)} />
            ) : (
              <Button title="Back to tables" variant="outline" onPress={() => router.replace('/tables')} />
            )
          }
        />
      ) : twoPane ? (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <MenuPanel width={width - TICKET_WIDTH} quantities={quantities} onAdd={addProduct} onRemove={removeProduct} />
          </View>
          <View style={{ width: TICKET_WIDTH, backgroundColor: colors.canvas, borderLeftWidth: 1, borderLeftColor: colors.edge }}>{ticket}</View>
        </View>
      ) : pane === 'menu' ? (
        <View style={{ flex: 1 }}>
          <MenuPanel width={width} quantities={quantities} onAdd={addProduct} onRemove={removeProduct} bottomInset={itemCount > 0 ? CART_BAR_SPACE : 0} />
          {itemCount > 0 ? (
            <CartBar
              count={itemCount}
              title={`${formatQuantity(itemCount)} item${itemCount === 1 ? '' : 's'}`}
              detail={unsent > 0 ? `${formatQuantity(unsent)} not sent to the kitchen yet` : `${location} · all sent`}
              total={money((order.totals?.total ?? 0) + parcels.charge)}
              syncing={editsInFlight > 0}
              actionLabel="View order"
              onPress={() => setPane('order')}
            />
          ) : null}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <Row style={{ paddingHorizontal: 14, paddingBottom: 8, gap: 8 }}>
            <Button title={labels.catalog} icon="arrow-left" variant="outline" size="sm" onPress={() => setPane('menu')} style={{ minHeight: 44 }} />
            <Segmented
              style={{ flex: 1 }}
              options={[
                { value: 'menu', label: labels.catalog },
                { value: 'order', label: `Order${unsent > 0 ? ` · ${formatQuantity(unsent)} new` : ''}` },
              ]}
              value={pane}
              onChange={setPane}
            />
          </Row>
          {ticket}
        </View>
      )}

      <TextPrompt
        visible={cancelWholeOrder}
        title={`Cancel ${order.order_number}?`}
        message="This closes the unpaid order and cancels any active kitchen tickets."
        placeholder="Cancellation reason"
        confirmLabel="Confirm cancellation"
        destructive
        required
        busy={cancelOrder.isPending}
        error={cancelOrder.error ? errorMessage(cancelOrder.error) : undefined}
        onCancel={() => { setCancelWholeOrder(false); cancelOrder.reset(); }}
        onSubmit={(reason) => cancelOrder.mutate({ order, reason })}
      />
      {noteGroup && <ItemNotesSheet item={noteGroup.items[0]} busy={saveNote.isPending}
        error={saveNote.error ? errorMessage(saveNote.error) : undefined}
        onClose={() => { setNoteGroup(null); saveNote.reset(); }}
        onSave={(payload) => saveNote.mutate({
          itemIds: noteGroup.items.filter((item) => item.quantity > item.sent_quantity).map((item) => item.id),
          payload,
        })}
      />}
      <TextPrompt
        visible={!!cancellingKot}
        title={cancellingKot ? `Cancel ${cancellingKot.kot_number}?` : 'Cancel KOT'}
        message="The kitchen may already be cooking it — say why it's being pulled."
        placeholder="Reason"
        confirmLabel="Cancel KOT"
        destructive
        required
        busy={cancelKot.isPending}
        onCancel={() => setCancellingKot(null)}
        onSubmit={(reason) => cancellingKot && cancelKot.mutate({ kotId: cancellingKot.id, reason })}
      />
      <TablePickerModal
        visible={transferOpen}
        currentTableId={order.table_id}
        busy={transfer.isPending}
        onCancel={() => setTransferOpen(false)}
        onPick={(tableId) => transfer.mutate(tableId)}
      />
    </StackFrame>
  );
}
