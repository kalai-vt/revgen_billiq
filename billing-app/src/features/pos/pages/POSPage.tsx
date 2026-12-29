import { modifierPayload } from '@/features/pos/lib/pricing';
import { useAvailableLineOptions } from '@/features/restaurant/lib/useModifierCatalog';
import { useBillParcels } from '@/features/pos/hooks/useBillParcels';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PackageOpen, ShoppingBag } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CartPanel } from '@/features/pos/components/CartPanel';
import { CheckoutPanel } from '@/features/pos/components/CheckoutPanel';
import { HeldBillsDialog } from '@/features/pos/components/HeldBillsDialog';
import { InvoiceSuccessDialog } from '@/features/pos/components/InvoiceSuccessDialog';
import { ProductSearchPanel } from '@/features/pos/components/ProductSearchPanel';
import { PageHeaderAction } from '@/components/layout/pageActions';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useOrderCart } from '@/features/pos/hooks/useOrderCart';
import { useActiveOrderCounts } from '@/features/pos/hooks/useActiveOrderCounts';
import type { CartLine } from '@/features/pos/hooks/useCart';
import { useCartStore } from '@/features/pos/store/cartStore';
import { useCreateInvoice } from '@/features/pos/hooks/useCreateInvoice';
import { useKeyboardShortcuts } from '@/features/pos/hooks/useKeyboardShortcuts';
import { computeTotals } from '@/features/pos/lib/calc';
import { autoSupplyType, computeGstCartTotals, customerStateCode } from '@/features/pos/lib/gstCalc';
import { useCheckoutConfig } from '@/features/pos/lib/checkoutElements';
import { computeCheckoutGridColumns, getVisiblePaymentMethods, getVisiblePaymentTypes } from '@/features/pos/lib/checkoutLayout';
import { buildProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';
import * as posApi from '@/features/pos/api';
import * as settingsApi from '@/features/settings/api';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import type { Customer } from '@/features/customers/api';
import type { DiscountType, HeldBill, Invoice, PaymentMethod, PaymentType, SupplyType } from '@/features/pos/api';
import * as restaurantApi from '@/features/restaurant/api';
import { kotPrintFailureMessage, printKot as printKotTicket } from '@/features/restaurant/lib/kotPrint';
import { NO_TABLE } from '@/features/pos/components/TableSelector';
import { ChangeTableDialog } from '@/features/pos/components/ChangeTableDialog';
import { ApiError } from '@/lib/api-client';
import { apiErrorMessage } from '@/lib/query-error';
import { printInPlace } from '@/lib/printing/printInPlace';
import { orderLocationLabel } from '@/features/restaurant/lib/tableLabel';
import { CancelOrderDialog } from '@/features/restaurant/components/CancelOrderDialog';
import { SentItemCancelDialog } from '@/features/restaurant/components/SentItemCancelDialog';
import { ItemNotesDialog } from '@/features/restaurant/components/ItemNotesDialog';
import { LineOptionsDialog } from '@/features/restaurant/components/LineOptionsDialog';
import { SplitPaymentFields } from '@/features/restaurant/components/SplitPaymentFields';
import { useSplitPayment } from '@/features/restaurant/lib/splitPayment';
import type { ModifierSnapshot, OrderItem, RestaurantOrder } from '@/features/restaurant/api';

/** The billing screen. Which one — Simple or Multiple GST — is the shop's billing_layout, set by
 * RevGenIQ admins, so nothing is drawn until the shop's preferences have loaded: a till must never
 * show one layout and then swap to the other, or show both. */
export function POSPage() {
  const { data: preferences, isError, refetch, isFetching } = useQuery({
    queryKey: ['business-preferences'],
    queryFn: settingsApi.getBusinessPreferences,
    refetchInterval: 30_000,
  });
  if (!preferences) {
    return isError ? (
      <Card className="mx-auto mt-10 flex max-w-sm flex-col items-center gap-3 p-6 text-center text-sm">
        <p>Couldn't load this shop's billing settings, so the billing screen can't open yet.</p>
        <Button size="sm" disabled={isFetching} onClick={() => refetch()}>
          {isFetching ? 'Retrying…' : 'Try again'}
        </Button>
      </Card>
    ) : (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground" role="status">
        Loading billing…
      </div>
    );
  }
  return <BillingScreen preferences={preferences} />;
}

function BillingScreen({ preferences }: { preferences: settingsApi.BusinessPreferences }) {
  const isGst = preferences.billing_layout === 'multi_gst';
  const [tableId, setTableId] = useState<string>(NO_TABLE);
  const [pendingTableChange, setPendingTableChange] = useState<string | null>(null);
  const cart = useOrderCart(tableId);
  const [noteItem, setNoteItem] = useState<OrderItem | null>(null);
  const [optionsItem, setOptionsItem] = useState<OrderItem | null>(null);
  const [counterOptionsId, setCounterOptionsId] = useState<string | null>(null);
  const counterOptions = !cart.isTableMode ? cart.lines.find((line) => line.product.id === counterOptionsId) : undefined;
  const hasLineOptions = useAvailableLineOptions();
  const { canOverridePrice, user } = useAuth();
  const canCancelSent = user?.role === 'owner' || user?.role === 'manager';
  const [cancelItem, setCancelItem] = useState<OrderItem | null>(null);
  const [cancelTableOrder, setCancelTableOrder] = useState(false);
  const outstandingEnabled = useFeatureFlag('payments_credit');
  const takeawayEnabled = useFeatureFlag('restaurant');
  const checkoutConfig = useCheckoutConfig();
  const { heldCount, takeawayCount } = useActiveOrderCounts(true, takeawayEnabled);
  const heldDetail = `${heldCount} pending ${heldCount === 1 ? 'bill' : 'bills'}`;
  const takeawayDetail = `${takeawayCount} open ${takeawayCount === 1 ? 'order' : 'orders'}`;

  const [discountType, setDiscountType] = useState<DiscountType>(null);
  const [discountValue, setDiscountValue] = useState(0);
  // null = auto (each line taxed at its own product's tax_rate_percent, see computeTotals) — the
  // default. Set once the cashier types into the Tax % field, overriding every line to that rate.
  const [taxOverride, setTaxOverride] = useState<number | null>(null);
  // Multiple GST only. null = automatic: CGST + SGST unless the picked customer is in another
  // state. Set when the cashier picks a tax type for this bill.
  const [supplyOverride, setSupplyOverride] = useState<SupplyType | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentType, setPaymentType] = useState<PaymentType>('paid');
  const [amountTendered, setAmountTendered] = useState<number | null>(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [paidNow, setPaidNow] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] = useState<Invoice | null>(null);
  const [heldBillsOpen, setHeldBillsOpen] = useState(false);
  const resumedHeldBillId = useCartStore((state) => state.heldBillId);
  // One id per checkout attempt, sent as InvoiceCreate.idempotency_key so a retried/duplicated
  // request can't create two invoices — see useCreateInvoice/handleCheckout. Regenerated only
  // once an attempt actually succeeds or the cart is cleared, never on every render/retry.
  const idempotencyKeyRef = useRef(crypto.randomUUID());

  const createInvoice = useCreateInvoice();

  /** Fires the cart at the kitchen without billing it — the dine-in "order now, pay later" step.
   * Creates (or appends to) the table's open order and sends a KOT for whatever isn't yet sent,
   * so the cart on screen and the tab on the table stay one and the same order. */
  const printKot = useMutation({
    mutationFn: async () => {
      // The cart is already this table's order — firing a KOT never creates another one.
      const order = cart.order ?? (await restaurantApi.openTableOrder(tableId, []));
      const kot = await restaurantApi.createKot(order.id, {});
      return { order, kot, print: await printKotTicket(kot, order, false) };
    },
    onSuccess: ({ kot, print }) => {
      toast.success(`${kot.kot_number} sent to the kitchen`);
      if (!print.ok) toast.warning(kotPrintFailureMessage(print));
      queryClient.invalidateQueries({ queryKey: ['restaurant'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not send this to the kitchen'),
  });
  const queryClient = useQueryClient();
  const parcels = useBillParcels(preferences, cart.order, cart.lines.length > 0);
  const parcelCount = parcels.count;
  const autoSupply = autoSupplyType(preferences.shop_state_code, customerStateCode(selectedCustomer));
  const gstCart = isGst
    ? computeGstCartTotals(cart.lines, {
        discountType,
        discountValue,
        pricesIncludeTax: !!preferences.prices_include_tax,
        supplyType: supplyOverride ?? autoSupply,
        parcelCharge: parcels.charge,
      })
    : null;
  const totals =
    gstCart?.totals ??
    computeTotals(cart.lines, discountType, discountValue, taxOverride, parcels.charge);
  const splitMethods = getVisiblePaymentMethods(checkoutConfig);
  const splitEnabled = useFeatureFlag('split_payments') && splitMethods.length > 1 && paymentType !== 'credit';
  const splitPayment = useSplitPayment(totals.total, splitMethods, paymentType === 'partial');
  const splitActive = splitEnabled && splitPayment.active;
  // A Multiple GST bill never takes a bill-wide tax % (the server refuses one); each product's own
  // rate applies.
  const billTaxPercentage = isGst ? null : taxOverride;

  // Seed defaults from business preferences once, on first load — a fresh cart with no
  // interaction yet. Tax itself isn't seeded here: it now defaults to each product's own
  // tax_rate_percent (see computeTotals), not the tenant's default_tax_percent setting.
  useEffect(() => {
    if (cart.lines.length === 0 && discountType === null) {
      setPaymentMethod(preferences.default_payment_method);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferences]);

  // Outstanding module gates Partial/Credit sales entirely — if it's off (or gets turned off
  // mid-sale), always fall back to a fully-paid checkout.
  useEffect(() => {
    if (!outstandingEnabled && paymentType !== 'paid') {
      setPaymentType('paid');
    }
  }, [outstandingEnabled, paymentType]);

  // If the tenant's Checkout Elements settings hide the currently-selected payment type/method
  // (or the Outstanding module gets disabled out from under a mid-selection), fall back to the
  // first one still visible — hiding a UI option must never leave the sale in an unselectable
  // state. Business logic itself (what create_invoice accepts) is unaffected either way.
  useEffect(() => {
    const visibleTypes = getVisiblePaymentTypes(checkoutConfig, outstandingEnabled);
    if (visibleTypes.length > 0 && !visibleTypes.includes(paymentType)) {
      setPaymentType(visibleTypes[0]);
    }
  }, [checkoutConfig, outstandingEnabled, paymentType]);

  useEffect(() => {
    const visibleMethods = getVisiblePaymentMethods(checkoutConfig);
    if (visibleMethods.length > 0 && !visibleMethods.includes(paymentMethod)) {
      setPaymentMethod(visibleMethods[0]);
    }
  }, [checkoutConfig, paymentMethod]);

  function handleCustomerSelect(customer: Customer | null) {
    setCustomerId(customer?.id ?? null);
    setSelectedCustomer(customer);
    if (customer) {
      setCustomerName(customer.name);
      setCustomerPhone(customer.mobile ?? '');
      if (customer.credit_days && !dueDate) {
        const due = new Date();
        due.setDate(due.getDate() + customer.credit_days);
        setDueDate(due.toISOString().slice(0, 10));
      }
    }
  }

  const holdMutation = useMutation({
    mutationFn: () =>
      posApi.holdBill({
        parcel_count: parcelCount,
        customer_name: customerName || null,
        customer_phone: customerPhone || null,
        lines: cart.lines.map((line) => ({
          product_id: line.product.id,
          quantity: line.quantity,
          unit_price: line.overridePrice,
          ...modifierPayload(line.modifierSnapshot),
        })),
        discount_type: discountType,
        discount_value: discountValue,
        tax_percentage: billTaxPercentage,
        payment_method: paymentMethod,
      }, resumedHeldBillId),
    onSuccess: () => {
      toast.success('Bill held');
      queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      resetForNewSale();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Something went wrong'),
  });

  /** Switching tables with a cart in hand is ambiguous — the items might belong to the guests who
   * just moved, or to the table they came from. Silently carrying them either way loses somebody's
   * order, so the choice goes to the cashier.
   *
   * Moving keeps the same order (and its number and kitchen tickets) and only reassigns the
   * table, which is the existing transfer path — not a copy into a new order. */
  function handleTableChange(nextTableId: string) {
    const leavingATabBehind = cart.isTableMode && cart.lines.length > 0 && nextTableId !== tableId;
    if (leavingATabBehind) {
      setPendingTableChange(nextTableId);
      return;
    }

    // Picking a table with a counter cart already rung up must carry those items onto the table,
    // not drop them. The cart becomes a view over the table's order the moment the table is set,
    // so anything not pushed across first would silently vanish in front of the cashier — and
    // this is the ordinary way an order starts: ring it up, then say which table it's for.
    if (!cart.isTableMode && nextTableId !== NO_TABLE && cart.lines.length > 0) {
      moveCartToTable.mutate({ tableId: nextTableId, lines: cart.lines });
      return;
    }
    setTableId(nextTableId);
  }

  const moveCartToTable = useMutation({
    mutationFn: ({ tableId: toTableId, lines }: { tableId: string; lines: CartLine[] }) =>
      restaurantApi.openTableOrder(
        toTableId,
        lines.map((line) => ({
          product_id: line.product.id,
          quantity: line.quantity,
          unit_price: line.overridePrice ?? undefined,
          ...modifierPayload(line.modifierSnapshot),
        })),
        resumedHeldBillId,
      ),
    onSuccess: (order, variables) => {
      // Only now is it safe to empty the local cart: the items are on the server order the cart
      // is about to start reading from.
      cart.clear();
      setTableId(variables.tableId);
      queryClient.invalidateQueries({ queryKey: ['restaurant'] });
      if (resumedHeldBillId) void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      toast.success(`Order moved to ${orderLocationLabel(order.table_name)}`);
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not put this cart on that table')),
  });

  const moveOrderToTable = useMutation({
    mutationFn: (toTableId: string) => restaurantApi.transferOrder(cart.order!.id, toTableId),
    onSuccess: (updated) => {
      toast.success(`Order moved to ${orderLocationLabel(updated.table_name)}`);
      setTableId(updated.table_id ?? NO_TABLE);
      setPendingTableChange(null);
      queryClient.invalidateQueries({ queryKey: ['restaurant'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not move that order')),
  });

  function resumeHeldBill(heldBill: HeldBill) {
    // A held bill is a counter sale with no table behind it, so resuming one leaves table mode
    // rather than trying to graft a local cart onto somebody's tab.
    setTableId(NO_TABLE);
    useCartStore.getState().setLines(
      heldBill.lines.map((line) => ({
        product: line.product,
        quantity: line.quantity,
        overridePrice: line.unit_price,
        modifierSnapshot: line.modifier_snapshot,
      })),
      heldBill.id,
    );
    parcels.setCounterCount(preferences.parcel_charge_enabled ? heldBill.parcel_count ?? 0 : 0);
    setDiscountType(heldBill.discount_type);
    setDiscountValue(heldBill.discount_value);
    // The held bill stored a concrete snapshot (the effective rate at hold-time, whether that
    // came from auto or a manual override) — treat it as a fixed override on resume, the same
    // way discount_value is resumed as-is rather than recomputed. A Multiple GST till has no
    // bill-wide rate at all (a bill held before the shop moved to it may still carry one).
    setTaxOverride(isGst ? null : heldBill.tax_percentage);
    setPaymentMethod(heldBill.payment_method);
    setCustomerName(heldBill.customer_name ?? '');
    setCustomerPhone(heldBill.customer_phone ?? '');
    setHeldBillsOpen(false);
    idempotencyKeyRef.current = crypto.randomUUID();
  }

  const discardBill = useMutation({
    mutationFn: async () => {
      if (resumedHeldBillId) await posApi.deleteHeldBill(resumedHeldBillId);
    },
    onSuccess: () => {
      resetForNewSale();
      void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not discard this bill')),
  });

  function handleDiscountChange(type: DiscountType, value: number) {
    setDiscountType(type);
    setDiscountValue(value);
  }

  // Preview a cart snapshot without creating an invoice or changing stock.
  async function handlePrintOrderBill() {
    const snapshot = buildProvisionalBillSnapshot({
      lines: cart.lines,
      totals,
      customerName,
      customerPhone,
      discountType,
      discountValue,
      taxPercentage: taxOverride ?? totals.effectiveTaxPercentage,
      parcelCount,
      gstBill: gstCart?.bill ?? null,
    });
    await printInPlace({ kind: 'bill', snapshot });
  }

  function resetForNewSale() {
    cart.clear();
    splitPayment.restore(false, []);
    setDiscountType(null);
    setDiscountValue(0);
    setTaxOverride(null);
    setSupplyOverride(null);
    parcels.setCounterCount(0);
    setPaymentMethod(preferences.default_payment_method ?? 'cash');
    setPaymentType('paid');
    setAmountTendered(null);
    setPaymentReference('');
    setTableId(NO_TABLE);
    setPaidNow(null);
    setDueDate('');
    setCustomerId(null);
    setSelectedCustomer(null);
    setCustomerName('');
    setCustomerPhone('');
    setError(null);
    setCompletedInvoice(null);
    idempotencyKeyRef.current = crypto.randomUUID();
  }

  async function handleCheckout() {
    if (parcels.pending || (splitActive && !splitPayment.valid)) return;
    setError(null);
    const paymentReferenceValue = !splitActive && paymentMethod !== 'cash' && paymentType !== 'credit' ? paymentReference.trim() || null : null;
    const amountTenderedValue = !splitActive && paymentType === 'paid' && paymentMethod === 'cash' ? amountTendered : null;
    const paymentLegs = splitActive ? { payment_legs: splitPayment.legs } : {};
    try {
      // A table turns this into a dine-in sale: it has to go through the restaurant path so a
      // real order exists, the table's status is synced, and table-wise reporting sees it. The
      // resulting Invoice is identical either way — bill_order reuses the same sales service.
      if (cart.order) {
        // The cart *is* this table's order, so checkout bills that order rather than creating a
        // second one — the same call the Tables screen makes, so both routes share one checkout
        // path and one invoice.
        const billed = await restaurantApi.billOrder(cart.order.id, {
          payment_method: paymentMethod,
          payment_reference: paymentReferenceValue,
          amount_tendered: amountTenderedValue,
          ...paymentLegs,
          discount_type: discountType,
          discount_value: discountValue,
          tax_percentage: billTaxPercentage,
          ...(isGst && supplyOverride ? { supply_type: supplyOverride } : {}),
          ...parcels.checkout,
          mark_paid: paymentType === 'paid',
          ...(paymentType === 'partial' && !splitActive ? { paid_now: paidNow ?? 0 } : {}),
          due_date: paymentType !== 'paid' ? dueDate || null : null,
          expected_total: totals.total,
          client_reference_id: idempotencyKeyRef.current,
        });
        const full = await posApi.getInvoice(billed.invoice_id);
        setCompletedInvoice(full);
        queryClient.invalidateQueries({ queryKey: ['restaurant'] });
        return;
      }

      const invoice = await createInvoice.mutateAsync({
        ...(resumedHeldBillId && { held_bill_id: resumedHeldBillId }),
        customer_id: customerId,
        customer_name: customerName || null,
        customer_phone: customerPhone || null,
        lines: cart.lines.map((line) => ({
          product_id: line.product.id,
          quantity: line.quantity,
          unit_price: line.overridePrice,
          ...modifierPayload(line.modifierSnapshot),
        })),
        discount_type: discountType,
        discount_value: discountValue,
        tax_percentage: billTaxPercentage,
        // Only the cashier's own choice is sent; otherwise the server decides from the states,
        // the same way this screen's preview did.
        ...(isGst && supplyOverride ? { supply_type: supplyOverride } : {}),
        ...parcels.checkout,
        payment_method: paymentMethod,
        // Cash has no transaction id, and a credit sale hasn't been paid yet — don't carry over a
        // reference typed before the cashier switched method or payment type.
        payment_reference: paymentReferenceValue,
        amount_tendered: amountTenderedValue,
        ...paymentLegs,
        payment_type: paymentType,
        paid_now: paymentType === 'partial' ? (paidNow ?? 0) : paymentType === 'credit' ? 0 : undefined,
        due_date: paymentType !== 'paid' ? dueDate || null : null,
        idempotency_key: idempotencyKeyRef.current,
      });
      parcels.setCounterCount(0);
      setCompletedInvoice(invoice);
      if (resumedHeldBillId) {
        void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
      // The shop's settings may have changed under this till (parcel charges turned off, say) —
      // refetch so the screen matches what the server will accept on the retry.
      queryClient.invalidateQueries({ queryKey: ['business-preferences'] });
    }
  }

  const requiresCustomer = outstandingEnabled && paymentType !== 'paid';
  // Amount tendered is a cashier balance/change aid only — never a requirement to check out (see
  // CheckoutPanel.tsx's own canCheckout, which this mirrors for the keyboard shortcut).
  const canCheckout =
    cart.lines.length > 0 &&
    !createInvoice.isPending && !parcels.pending &&
    !completedInvoice &&
    !heldBillsOpen &&
    (!splitActive || splitPayment.valid) &&
    (!requiresCustomer || (!!customerId && !!dueDate));
  useKeyboardShortcuts({ onCheckout: handleCheckout, canCheckout });

  // Checkout's column narrows (and Cart's widens to absorb the difference) with how many
  // optional element groups are actually showing — see checkoutLayout.ts. Set as a CSS custom
  // property rather than the class itself so the grid-cols-1 mobile layout is untouched; only the
  // md: breakpoint's grid-template-columns reads it.
  const checkoutGridColumns = computeCheckoutGridColumns(checkoutConfig, outstandingEnabled);

  return (
    <div className="flex flex-col gap-3 md:h-full md:overflow-hidden">
      {counterOptions && <LineOptionsDialog
        productId={counterOptions.product.id}
        productName={counterOptions.product.name}
        snapshot={counterOptions.modifierSnapshot}
        onClose={() => setCounterOptionsId(null)}
        onSaved={(snapshot: ModifierSnapshot) => {
          useCartStore.getState().setModifiers(counterOptions.product.id, snapshot);
          setCounterOptionsId(null);
        }}
      />}
      {cart.order && cancelTableOrder && <CancelOrderDialog order={cart.order} onClose={() => setCancelTableOrder(false)} onCancelled={() => {
        setCancelTableOrder(false);
        setTableId(NO_TABLE);
        toast.success('Order cancelled');
      }} />}
      {cart.order && cancelItem && <SentItemCancelDialog order={cart.order} item={cancelItem} onClose={() => setCancelItem(null)} onSaved={(updated, tickets) => {
        queryClient.setQueryData(['restaurant', 'table-order', tableId], updated);
        void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
        void (async () => {
          for (const ticket of tickets) {
            const result = await printKotTicket(ticket, updated, false);
            if (result.ok) await restaurantApi.markKotPrinted(ticket.id).catch(() => undefined);
            else {
              const message = kotPrintFailureMessage(result);
              await restaurantApi.markKotPrintFailed(ticket.id, message).catch(() => undefined);
              toast.warning(message);
            }
          }
          void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
        })();
      }} />}
      {cart.order && noteItem && <ItemNotesDialog orderId={cart.order.id} item={noteItem} onClose={() => setNoteItem(null)} onSaved={(updated) => {
        queryClient.setQueryData(['restaurant', 'table-order', tableId], updated);
        void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
        setNoteItem(null);
      }} />}
      {cart.order && optionsItem && <LineOptionsDialog orderId={cart.order.id} item={optionsItem} onClose={() => setOptionsItem(null)} onSaved={(updated: RestaurantOrder) => {
        queryClient.setQueryData(['restaurant', 'table-order', tableId], updated);
        void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
        setOptionsItem(null);
      }} />}
      <PageHeaderAction>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" className="h-auto min-h-9 gap-2 py-1.5" aria-label={heldCount > 0 ? `Hold Bills ${heldDetail}` : 'Hold Bills'} onClick={() => setHeldBillsOpen(true)}>
            <span className="relative flex min-w-6 items-center" aria-hidden>
              <PackageOpen className="size-5" />
              {heldCount > 0 && <Badge className="absolute -right-2 -top-2 min-w-4 justify-center px-1 py-0">{heldCount}</Badge>}
            </span>
            <span className="text-left">
              <span className="block">Hold Bills</span>
              {heldCount > 0 && <span className="block text-xs text-muted-foreground">{heldDetail}</span>}
            </span>
          </Button>
          {takeawayEnabled && (
            <Link to="/restaurant/takeaway" className={buttonVariants({ variant: 'outline', className: 'h-auto min-h-9 gap-2 py-1.5' })} aria-label={takeawayCount > 0 ? `Takeaway ${takeawayDetail}` : 'Takeaway'}>
              <span className="relative flex min-w-6 items-center" aria-hidden>
                <ShoppingBag className="size-5" />
                {takeawayCount > 0 && <Badge className="absolute -right-2 -top-2 min-w-4 justify-center px-1 py-0">{takeawayCount}</Badge>}
              </span>
              <span className="text-left">
                <span className="block">Takeaway</span>
                {takeawayCount > 0 && <span className="block text-xs text-muted-foreground">{takeawayDetail}</span>}
              </span>
            </Link>
          )}
        </div>
      </PageHeaderAction>

      <div
        className="grid min-h-0 grid-cols-1 gap-3 md:flex-1 md:grid-cols-[var(--checkout-grid-cols)] md:overflow-hidden"
        style={{ '--checkout-grid-cols': checkoutGridColumns } as CSSProperties}
      >
        <Card className="min-h-0 p-2">
          <ProductSearchPanel onAdd={cart.addProduct} />
        </Card>
        <Card className="min-h-0 p-2">
          <CartPanel
            lines={cart.lines}
            onEditOrderItem={cart.order ? setOptionsItem : undefined}
            onEditKitchenNotes={cart.order ? setNoteItem : undefined}
            onEditCounterLine={(line) => setCounterOptionsId(line.product.id)}
            hasCounterOptions={(line) => !!line.modifierSnapshot || hasLineOptions(line.product)}
            cancelBill={!cart.isTableMode}
            onCancelOrder={cart.order && canCancelSent ? () => setCancelTableOrder(true) : undefined}
            onCancelSent={cart.order && canCancelSent ? setCancelItem : undefined}
            onQuantityChange={(id, quantity) => {
              const item = cart.order?.items.find((line) => line.id === id);
              if (canCancelSent && item && quantity < item.sent_quantity) setCancelItem(item);
              else cart.setQuantity(id, quantity);
            }}
            onPriceChange={cart.setPrice}
            onRemove={(id) => {
              const item = cart.order?.items.find((line) => line.id === id);
              if (canCancelSent && item?.sent_quantity) setCancelItem(item);
              else cart.removeLine(id);
            }}
            onClear={() => cart.isTableMode ? cart.clear() : discardBill.mutate()}
            canOverridePrice={canOverridePrice}
            gstBill={gstCart?.bill ?? null}
          />
        </Card>
        <Card className="min-h-0 p-3">
          <CheckoutPanel
            lines={cart.lines}
            discountType={discountType}
            discountValue={discountValue}
            onDiscountChange={handleDiscountChange}
            taxPercentage={totals.effectiveTaxPercentage}
            onTaxPercentageChange={setTaxOverride}
            paymentMethod={paymentMethod}
            onPaymentMethodChange={setPaymentMethod}
            paymentType={paymentType}
            onPaymentTypeChange={setPaymentType}
            outstandingEnabled={outstandingEnabled}
            paymentReference={paymentReference}
            onPaymentReferenceChange={setPaymentReference}
            tableId={tableId}
            onTableIdChange={handleTableChange}
            isTableMode={cart.isTableMode}
            onPrintKot={() => printKot.mutate()}
            isPrintingKot={printKot.isPending}
            amountTendered={amountTendered}
            onAmountTenderedChange={setAmountTendered}
            paidNow={paidNow}
            onPaidNowChange={setPaidNow}
            dueDate={dueDate}
            onDueDateChange={setDueDate}
            customerName={customerName}
            onCustomerNameChange={setCustomerName}
            customerPhone={customerPhone}
            onCustomerPhoneChange={setCustomerPhone}
            onHold={() => holdMutation.mutate()}
            isHolding={holdMutation.isPending}
            onPrintOrderBill={handlePrintOrderBill}
            allowDiscounts={preferences?.allow_discounts ?? true}
            enableCustomerSelection={preferences?.enable_customer_selection ?? false}
            customerId={customerId}
            selectedCustomer={selectedCustomer}
            onCustomerSelect={handleCustomerSelect}
            totals={totals}
            onCheckout={handleCheckout}
            splitPaymentActive={splitActive}
            splitPaymentValid={splitPayment.valid}
            splitPaymentControls={splitEnabled && <>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={splitActive} onChange={splitPayment.toggle} /> Split payment</label>
              {splitActive && <SplitPaymentFields split={splitPayment} methods={splitMethods} />}
            </>}
            isSubmitting={createInvoice.isPending}
            savingParcels={parcels.pending}
            error={error}
            checkoutConfig={checkoutConfig}
            parcel={parcels.control}
            gst={
              gstCart
                ? {
                    bill: gstCart.bill,
                    autoSupplyType: autoSupply,
                    override: supplyOverride,
                    onOverrideChange: setSupplyOverride,
                  }
                : null
            }
          />
        </Card>
      </div>

      <InvoiceSuccessDialog
        invoice={completedInvoice}
        onClose={resetForNewSale}
        autoPrint={preferences?.auto_print_after_checkout ?? false}
      />
      <HeldBillsDialog open={heldBillsOpen} onClose={() => setHeldBillsOpen(false)} onResume={resumeHeldBill} />
      <ChangeTableDialog
        open={pendingTableChange !== null}
        itemCount={cart.lines.length}
        isPending={moveOrderToTable.isPending}
        onOpenChange={(next) => !next && setPendingTableChange(null)}
        onKeepCurrent={() => setPendingTableChange(null)}
        onMove={() => moveOrderToTable.mutate(pendingTableChange!)}
      />
    </div>
  );
}
