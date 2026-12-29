import { WaiterAssignment } from '@/features/waiter/WaiterAssignment';
import { useBillParcels } from '@/features/pos/hooks/useBillParcels';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeftRight, ChefHat, Loader2, Merge, Printer, Receipt, Split } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ProductSearchPanel } from '@/features/pos/components/ProductSearchPanel';
import { CartPanel } from '@/features/pos/components/CartPanel';
import { CustomerPicker } from '@/features/pos/components/CustomerPicker';
import {
  buildProvisionalBillSnapshot,
} from '@/features/pos/lib/provisionalBill';
import { printInPlace } from '@/lib/printing/printInPlace';
import { PaymentMethodSelector } from '@/features/pos/components/PaymentMethodSelector';
import { ParcelChargeInput } from '@/features/pos/components/ParcelChargeInput';
import * as settingsApi from '@/features/settings/api';
import { cartLinesFromOrder, orderItemForProduct } from '@/features/restaurant/lib/orderCartLines';
import { BillOrderDialog } from '@/features/restaurant/components/BillOrderDialog';
import { TakeawayLeaveDialog } from '@/features/restaurant/components/TakeawayLeaveDialog';
import { SplitPaymentFields } from '@/features/restaurant/components/SplitPaymentFields';
import { useSplitPayment } from '@/features/restaurant/lib/splitPayment';
import { CancelOrderDialog } from '@/features/restaurant/components/CancelOrderDialog';
import { mayCancelOrder } from '@/features/restaurant/lib/useCancelOrder';
import { SentItemCancelDialog } from '@/features/restaurant/components/SentItemCancelDialog';
import { ItemNotesDialog } from '@/features/restaurant/components/ItemNotesDialog';
import { LineOptionsDialog } from '@/features/restaurant/components/LineOptionsDialog';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { MergeOrdersDialog } from '@/features/restaurant/components/MergeOrdersDialog';
import { SplitOrderDialog, type SplitSelection } from '@/features/restaurant/components/SplitOrderDialog';
import { TransferTableDialog } from '@/features/restaurant/components/TransferTableDialog';
import * as restaurantApi from '@/features/restaurant/api';
import { RESTAURANT_SYNC_INTERVAL_MS } from '@/features/restaurant/lib/sync';
import type { BillOrderPayload, Kot, OrderItem, RestaurantOrder, TakeawayCheckoutDraft } from '@/features/restaurant/api';
import { kotPrintFailureMessage, printKot, type KotPrintResult } from '@/features/restaurant/lib/kotPrint';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { useCheckoutConfig } from '@/features/pos/lib/checkoutElements';
import { getVisiblePaymentMethods, getVisiblePaymentTypes } from '@/features/pos/lib/checkoutLayout';
import type { DiscountType, PaymentMethod, PaymentType } from '@/features/pos/api';
import { computeTotals } from '@/features/pos/lib/calc';
import { autoSupplyType, computeGstCartTotals } from '@/features/pos/lib/gstCalc';
import type { Product } from '@/features/products/api';
import { ApiError } from '@/lib/api-client';
import { apiErrorMessage } from '@/lib/query-error';
import { cn } from '@/lib/utils';
import { orderLocationLabel } from '@/features/restaurant/lib/tableLabel';

const KOT_STATUS_STYLES: Record<restaurantApi.KotStatus, string> = {
  pending: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  preparing: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  ready: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  served: 'bg-muted text-muted-foreground',
  cancelled: 'bg-destructive/10 text-destructive',
};

export function RestaurantOrderPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canCancelSent = user?.role === 'owner' || user?.role === 'manager';
  const [cancelWholeOrder, setCancelWholeOrder] = useState(false);
  const [cancelItem, setCancelItem] = useState<OrderItem | null>(null);
  const [noteItem, setNoteItem] = useState<OrderItem | null>(null);
  const [optionsItem, setOptionsItem] = useState<OrderItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancellingKotId, setCancellingKotId] = useState<string | null>(null);
  const kotRequest = useRef<{ orderId: string; key: string } | null>(null);
  // Same feature-toggle rules as Billing — a dine-in bill must not offer a payment type or
  // method the tenant has switched off at the counter.
  const outstandingEnabled = useFeatureFlag('payments_credit');
  const invoiceDesignerEnabled = useFeatureFlag('invoice_designer');
  const checkoutConfig = useCheckoutConfig();
  const visiblePaymentTypes = getVisiblePaymentTypes(checkoutConfig, outstandingEnabled);
  const visiblePaymentMethods = getVisiblePaymentMethods(checkoutConfig);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentType, setPaymentType] = useState<PaymentType>('paid');
  const [paymentReference, setPaymentReference] = useState('');
  // A bill left unpaid has to name who owes it and when — the sales layer refuses otherwise, and
  // without these the table page could only ever take payment in full.
  const [dueDate, setDueDate] = useState('');
  const [paidNow, setPaidNow] = useState<number | null>(null);
  const [discountType, setDiscountType] = useState<DiscountType>(null);
  const [discountValue, setDiscountValue] = useState('');
  const [tendered, setTendered] = useState('');
  const restored = useRef<string | undefined>(undefined);
  const { data: preferences } = useQuery({
    queryKey: ['business-preferences'],
    queryFn: settingsApi.getBusinessPreferences,
    refetchInterval: 30_000,
  });
  const [billOpen, setBillOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);

  // Each of these is separately enableable per tenant (see the restaurant keys in the backend
  // feature catalog), and the endpoints reject a disabled one with a 402 — so hide the button
  // rather than offering an action that is guaranteed to fail.
  const kotEnabled = useFeatureFlag('kot');
  const transferEnabled = useFeatureFlag('table_transfer');
  const mergeEnabled = useFeatureFlag('table_merge');
  const splitEnabled = useFeatureFlag('table_split');
  const splitPaymentsEnabled = useFeatureFlag('split_payments') && visiblePaymentMethods.length > 1;

  const { data: order, isLoading, error } = useQuery({
    queryKey: ['restaurant', 'order', id],
    queryFn: () => restaurantApi.getOrder(id!),
    enabled: !!id,
    // The same tab can be edited from another till (web or Android) at the same time.
    refetchInterval: RESTAURANT_SYNC_INTERVAL_MS,
  });
  const parcels = useBillParcels(preferences, order, !!order?.items.some((item) => !item.is_cancelled));
  const parcelCount = order?.status === 'billed' ? order.parcel_count ?? 0 : parcels.count;
  const parcelCharge = order?.status === 'billed' ? order.parcel_charge ?? 0 : parcels.charge;
  const cartLines = cartLinesFromOrder(order);
  const gstBill = preferences?.billing_layout === 'multi_gst' ? computeGstCartTotals(cartLines, {
    discountType, discountValue: Number(discountValue) || 0, pricesIncludeTax: !!preferences.prices_include_tax,
    supplyType: autoSupplyType(preferences.shop_state_code, null), parcelCharge,
  }) : null;
  const totals = gstBill?.totals ?? computeTotals(cartLines, discountType, Number(discountValue) || 0, null, parcelCharge);
  const payable = totals.total;
  const splitPayment = useSplitPayment(payable, visiblePaymentMethods, paymentType === 'partial');
  const usesSplitPayment = splitPaymentsEnabled && splitPayment.active && paymentType !== 'credit';
  const restoreSplit = splitPayment.restore;
  useEffect(() => {
    if (!order || restored.current === order.id) return;
    restored.current = order.id;
    const draft = order.checkout_draft;
    setPaymentMethod(draft?.method ?? 'cash');
    setPaymentType(draft?.payment_type ?? 'paid');
    setPaymentReference(draft?.payment_reference ?? '');
    setDueDate(draft?.due_date ?? '');
    setPaidNow(draft?.paid_now ?? null);
    setDiscountType(draft?.discount_type ?? null);
    setDiscountValue(draft?.discount_value ?? '');
    setTendered(draft?.amount_tendered ?? '');
    restoreSplit(draft?.split_active ?? false, draft?.split_rows ?? []);
  }, [order, restoreSplit]);
  const checkoutDraft: TakeawayCheckoutDraft = {
    method: paymentMethod, payment_type: paymentType, payment_reference: paymentReference,
    due_date: dueDate, paid_now: paidNow, discount_type: discountType, discount_value: discountValue,
    amount_tendered: tendered, split_active: splitPayment.active, split_rows: splitPayment.rows,
  };

  function refresh(updated?: RestaurantOrder) {
    if (updated) queryClient.setQueryData(['restaurant', 'order', id], updated);
    queryClient.invalidateQueries({ queryKey: ['restaurant', 'order', id] });
    queryClient.invalidateQueries({ queryKey: ['restaurant', 'layout'] });
    if ((updated ?? order)?.order_type === 'takeaway') {
      void queryClient.invalidateQueries({ queryKey: ['restaurant', 'takeaway'] });
    }
  }

  function fail(err: unknown, fallback: string) {
    toast.error(err instanceof ApiError ? err.message : fallback);
  }

  const addItem = useMutation({
    mutationFn: (product: Product) =>
      restaurantApi.addOrderItems(id!, [{ product_id: product.id, quantity: 1 }]),
    onSuccess: (updated) => refresh(updated),
    onError: (err) => fail(err, 'Could not add that item'),
  });

  const changeQuantity = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      restaurantApi.updateOrderItem(id!, itemId, { quantity }),
    onSuccess: (updated) => refresh(updated),
    onError: (err) => fail(err, 'Could not update that item'),
  });

  const removeItem = useMutation({
    mutationFn: (itemId: string) => restaurantApi.removeOrderItem(id!, itemId),
    onSuccess: (updated) => refresh(updated),
    onError: (err) => fail(err, 'Could not remove that item'),
  });

  /** Printing is deliberately *not* allowed to fail the mutation: the KOT already exists on the
   * server and shows on the kitchen screen, so a dead printer must not look like "the order was
   * never sent". It downgrades to a warning telling staff to walk the ticket over instead. */
  async function printAndRecord(kot: Kot, order: RestaurantOrder, reprint: boolean): Promise<KotPrintResult> {
    const result = await printKot(kot, order, reprint);
    // print_count means "times this ticket physically came out of a printer", so only a real
    // print bumps it — otherwise a failed reprint would read as a successful one.
    if (result.ok) await restaurantApi.markKotPrinted(kot.id).catch(() => undefined);
    // A failure is recorded rather than swallowed, so the ticket shows as unprinted on the order
    // and can be retried instead of quietly never reaching the kitchen.
    else await restaurantApi.markKotPrintFailed(kot.id, kotPrintFailureMessage(result)).catch(() => undefined);
    return result;
  }

  const setOrderCustomer = useMutation({
    mutationFn: (customerId: string | null) => restaurantApi.updateOrder(id!, { customer_id: customerId }),
    onSuccess: () => refresh(),
    onError: (err) => fail(err, 'Could not attach that customer'),
  });

  const clearOrder = useMutation({
    // Sequential: these all mutate one order, so firing them in parallel makes the last write
    // win over the others' view of it and leaves items behind.
    mutationFn: async (itemIds: string[]) => {
      for (const itemId of itemIds) await restaurantApi.removeOrderItem(id!, itemId);
    },
    onSuccess: () => refresh(),
    onError: (err) => fail(err, 'Could not clear this order'),
  });

  const sendKot = useMutation({
    mutationFn: async () => {
      if (kotRequest.current?.orderId !== id) kotRequest.current = { orderId: id!, key: crypto.randomUUID() };
      const kot = await restaurantApi.createKot(id!, { request_key: kotRequest.current!.key });
      kotRequest.current = null;
      return { kot, print: await printAndRecord(kot, order!, false) };
    },
    onSuccess: ({ kot, print }) => {
      toast.success(`${kot.kot_number} sent to the kitchen`);
      if (!print.ok) toast.warning(kotPrintFailureMessage(print));
      refresh();
    },
    onError: (err) => fail(err, 'Could not send this order to the kitchen'),
  });

  const reprintKot = useMutation({
    mutationFn: async (kot: Kot) => printAndRecord(kot, order!, true),
    onSuccess: (print) => {
      if (print.ok) toast.success('KOT reprinted');
      else toast.warning(kotPrintFailureMessage(print));
      refresh();
    },
    onError: (err) => fail(err, 'Could not reprint that KOT'),
  });

  const cancelKot = useMutation({
    mutationFn: ({ kotId, reason }: { kotId: string; reason: string }) => restaurantApi.cancelKot(kotId, reason),
    onSuccess: () => {
      toast.success('KOT cancelled');
      setCancellingKotId(null);
      setCancelReason('');
      refresh();
    },
    onError: (err) => fail(err, 'Could not cancel that KOT'),
  });

  const billOrder = useMutation({
    mutationFn: (payload: BillOrderPayload) => restaurantApi.billOrder(id!, payload),
    onSuccess: (result) => {
      toast.success(`Billed as ${result.invoice_number}`);
      setBillOpen(false);
      if (order) refresh({ ...order, status: 'billed', invoice_id: result.invoice_id, held_at: null });
      void queryClient.invalidateQueries({ queryKey: ['restaurant', 'takeaway'] });
      navigate(order?.order_type === 'takeaway' ? '/restaurant/takeaway' : '/restaurant/tables');
      if (preferences?.auto_print_after_checkout) void printInPlace({ kind: 'invoice', id: result.invoice_id });
    },
    onError: (err) => {
      fail(err, 'Could not bill this order');
      // e.g. parcel charges turned off from another device — show what the server accepts now.
      queryClient.invalidateQueries({ queryKey: ['business-preferences'] });
    },
  });

  const transferOrder = useMutation({
    mutationFn: (toTableId: string) => restaurantApi.transferOrder(id!, toTableId),
    onSuccess: (updated) => {
      toast.success(`Moved to ${orderLocationLabel(updated.table_name)}`);
      setTransferOpen(false);
      refresh(updated);
    },
    onError: (err) => fail(err, 'Could not move this order'),
  });

  const mergeOrders = useMutation({
    mutationFn: (sourceOrderIds: string[]) => restaurantApi.mergeOrders(id!, sourceOrderIds),
    onSuccess: (updated, sourceOrderIds) => {
      toast.success(`Merged ${sourceOrderIds.length} order${sourceOrderIds.length === 1 ? '' : 's'} into ${updated.order_number}`);
      setMergeOpen(false);
      // The merged-away orders and their tables are gone now, so the board and the open-order
      // list this dialog reads are both stale.
      queryClient.invalidateQueries({ queryKey: ['restaurant'] });
      refresh(updated);
    },
    onError: (err) => fail(err, 'Could not merge those orders'),
  });

  const splitOrder = useMutation({
    mutationFn: (selection: SplitSelection) => restaurantApi.splitOrder(id!, selection.items, selection.toTableId),
    onSuccess: (newOrder) => {
      toast.success(`Split into ${newOrder.order_number}`);
      setSplitOpen(false);
      queryClient.invalidateQueries({ queryKey: ['restaurant'] });
      // Land on the new bill: the reason to split is to take payment for it, and that happens on
      // the new order, not this one.
      navigate(`/restaurant/orders/${newOrder.id}`);
    },
    onError: (err) => fail(err, 'Could not split this order'),
  });

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="Couldn't load this order"
        description={apiErrorMessage(error, 'Something went wrong loading the order.')}
      />
    );
  }

  const isOpen = order.status === 'open';
  // What the guest pays: the order's own total plus parcels (untaxed — sales/service.py).
  const unsent = order.items.reduce((sum, item) => sum + Math.max(0, item.quantity - item.sent_quantity), 0);
  // The same mapping Billing uses in table mode, so both screens render one order identically.
  function itemFor(productId: string) {
    return orderItemForProduct(order, productId);
  }

  /** Use the same configured printer as the counter for dine-in order bills. */
  async function printOrderBill(current: RestaurantOrder) {
    const snapshot = buildProvisionalBillSnapshot({
      lines: cartLinesFromOrder(current),
      totals,
      gstBill: gstBill?.bill,
      customerName: current.customer_name ?? '',
      customerPhone: current.customer_phone ?? '',
      discountType,
      discountValue: Number(discountValue) || 0,
      taxPercentage: 0,
      reference: current.order_number,
      parcelCount,
    });
    await printInPlace({ kind: 'bill', snapshot });
  }

  const activeKots = order.kots.filter((k) => k.status !== 'cancelled');

  return (
    <div className="flex flex-col gap-3 md:h-full md:overflow-hidden">
      {isOpen && order.order_type === 'takeaway' && order.items.some((item) => !item.is_cancelled) && (
        <TakeawayLeaveDialog order={order} checkoutDraft={checkoutDraft} busy={parcels.pending || addItem.isPending} />
      )}
      {cancelWholeOrder && <CancelOrderDialog order={order} onClose={() => setCancelWholeOrder(false)} onCancelled={(updated) => {
        refresh(updated);
        setCancelWholeOrder(false);
        toast.success('Order cancelled');
        navigate(order.order_type === 'takeaway' ? '/restaurant/takeaway' : '/restaurant/tables', { replace: true });
      }} />}
      {cancelItem && <SentItemCancelDialog order={order} item={cancelItem} onClose={() => setCancelItem(null)} onSaved={(updated, tickets) => {
        refresh(updated);
        void (async () => {
          for (const ticket of tickets) {
            const printed = await printAndRecord(ticket, updated, false);
            if (!printed.ok) toast.warning(kotPrintFailureMessage(printed));
          }
          refresh();
        })();
      }} />}
      {noteItem && <ItemNotesDialog orderId={order.id} item={noteItem} onClose={() => setNoteItem(null)} onSaved={(updated) => {
        refresh(updated);
        setNoteItem(null);
      }} />}
      {optionsItem && <LineOptionsDialog orderId={order.id} item={optionsItem} onClose={() => setOptionsItem(null)} onSaved={(updated: RestaurantOrder) => { refresh(updated); setOptionsItem(null); }} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            {orderLocationLabel(order.table_name)}
            <Badge variant="secondary">{order.order_number}</Badge>
            {!isOpen && <Badge variant="outline">{order.status}</Badge>}
          </h1>
          <p className="text-sm text-muted-foreground">
            {cartLines.length} item{cartLines.length === 1 ? '' : 's'} · Total{' '}
            {payable.toFixed(2)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isOpen && <WaiterAssignment orderId={order.id} waiterId={order.waiter_id} />}
          <Button variant="outline" onClick={() => navigate(order.order_type === 'takeaway' ? '/restaurant/takeaway' : '/restaurant/tables')}>
            {order.order_type === 'takeaway' ? 'Back to takeaway' : 'Back to tables'}
          </Button>
        </div>
      </div>

      {/* Same three columns, proportions and components as Billing: this screen is another way
          into the same order, so it should not look or behave like a different product. */}
      <div className="grid min-h-0 grid-cols-1 gap-3 md:flex-1 md:grid-cols-2 md:overflow-hidden lg:grid-cols-[2.78fr_5fr_2.9fr]">
        <Card className="min-h-0 p-2">
          <ProductSearchPanel onAdd={(product) => addItem.mutate(product)} />
        </Card>

        <Card className="flex min-h-0 flex-col gap-1 p-2">
          {unsent > 0 && (
            <Badge variant="outline" className="ml-1 w-fit shrink-0">{unsent} not yet sent</Badge>
          )}
          {/* Billing's own cart, not a lookalike: one component means the two screens cannot
              drift apart, and a fix to either lands on both. */}
          <CartPanel
            onEditOrderItem={isOpen ? setOptionsItem : undefined}
            onEditKitchenNotes={isOpen ? setNoteItem : undefined}
            onCancelOrder={mayCancelOrder(order, canCancelSent) ? () => setCancelWholeOrder(true) : undefined}
            onCancelSent={isOpen && canCancelSent ? setCancelItem : undefined}
            lines={cartLines}
            onQuantityChange={(productId, quantity) => {
              const item = itemFor(productId);
              if (!item) return;
              if (quantity < item.sent_quantity && canCancelSent) setCancelItem(item);
              else if (quantity <= 0) removeItem.mutate(item.id);
              else changeQuantity.mutate({ itemId: item.id, quantity });
            }}
            onPriceChange={() => undefined}
            onRemove={(productId) => {
              const item = itemFor(productId);
              if (item?.sent_quantity && canCancelSent) setCancelItem(item);
              else if (item) removeItem.mutate(item.id);
            }}
            onClear={() => clearOrder.mutate(order.items.filter((i) => !i.is_cancelled && !i.sent_quantity).map((i) => i.id))}
            canOverridePrice={false}
          />
        </Card>

        <div className="min-h-0 space-y-3 overflow-y-auto scrollbar-thin">
          <Card className="space-y-2 p-4">
            <div>
              <p className="text-sm font-semibold">
                {orderLocationLabel(order.table_name)}
              </p>
              <p className="text-xs text-muted-foreground">{order.order_number}</p>
            </div>
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Customer</span>
              <span>{order.customer_name || 'Walk-in Customer'}</span>
            </div>
          </Card>

          <Card className="space-y-3 p-4">
            <div className="space-y-1 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span>{totals.subtotal.toFixed(2)}</span>
              </div>
              {totals.discountAmount > 0 && <div className="flex justify-between text-muted-foreground"><span>Discount</span><span>−{totals.discountAmount.toFixed(2)}</span></div>}
              <div className="flex justify-between text-muted-foreground">
                <span>Tax</span>
                <span>{totals.taxAmount.toFixed(2)}</span>
              </div>
              {parcelCharge > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Parcel charges ({parcelCount})</span>
                  <span>{parcelCharge.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between border-t pt-1 text-base font-semibold">
                <span>Total</span>
                <span>{payable.toFixed(2)}</span>
              </div>
            </div>

            {isOpen && (
              <div className="space-y-2">
                {parcels.control && <ParcelChargeInput {...parcels.control} />}
                {order.order_type === 'takeaway' && <div className="flex items-center gap-2">
                  <select aria-label="Discount type" className="h-9 rounded border bg-background px-2 text-sm" value={discountType ?? ''} onChange={(event) => setDiscountType((event.target.value || null) as DiscountType)}>
                    <option value="">No discount</option><option value="flat">Flat discount</option><option value="percent">Percentage discount</option>
                  </select>
                  {discountType && <Input aria-label="Discount value" type="number" min={0} value={discountValue} onChange={(event) => setDiscountValue(event.target.value)} />}
                </div>}
                {/* Billing's own payment control, so a dine-in bill is taken exactly the way a
                    counter sale is — same visuals, same feature toggles, same rules. */}
                <PaymentMethodSelector
                  method={paymentMethod}
                  onMethodChange={setPaymentMethod}
                  visiblePaymentMethods={visiblePaymentMethods}
                  paymentType={paymentType}
                  onPaymentTypeChange={setPaymentType}
                  visiblePaymentTypes={visiblePaymentTypes}
                  showPaymentType={outstandingEnabled}
                  paymentReference={paymentReference}
                  onPaymentReferenceChange={setPaymentReference}
                  showPaymentReference={checkoutConfig.payment_reference && !usesSplitPayment}
                  amountTendered={tendered ? Number(tendered) : null}
                  onAmountTenderedChange={(amount) => setTendered(amount == null ? '' : String(amount))}
                  showAmountTendered={order.order_type === 'takeaway' && !usesSplitPayment && checkoutConfig.amount_tendered}
                  showChangeDue={order.order_type === 'takeaway' && !usesSplitPayment && checkoutConfig.change_due}
                  paidNow={paidNow}
                  onPaidNowChange={setPaidNow}
                  dueDate={dueDate}
                  onDueDateChange={setDueDate}
                  total={payable}
                />
                {splitPaymentsEnabled && paymentType !== 'credit' && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={usesSplitPayment} onChange={splitPayment.toggle} /> Split payment
                  </label>
                )}
                {usesSplitPayment && <SplitPaymentFields split={splitPayment} methods={visiblePaymentMethods} />}

                {paymentType !== 'paid' && (
                  <div className="space-y-1">
                    <CustomerPicker
                      customerId={order.customer_id}
                      onSelect={(customer) => setOrderCustomer.mutate(customer?.id ?? null)}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      An unpaid bill is collected later, so it has to be attached to a customer.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  {invoiceDesignerEnabled && checkoutConfig.print_order_bill && (
                    <Button variant="outline" className="text-xs" onClick={() => printOrderBill(order)}>
                      <Printer className="size-4" />
                      Print Order Bill
                    </Button>
                  )}
                  {kotEnabled && checkoutConfig.print_kot && (
                    <Button
                      variant="outline"
                      className="text-xs"
                      disabled={unsent === 0 || sendKot.isPending}
                      onClick={() => sendKot.mutate()}
                      title={unsent === 0 ? 'Everything has already gone to the kitchen' : undefined}
                    >
                      {sendKot.isPending ? <Loader2 className="size-4 animate-spin" /> : <ChefHat className="size-4" />}
                      Print Kitchen KOT
                    </Button>
                  )}
                </div>

                <Button
                  className="w-full"
                  disabled={cartLines.length === 0 || billOrder.isPending || parcels.pending || (usesSplitPayment && !splitPayment.valid)}
                  onClick={() =>
                    billOrder.mutate({
                      payment_method: paymentMethod,
                      payment_reference:
                        !usesSplitPayment && paymentMethod !== 'cash' && paymentType !== 'credit'
                          ? paymentReference.trim() || null
                          : null,
                      mark_paid: paymentType === 'paid',
                      discount_type: discountType,
                      discount_value: Number(discountValue) || 0,
                      expected_total: payable,
                      ...(paymentType === 'partial' && !usesSplitPayment ? { paid_now: paidNow ?? 0 } : {}),
                      amount_tendered: !usesSplitPayment && paymentMethod === 'cash' && Number(tendered) > 0 ? Number(tendered) : null,
                      due_date: paymentType !== 'paid' ? dueDate || null : null,
                      ...(usesSplitPayment ? { payment_legs: splitPayment.legs } : {}),
                      ...parcels.checkout,
                    })
                  }
                >
                  {billOrder.isPending ? <Loader2 className="size-4 animate-spin" /> : <Receipt className="size-4" />}
                  Checkout · {payable.toFixed(2)}
                </Button>

                {transferEnabled && (
                  <Button className="w-full" variant="ghost" onClick={() => setTransferOpen(true)}>
                    <ArrowLeftRight className="size-4" />
                    Move to another table
                  </Button>
                )}
                {(mergeEnabled || splitEnabled) && (
                  <div className={cn('grid gap-2', mergeEnabled && splitEnabled ? 'grid-cols-2' : 'grid-cols-1')}>
                    {mergeEnabled && (
                      <Button variant="ghost" onClick={() => setMergeOpen(true)}>
                        <Merge className="size-4" />
                        Merge
                      </Button>
                    )}
                    {splitEnabled && (
                      <Button variant="ghost" disabled={cartLines.length === 0} onClick={() => setSplitOpen(true)}>
                        <Split className="size-4" />
                        Split
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* The whole kitchen-ticket panel is meaningless without the KOT module. */}
          {kotEnabled && (
            <Card className="p-4">
              <p className="mb-2 text-sm font-medium">Kitchen tickets</p>
              {isOpen && canCancelSent && order.items.filter((item) => !item.is_cancelled && item.sent_quantity > 0).map((item) => (
                <div key={item.id} className="mb-2 flex items-center justify-between gap-2 text-xs">
                  <span>{item.product_name} · {item.sent_quantity} sent</span>
                  <Button variant="outline" size="sm" onClick={() => setCancelItem(item)}>Cancel item</Button>
                </div>
              ))}
              {activeKots.length === 0 && order.kots.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">Nothing sent to the kitchen yet.</p>
              ) : (
                <div className="space-y-2">
                  {order.kots.map((kot) => (
                    <div key={kot.id} className="rounded-md border p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{kot.parent_kot_id ? 'Cancellation · ' : ''}{kot.kot_number}</span>
                        <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', KOT_STATUS_STYLES[kot.status])}>
                          {restaurantApi.KOT_STATUS_LABELS[kot.status]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {kot.items.map((i) => `${i.quantity} × ${i.product_name}`).join(', ')}
                      </p>
                      {kot.print_status === 'failed' && kot.status !== 'cancelled' && (
                      <div className="mt-1 rounded-md border border-destructive/40 bg-destructive/5 p-2">
                        <p className="text-[11px] text-destructive">
                          ⚠ {kot.last_print_error ?? 'This ticket did not print.'}
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-1 h-7 text-[11px]"
                          disabled={reprintKot.isPending}
                          onClick={() => reprintKot.mutate(kot)}
                        >
                          Retry print
                        </Button>
                      </div>
                    )}
                    {kot.cancel_reason && (
                        <p className="mt-0.5 text-[11px] italic text-destructive">Cancelled: {kot.cancel_reason}</p>
                      )}
                      {kot.status !== 'cancelled' && (
                        <div className="mt-1.5 flex gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => reprintKot.mutate(kot)}
                          >
                            <Printer className="size-3" />
                            Reprint{kot.print_count > 0 ? ` (${kot.print_count})` : ''}
                          </Button>
                          {!kot.parent_kot_id && kot.status !== 'served' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-destructive"
                              onClick={() => setCancellingKotId(cancellingKotId === kot.id ? null : kot.id)}
                            >
                              Cancel
                            </Button>
                          )}
                        </div>
                      )}
                      {cancellingKotId === kot.id && (
                        <div className="mt-2 space-y-1.5">
                          {/* A reason is required: cancelling means food may already be cooking, so
                              the trail for why it was pulled matters. */}
                          <Input
                            placeholder="Reason for cancelling…"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            className="h-8 text-xs"
                          />
                          <Button
                            size="sm"
                            variant="destructive"
                            className="h-7 w-full text-xs"
                            disabled={!cancelReason.trim() || cancelKot.isPending}
                            onClick={() => cancelKot.mutate({ kotId: kot.id, reason: cancelReason.trim() })}
                          >
                            Confirm cancellation
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>

      {/* Mounted only while open so each dialog starts empty every time. A dialog kept mounted
          keeps whatever was picked last time, which after a move or a merge means offering a
          table or an order that is no longer free. */}
      {billOpen && (
        <BillOrderDialog
          order={order}
          open
          onOpenChange={setBillOpen}
          isPending={billOrder.isPending}
          onConfirm={(payload) => billOrder.mutate({ ...payload, ...parcels.checkout })}
        />
      )}
      {transferOpen && (
        <TransferTableDialog
          currentTableId={order.table_id}
          open
          onOpenChange={setTransferOpen}
          isPending={transferOrder.isPending}
          onConfirm={(tableId) => transferOrder.mutate(tableId)}
        />
      )}
      {mergeOpen && (
        <MergeOrdersDialog
          order={order}
          open
          onOpenChange={setMergeOpen}
          isPending={mergeOrders.isPending}
          onConfirm={(sourceOrderIds) => mergeOrders.mutate(sourceOrderIds)}
        />
      )}
      {splitOpen && (
        <SplitOrderDialog
          order={order}
          open
          onOpenChange={setSplitOpen}
          isPending={splitOrder.isPending}
          onConfirm={(selection) => splitOrder.mutate(selection)}
        />
      )}
    </div>
  );
}
