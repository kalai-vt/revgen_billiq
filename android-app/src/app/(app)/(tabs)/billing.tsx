import { kitchenNoteLines } from '@/features/restaurant/lib/useKotNotes';
import { useAvailableLineOptions } from '@/features/restaurant/lib/useModifierCatalog';
import { useBillParcels } from '@/features/pos/hooks/useBillParcels';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as posApi from '@/features/pos/api';
import type { HeldBill, Invoice, PaymentMethod } from '@/features/pos/api';
import type { Product } from '@/features/products/api';
import * as restaurantApi from '@/features/restaurant/api';
import type { ModifierSnapshot, OrderItem, RestaurantOrder } from '@/features/restaurant/api';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { useSplitPayment } from '@/features/restaurant/lib/splitPayment';
import * as settingsApi from '@/features/settings/api';
// The web Billing screen's own cart: a local cart for a counter sale, and a live view over the
// table's server order once a table is chosen — every add is written to the server immediately.
import { useOrderCart } from '@/features/pos/hooks/useOrderCart';
import { useActiveOrderCounts } from '@/features/pos/hooks/useActiveOrderCounts';
import type { CartLine } from '@/features/pos/hooks/useCart';
import { useCartStore } from '@/features/pos/store/cartStore';
import { NO_TABLE } from '@/features/pos/components/TableSelector';
import { computeTotals } from '@/features/pos/lib/calc';
import { autoSupplyType, computeGstCartTotals, customerStateCode } from '@/features/pos/lib/gstCalc';
import { effectivePrice, modifierPayload } from '@/features/pos/lib/pricing';
import { formatQuantityWithUnit, unitAllowsDecimal, unitSuffix } from '@/lib/units';
import { useCheckoutConfig, type CheckoutElementKey } from '@/features/pos/lib/checkoutElements';
import { getVisiblePaymentMethods, getVisiblePaymentTypes, isElementVisible } from '@/features/pos/lib/checkoutLayout';
import { buildProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';
import { kotPrintFailureMessage, printKot } from '@/features/restaurant/lib/kotPrint';
import { orderLocationLabel } from '@/features/restaurant/lib/tableLabel';
import { lineDetails } from '@/features/restaurant/lib/lineDetails';
import type { Customer } from '@/features/customers/api';
import { CART_BAR_SPACE, CartBar } from '~/components/CartBar';
import { ConnectionBanner, Header } from '~/components/chrome';
import { useAndroidPart, useBusinessLabels } from '~/lib/modules';
import { ProductThumb } from '~/components/ProductThumb';
import { toast } from '~/components/toast';
import { AppText, Badge, Button, EmptyState, Row, Segmented, Stepper, formatQuantity } from '~/components/ui';
import { BillingTablePicker } from '~/features/billing/BillingTablePicker';
import { CheckoutForm, TotalsCard, type CheckoutState } from '~/features/billing/CheckoutForm';
import { CustomerSearchModal } from '~/features/billing/CustomerSearchModal';
import { HeldBillsModal } from '~/features/billing/HeldBillsModal';
import { LineEditorModal } from '~/features/billing/LineEditorModal';
import { SaleDoneModal } from '~/features/billing/SaleDoneModal';
import { MenuPanel } from '~/features/order/MenuPanel';
import { SplitPaymentFields } from '~/features/order/SplitPaymentFields';
import { LineOptionsSheet } from '~/features/order/LineOptionsSheet';
import { useMenuProducts } from '~/features/order/useMenu';
import { errorMessage, money } from '~/lib/format';
import { uuidV4 } from '~/lib/ids';
import { useLayout } from '~/lib/layout';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { printInvoiceReceipt, printProvisionalBill } from '~/lib/printing/receipt';
import { SYNC_INTERVAL_MS } from '~/lib/query';
import { TextPrompt } from '~/components/TextPrompt';
import { CancelSentItemSheet } from '~/features/order/CancelSentItemSheet';
import { useCancelOrder } from '@/features/restaurant/lib/useCancelOrder';
import { isManagerOrOwner, useAuthStore } from '~/lib/session';
import { colors, fonts, gradient, radius, shadow, space } from '~/theme';

function blankCheckout(method: PaymentMethod = 'cash'): CheckoutState {
  return {
    customerName: '',
    customerPhone: '',
    customerId: null,
    discountType: null,
    discountValue: '',
    taxOverride: null,
    paymentType: 'paid',
    paymentMethod: method,
    paymentReference: '',
    amountTendered: '',
    paidNow: '',
    dueDate: '',
  };
}

const RAIL_WIDTH = 100;

export default function BillingScreen() {
  const queryClient = useQueryClient();
  const { width, isTablet, gutter, twoPane } = useLayout();
  const canOverridePrice = useAuthStore((s) => s.canOverridePrice);
  const role = useAuthStore((s) => s.user?.role);
  const canCancelSent = isManagerOrOwner(role);
  const autoPrintReceipt = useDevicePrinters((s) => s.autoPrintReceipt);
  const autoPrintKot = useDevicePrinters((s) => s.autoPrintKot);

  // Each part needs its web module and its Android switch (admin portal › Android App); tables,
  // kitchen tickets and parcels also need a Restaurant / Café business type.
  const restaurantEnabled = useAndroidPart('tables');
  const takeawayEnabled = useFeatureFlag('restaurant');
  const kotEnabled = useAndroidPart('kitchen');
  const outstandingEnabled = useAndroidPart('creditSales');
  const parcelEnabled = useAndroidPart('parcelCharges');
  const labels = useBusinessLabels();
  const checkoutConfig = useCheckoutConfig();
  const preferences = useQuery({ queryKey: ['settings', 'business-preferences'], queryFn: settingsApi.getBusinessPreferences, refetchInterval: 30_000 });

  // A Multiple GST shop (set by RevGenIQ admins): every item is taxed at its own GST rate, so there
  // is no bill-wide Tax % to type — the server refuses one.
  const isGst = preferences.data?.billing_layout === 'multi_gst';

  // Same visibility rules as the web CheckoutPanel; discount also needs the allow_discounts preference.
  const visible = (key: CheckoutElementKey) =>
    isElementVisible(key, checkoutConfig, outstandingEnabled) &&
    (key !== 'discount' || preferences.data?.allow_discounts !== false) &&
    (key !== 'tax' || !isGst);

  const [tableId, setTableId] = useState<string>(NO_TABLE);
  const cart = useOrderCart(tableId);
  const isTableMode = cart.isTableMode;
  const [cancelItem, setCancelItem] = useState<OrderItem | null>(null);
  const [cancelTableOrder, setCancelTableOrder] = useState(false);
  const [optionsItem, setOptionsItem] = useState<OrderItem | null>(null);
  const [counterOptionsId, setCounterOptionsId] = useState<string | null>(null);
  const counterOptions = !cart.isTableMode ? cart.lines.find((line) => line.product.id === counterOptionsId) : undefined;
  const hasLineOptions = useAvailableLineOptions();

  const layout = useQuery({
    queryKey: ['restaurant', 'layout'],
    queryFn: restaurantApi.getLayout,
    enabled: restaurantEnabled && visible('table'),
    refetchInterval: SYNC_INTERVAL_MS,
  });
  const hasTables = (layout.data ?? []).some((f) => f.tables.some((t) => t.is_active));
  const tableName = (layout.data ?? []).flatMap((f) => f.tables).find((t) => t.id === tableId)?.name ?? null;

  const menu = useMenuProducts();
  const images = useMemo(() => new Map((menu.data ?? []).map((p) => [p.id, p.image_url ?? null])), [menu.data]);
  const quantities = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart.lines) map.set(line.product.id, (map.get(line.product.id) ?? 0) + line.quantity);
    return map;
  }, [cart.lines]);

  /** −1 from a menu card: the first cart line for the product (a counter cart holds one line per
   * product; on a table it is the line the shared cart's setQuantity edits). At one, it goes. */
  const removeOne = (product: Product) => {
    const line = cart.lines.find((l) => l.product.id === product.id);
    if (!line) return;
    if (line.orderItem && line.quantity - 1 < line.orderItem.sent_quantity && canCancelSent) {
      setCancelItem(line.orderItem);
      return;
    }
    if (line.quantity <= 1) cart.removeLine(product.id);
    else cart.setQuantity(product.id, line.quantity - 1);
  };

  const [checkout, setCheckout] = useState<CheckoutState>(blankCheckout());
  const set = (patch: Partial<CheckoutState>) => setCheckout((s) => ({ ...s, ...patch }));
  // The picked customer's GST state (Multiple GST shops): another state's buyer is billed IGST.
  const [customerState, setCustomerState] = useState<string | null>(null);
  const idempotencyKey = useRef(uuidV4());
  const resumedHeldBillId = useCartStore((state) => state.heldBillId);
  const { heldCount, takeawayCount } = useActiveOrderCounts(true, takeawayEnabled);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [completed, setCompleted] = useState<Invoice | null>(null);
  const [pane, setPane] = useState<'menu' | 'cart' | 'pay'>('menu');

  // A table bill has no "paid now" field on the server (OrderBillRequest), so a partial payment
  // can't be recorded for it — offer paid / credit there rather than silently dropping the amount.
  const paymentTypes = getVisiblePaymentTypes(checkoutConfig, outstandingEnabled);
  const paymentMethods = getVisiblePaymentMethods(checkoutConfig);

  // Seed the default payment method when the shop's preferences arrive (or change), and keep the
  // selection valid if settings hide it. Adjusted during render rather than in effects, so the
  // checkout never paints with a hidden option selected.
  const [seededFrom, setSeededFrom] = useState<typeof preferences.data>(undefined);
  if (preferences.data && preferences.data !== seededFrom) {
    setSeededFrom(preferences.data);
    if (cart.lines.length === 0) set({ paymentMethod: (preferences.data.default_payment_method as PaymentMethod) ?? 'cash' });
  }
  const fixType = paymentTypes.length > 0 && !paymentTypes.includes(checkout.paymentType) ? paymentTypes[0] : null;
  const fixMethod = paymentMethods.length > 0 && !paymentMethods.includes(checkout.paymentMethod) ? paymentMethods[0] : null;
  if (fixType || fixMethod) set({ ...(fixType ? { paymentType: fixType } : {}), ...(fixMethod ? { paymentMethod: fixMethod } : {}) });

  const discountValue = Number(checkout.discountValue) || 0;
  const taxOverride = isGst || checkout.taxOverride === null ? null : Number(checkout.taxOverride) || 0;
  const parcels = useBillParcels(parcelEnabled ? preferences.data : undefined, cart.order, cart.lines.length > 0);
  const parcelCount = parcels.count;
  // The shared pricing engines (each mirrors the backend) — what's shown is what the invoice will
  // be. A Multiple GST shop's: per-item GST, prices with GST added or already inside them, and
  // CGST + SGST unless the picked customer is in another state (the server decides the same way).
  const gstCart = isGst
    ? computeGstCartTotals(cart.lines, {
        discountType: checkout.discountType,
        discountValue: checkout.discountType ? discountValue : 0,
        pricesIncludeTax: !!preferences.data?.prices_include_tax,
        supplyType: autoSupplyType(preferences.data?.shop_state_code, checkout.customerId ? customerState : null),
        parcelCharge: parcels.charge,
      })
    : null;
  const totals =
    gstCart?.totals ??
    computeTotals(
      cart.lines,
      checkout.discountType,
      checkout.discountType ? discountValue : 0,
      taxOverride,
      parcels.charge,
    );

  const unsent = (cart.order?.items ?? []).reduce((sum, i) => sum + (i.is_cancelled ? 0 : Math.max(0, i.quantity - i.sent_quantity)), 0);
  const editingLine = editingProductId ? cart.lines.find((line) => (line.orderItem?.id ?? line.product.id) === editingProductId) ?? null : null;

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
    void queryClient.invalidateQueries({ queryKey: ['invoices'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics'] });
  }

  function resetForNewSale() {
    splitPayment.restore(false, []);
    useCartStore.getState().clear();
    parcels.setCounterCount(0);
    setCheckout(blankCheckout((preferences.data?.default_payment_method as PaymentMethod) ?? 'cash'));
    setCustomerState(null);
    setTableId(NO_TABLE);
    setCompleted(null);
    setPane('menu');
    idempotencyKey.current = uuidV4();
  }

  // ---- table selection (same rules as the web Billing screen) ----

  const moveCartToTable = useMutation({
    mutationFn: ({ toTableId, lines }: { toTableId: string; lines: CartLine[] }) =>
      restaurantApi.openTableOrder(
        toTableId,
        lines.map((line) => ({ product_id: line.product.id, quantity: line.quantity, unit_price: line.overridePrice ?? undefined, ...modifierPayload(line.modifierSnapshot) })),
        resumedHeldBillId,
      ),
    onSuccess: (order, variables) => {
      // Only now — the items are on the table's server order — is the local cart emptied.
      useCartStore.getState().clear();
      setTableId(variables.toTableId);
      invalidateAll();
      if (resumedHeldBillId) void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      toast.success(`Order moved to ${orderLocationLabel(order.table_name)}`);
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not put this cart on that table')),
  });

  const moveOrderToTable = useMutation({
    mutationFn: (toTableId: string) => restaurantApi.transferOrder(cart.order!.id, toTableId),
    onSuccess: (updated) => {
      toast.success(`Order moved to ${orderLocationLabel(updated.table_name)}`);
      setTableId(updated.table_id ?? NO_TABLE);
      invalidateAll();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not move that order')),
  });

  function handleTableChange(next: string) {
    setTablePickerOpen(false);
    if (next === tableId) return;
    if (isTableMode && cart.lines.length > 0) {
      const nextName = (layout.data ?? []).flatMap((f) => f.tables).find((t) => t.id === next)?.name;
      // Ambiguous: the items may belong to guests who moved, or stay on this table's tab.
      Alert.alert(`${tableName ?? 'This table'} has an open order`, 'Move the whole order, or leave it on its table and switch?', [
        { text: 'Cancel', style: 'cancel' },
        ...(next !== NO_TABLE && nextName ? [{ text: `Move order to ${nextName}`, onPress: () => moveOrderToTable.mutate(next) }] : []),
        { text: 'Leave it & switch', onPress: () => setTableId(next) },
      ]);
      return;
    }
    // A counter cart already rung up is carried onto the table, never dropped.
    if (!isTableMode && next !== NO_TABLE && cart.lines.length > 0) {
      moveCartToTable.mutate({ toTableId: next, lines: cart.lines });
      return;
    }
    setTableId(next);
  }

  // ---- KOT / order bill / hold ----

  const sendKot = useMutation({
    mutationFn: async () => {
      // The cart is already this table's order — a KOT never creates a second one.
      const order = cart.order ?? (await restaurantApi.openTableOrder(tableId, []));
      const kot = await restaurantApi.createKot(order.id, {});
      let print = null;
      if (autoPrintKot) {
        print = await printKot(kot, order, false);
        if (print.ok) await restaurantApi.markKotPrinted(kot.id).catch(() => undefined);
        else await restaurantApi.markKotPrintFailed(kot.id, kotPrintFailureMessage(print)).catch(() => undefined);
      }
      return { kot, print };
    },
    onSuccess: ({ kot, print }) => {
      toast.success(`${kot.kot_number} sent to the kitchen`);
      if (print && !print.ok) toast.warning(kotPrintFailureMessage(print));
      invalidateAll();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not send this to the kitchen')),
  });

  const printBill = useMutation({
    mutationFn: () =>
      printProvisionalBill(
        buildProvisionalBillSnapshot({
          lines: cart.lines,
          totals,
          customerName: checkout.customerName,
          customerPhone: checkout.customerPhone,
          discountType: checkout.discountType,
          discountValue,
          taxPercentage: taxOverride ?? totals.effectiveTaxPercentage,
          parcelCount,
          gstBill: gstCart?.bill ?? null,
        }),
      ),
    onSuccess: (r) => (r.ok ? toast.success('Order bill sent to printer') : toast.warning(r.message)),
    onError: (err) => toast.error(errorMessage(err, 'Could not print the order bill')),
  });

  const hold = useMutation({
    mutationFn: () =>
      posApi.holdBill({
        parcel_count: parcelCount,
        customer_name: checkout.customerName || null,
        customer_phone: checkout.customerPhone || null,
        lines: cart.lines.map((line) => ({ product_id: line.product.id, quantity: line.quantity, unit_price: line.overridePrice, ...modifierPayload(line.modifierSnapshot) })),
        discount_type: checkout.discountType,
        discount_value: discountValue,
        tax_percentage: taxOverride,
        payment_method: checkout.paymentMethod,
      }, resumedHeldBillId),
    onSuccess: () => {
      toast.success('Bill held');
      void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      resetForNewSale();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not hold this bill')),
  });

  function resumeHeldBill(bill: HeldBill) {
    // A held bill is a counter sale — leave table mode and load it into the local cart.
    setTableId(NO_TABLE);
    useCartStore.getState().setLines(
      bill.lines.map((line) => ({
        product: line.product,
        quantity: line.quantity,
        overridePrice: line.unit_price,
        modifierSnapshot: line.modifier_snapshot,
      })),
      bill.id,
    );
    set({
      discountType: bill.discount_type,
      discountValue: bill.discount_value ? String(bill.discount_value) : '',
      taxOverride: isGst || bill.tax_percentage === null ? null : String(bill.tax_percentage),
      paymentMethod: bill.payment_method,
      customerName: bill.customer_name ?? '',
      customerPhone: bill.customer_phone ?? '',
    });
    parcels.setCounterCount(parcelEnabled && preferences.data?.parcel_charge_enabled ? bill.parcel_count ?? 0 : 0);
    idempotencyKey.current = uuidV4();
    setHeldOpen(false);
    setPane('cart');
  }

  function pickCustomer(customer: Customer) {
    const patch: Partial<CheckoutState> = { customerId: customer.id, customerName: customer.name, customerPhone: customer.mobile ?? '' };
    setCustomerState(customerStateCode(customer));
    if (customer.credit_days && !checkout.dueDate) {
      const due = new Date();
      due.setDate(due.getDate() + customer.credit_days);
      patch.dueDate = due.toISOString().slice(0, 10);
    }
    set(patch);
    setCustomerOpen(false);
  }

  // ---- checkout ----

  const splitEnabled = useFeatureFlag('split_payments') && paymentMethods.length > 1 && checkout.paymentType !== 'credit';
  const splitPayment = useSplitPayment(totals.total, paymentMethods, checkout.paymentType === 'partial');
  const splitActive = splitEnabled && splitPayment.active;
  const checkoutProblem = (() => {
    if (cart.lines.length === 0) return 'Add items to the bill first.';
    if (checkout.paymentType !== 'paid' && !/^\d{4}-\d{2}-\d{2}$/.test(checkout.dueDate)) return 'Enter a due date (YYYY-MM-DD) for a bill not paid in full.';
    if (splitActive && !splitPayment.valid) return 'Review the split payment amounts before checkout.';
    if (!splitActive && checkout.paymentType === 'partial') {
      const paid = Number(checkout.paidNow) || 0;
      if (paid <= 0 || paid >= totals.total) return 'Paid now must be more than 0 and less than the total.';
    }
    const tendered = Number(checkout.amountTendered) || 0;
    if (!splitActive && checkout.paymentMethod === 'cash' && checkout.paymentType === 'paid' && tendered > 0 && tendered < totals.total) return 'Amount received is less than the total.';
    return null;
  })();

  const finish = useMutation({
    mutationFn: async (): Promise<Invoice> => {
      const reference =
        !splitActive && checkout.paymentMethod !== 'cash' && checkout.paymentType !== 'credit' ? checkout.paymentReference.trim() || null : null;
      const amountTendered = !splitActive && checkout.paymentType === 'paid' && checkout.paymentMethod === 'cash' ? Number(checkout.amountTendered) || null : null;
      const paymentLegs = splitActive ? { payment_legs: splitPayment.legs } : {};
      if (cart.order) {
        // The cart is the table's order: bill that order — the same call the Tables screen makes.
        const billed = await restaurantApi.billOrder(cart.order.id, {
          payment_method: checkout.paymentMethod,
          payment_reference: reference,
          amount_tendered: amountTendered,
          ...paymentLegs,
          discount_type: checkout.discountType,
          discount_value: checkout.discountType ? discountValue : 0,
          tax_percentage: taxOverride,
          ...parcels.checkout,
          mark_paid: checkout.paymentType === 'paid',
          ...(checkout.paymentType === 'partial' && !splitActive ? { paid_now: Number(checkout.paidNow) || 0 } : {}),
          expected_total: totals.total,
          due_date: checkout.paymentType !== 'paid' ? checkout.dueDate || null : null,
          client_reference_id: idempotencyKey.current,
        });
        return posApi.getInvoice(billed.invoice_id);
      }
      return posApi.createInvoice({
        ...(resumedHeldBillId && { held_bill_id: resumedHeldBillId }),
        customer_id: checkout.customerId,
        customer_name: checkout.customerName || null,
        customer_phone: checkout.customerPhone || null,
        lines: cart.lines.map((line) => ({ product_id: line.product.id, quantity: line.quantity, unit_price: line.overridePrice, ...modifierPayload(line.modifierSnapshot) })),
        discount_type: checkout.discountType,
        discount_value: checkout.discountType ? discountValue : 0,
        tax_percentage: taxOverride,
        ...parcels.checkout,
        payment_method: checkout.paymentMethod,
        payment_reference: reference,
        amount_tendered: amountTendered,
        ...paymentLegs,
        payment_type: checkout.paymentType,
        paid_now: checkout.paymentType === 'partial' ? Number(checkout.paidNow) || 0 : checkout.paymentType === 'credit' ? 0 : undefined,
        due_date: checkout.paymentType !== 'paid' ? checkout.dueDate || null : null,
        idempotency_key: idempotencyKey.current,
      });
    },
    onSuccess: async (invoice) => {
      if (resumedHeldBillId) void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      useCartStore.getState().clear();
      setTableId(NO_TABLE);
      parcels.setCounterCount(0);
      splitPayment.restore(false, []);
      setCompleted(invoice);
      invalidateAll();
      if (autoPrintReceipt) {
        const printed = await printInvoiceReceipt(invoice.id).catch((err: unknown) => ({ ok: false as const, message: errorMessage(err) }));
        if (printed.ok) toast.success('Receipt sent to printer');
        else toast.warning(printed.message);
      }
    },
    onError: (err) => {
      toast.error(errorMessage(err, 'Checkout failed'));
      // e.g. parcel charges turned off from another device — show what the server accepts now.
      void queryClient.invalidateQueries({ queryKey: ['settings', 'business-preferences'] });
    },
  });

  const reprint = useMutation({
    mutationFn: (invoiceId: string) => printInvoiceReceipt(invoiceId),
    onSuccess: (r) => (r.ok ? toast.success('Receipt sent to printer') : toast.warning(r.message)),
    onError: (err) => toast.error(errorMessage(err)),
  });

  // ---- layout ----

  const contentWidth = width - (isTablet ? RAIL_WIDTH : 0);
  const threeColumns = contentWidth >= 1080;
  const columnWidth = threeColumns ? 360 : 420;
  // 2.5 kg of one product is one item on the bill, not 2.5.
  const itemCount = cart.lines.reduce((sum, line) => sum + (unitAllowsDecimal(line.product.unit) ? 1 : line.quantity), 0);
  const itemLabel = `${formatQuantity(itemCount)} item${itemCount === 1 ? '' : 's'}`;

  const cancelOrder = useCancelOrder(() => {
    setCancelTableOrder(false);
    setTableId(NO_TABLE);
    toast.success('Order cancelled');
  });
  const discardBill = useMutation({
    mutationFn: async () => {
      if (resumedHeldBillId) await posApi.deleteHeldBill(resumedHeldBillId);
    },
    onSuccess: () => {
      resetForNewSale();
      void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
      toast.success('Bill cancelled');
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not cancel this bill')),
  });

  function confirmRemove(productId: string) {
    const line = cart.lines.find((l) => (l.orderItem?.id ?? l.product.id) === productId);
    if (canCancelSent && line?.orderItem?.sent_quantity) {
      setCancelItem(line.orderItem);
      return;
    }
    Alert.alert(`Remove ${line?.product.name ?? 'this item'}?`, undefined, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => cart.removeLine(productId) },
    ]);
  }

  const cartPanel = (withTotals: boolean) => (
    <CartPanel
      lines={cart.lines}
      images={images}
      onEditCounterOptions={(productId) => setCounterOptionsId(productId)}
      hasCounterOptions={(line) => !line.orderItem && (!!line.modifierSnapshot || hasLineOptions(line.product))}
      onEdit={(productId) => {
        const item = cart.lines.find((line) => line.orderItem?.id === productId)?.orderItem;
        if (item && item.quantity > item.sent_quantity) setOptionsItem(item);
        else setEditingProductId(productId);
      }}
      onQuantity={(productId, quantity) => {
        const item = cart.order?.items.find((line) => line.id === productId);
        if (canCancelSent && item && quantity < item.sent_quantity) setCancelItem(item);
        else if (quantity <= 0) confirmRemove(productId);
        else cart.setQuantity(productId, quantity);
      }}
      footer={withTotals ? <TotalsCard totals={totals} parcel={parcels.control} parcelCount={parcelCount} gst={gstCart?.bill ?? null} /> : null}
      emptyAction={!twoPane && !threeColumns ? <Button title={`Browse ${labels.catalog.toLowerCase()}`} icon="grid" variant="secondary" onPress={() => setPane('menu')} /> : undefined}
    />
  );

  const secondaryActions = [
    isTableMode && kotEnabled && visible('print_kot') ? (
      <Button
        key="kot"
        title={unsent > 0 ? `KOT (${formatQuantity(unsent)})` : 'KOT sent'}
        icon="send"
        variant="secondary"
        disabled={unsent === 0}
        loading={sendKot.isPending}
        onPress={() => sendKot.mutate()}
        style={{ flex: 1 }}
      />
    ) : null,
    visible('print_order_bill') ? (
      <Button
        key="print"
        title="Print bill"
        icon="printer"
        variant="outline"
        disabled={cart.lines.length === 0}
        loading={printBill.isPending}
        onPress={() => printBill.mutate()}
        style={{ flex: 1 }}
      />
    ) : null,
    !isTableMode && visible('hold_bill') ? (
      <Button
        key="hold"
        title="Hold"
        icon="pause-circle"
        variant="outline"
        disabled={cart.lines.length === 0}
        loading={hold.isPending}
        onPress={() => hold.mutate()}
        style={{ flex: 1 }}
      />
    ) : null,
  ].filter(Boolean);

  const actions = (
    <View style={styles.footer}>
      {checkoutProblem && cart.lines.length > 0 ? (
        <Row style={styles.problem}>
          <Feather name="alert-circle" size={14} color="#B45309" />
          <AppText variant="caption" color="#B45309" style={{ flex: 1 }}>
            {checkoutProblem}
          </AppText>
        </Row>
      ) : null}
      {cart.lines.length > 0 && (!isTableMode || (cart.order && canCancelSent)) && (
        <Button title={isTableMode ? 'Cancel order' : 'Cancel bill'} icon="x-circle" size="sm" variant="outline"
          disabled={cart.isSyncing || finish.isPending || discardBill.isPending}
          onPress={() => {
            if (isTableMode) setCancelTableOrder(true);
            else Alert.alert('Cancel this bill?', 'The current unpaid bill will be discarded.', [
              { text: 'Keep bill', style: 'cancel' },
              { text: 'Cancel bill', style: 'destructive', onPress: () => discardBill.mutate() },
            ]);
          }} />
      )}
      {secondaryActions.length > 0 ? <Row style={{ gap: space.sm }}>{secondaryActions}</Row> : null}
      <CheckoutButton
        total={money(totals.total)}
        detail={cart.lines.length > 0 ? itemLabel : 'No items yet'}
        disabled={!!checkoutProblem || cart.isSyncing || parcels.pending}
        loading={finish.isPending}
        onPress={() => finish.mutate()}
      />
    </View>
  );

  const checkoutPanel = (
    <ScrollView contentContainerStyle={{ padding: space.md, gap: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
      <CheckoutForm
        state={checkout}
        set={set}
        totals={totals}
        visible={visible}
        paymentTypes={paymentTypes}
        paymentMethods={paymentMethods}
        splitPaymentActive={splitActive}
        splitPaymentControls={splitEnabled && <>
          <Button title={splitActive ? 'Use one payment method' : 'Split payment'} icon="credit-card" variant="outline" onPress={splitPayment.toggle} />
          {splitActive && <SplitPaymentFields methods={paymentMethods} split={splitPayment} />}
        </>}
        onFindCustomer={() => setCustomerOpen(true)}
        parcel={parcels.control}
      />
    </ScrollView>
  );

  const syncLabel = isTableMode ? (cart.isSyncing ? 'Saving…' : 'Synced with BillIQ') : 'Counter sale';
  const lineCount = cart.lines.length;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'left', 'right']}>
      <ConnectionBanner />
      <Header
        title="Billing"
        subtitle={isTableMode ? `${orderLocationLabel(tableName)} · ${syncLabel}` : restaurantEnabled ? 'Counter sale · no table' : 'Counter sale'}
        right={
          <>
            {isTableMode && cart.isSyncing ? <ActivityIndicator size="small" color={colors.primary} /> : null}
            {hasTables && visible('table') ? (
              <Button
                title={isTableMode ? tableName ?? 'Table' : isTablet ? 'Choose table' : 'Table'}
                icon="grid"
                variant={isTableMode ? 'secondary' : 'outline'}
                size="sm"
                loading={moveCartToTable.isPending || moveOrderToTable.isPending}
                accessibilityLabel="Choose table"
                onPress={() => setTablePickerOpen(true)}
              />
            ) : null}
          </>
        }
      />
      <View style={[styles.orderShortcuts, { paddingHorizontal: gutter }]}>
          <OrderShortcut title="Hold Bills" count={heldCount} detail={`pending ${heldCount === 1 ? 'bill' : 'bills'}`} icon="inbox" onPress={() => setHeldOpen(true)} />
          {takeawayEnabled && <OrderShortcut title="Takeaway" count={takeawayCount} detail={`open ${takeawayCount === 1 ? 'order' : 'orders'}`} icon="shopping-bag" onPress={() => router.push('/takeaway')} />}
      </View>

      {twoPane || threeColumns ? (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <MenuPanel width={contentWidth - columnWidth * (threeColumns ? 2 : 1)} quantities={quantities} onAdd={cart.addProduct} onRemove={removeOne} />
          </View>
          {threeColumns ? (
            <>
              <View style={[styles.sidePanel, { width: columnWidth }]}>
                <PanelTitle title="Current bill" detail={lineCount > 0 ? itemLabel : 'Empty'} />
                <View style={{ flex: 1 }}>{cartPanel(false)}</View>
              </View>
              <View style={[styles.sidePanel, { width: columnWidth, backgroundColor: colors.canvas }]}>
                <View style={{ flex: 1 }}>{checkoutPanel}</View>
                {actions}
              </View>
            </>
          ) : (
            <View style={[styles.sidePanel, { width: columnWidth }]}>
              <View style={{ padding: space.md, paddingBottom: space.xs }}>
                <Segmented
                  options={[
                    { value: 'cart', label: `Bill (${lineCount})`, icon: 'shopping-bag' },
                    { value: 'pay', label: 'Payment', icon: 'credit-card' },
                  ]}
                  value={pane === 'pay' ? 'pay' : 'cart'}
                  onChange={setPane}
                />
              </View>
              <View style={{ flex: 1 }}>{pane === 'pay' ? checkoutPanel : cartPanel(true)}</View>
              {actions}
            </View>
          )}
        </View>
      ) : pane === 'menu' ? (
        <View style={{ flex: 1 }}>
          <MenuPanel width={width} quantities={quantities} onAdd={cart.addProduct} onRemove={removeOne} bottomInset={lineCount > 0 ? CART_BAR_SPACE : 0} />
          {lineCount > 0 ? (
            <CartBar
              count={itemCount}
              title={itemLabel}
              detail={isTableMode ? `${orderLocationLabel(tableName)} · ${syncLabel}` : 'Counter sale'}
              total={money(totals.total)}
              syncing={isTableMode && cart.isSyncing}
              onPress={() => setPane('cart')}
            />
          ) : null}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <Row style={{ paddingHorizontal: gutter, paddingBottom: space.sm, gap: space.sm }}>
            <Button title={labels.catalog} icon="arrow-left" variant="outline" size="sm" onPress={() => setPane('menu')} style={{ minHeight: 44 }} />
            <Segmented
              style={{ flex: 1 }}
              options={[
                { value: 'cart', label: `Bill (${lineCount})` },
                { value: 'pay', label: 'Payment' },
              ]}
              value={pane}
              onChange={setPane}
            />
          </Row>
          <View style={{ flex: 1 }}>{pane === 'cart' ? cartPanel(true) : checkoutPanel}</View>
          {actions}
        </View>
      )}

      <BillingTablePicker visible={tablePickerOpen} layout={layout.data ?? []} value={tableId} onClose={() => setTablePickerOpen(false)} onSelect={handleTableChange} />
      {counterOptions && <LineOptionsSheet
        productId={counterOptions.product.id}
        productName={counterOptions.product.name}
        snapshot={counterOptions.modifierSnapshot}
        onClose={() => setCounterOptionsId(null)}
        onSaved={(snapshot: ModifierSnapshot) => {
          useCartStore.getState().setModifiers(counterOptions.product.id, snapshot);
          setCounterOptionsId(null);
        }}
      />}
      {cart.order && <TextPrompt
        visible={cancelTableOrder}
        title={`Cancel ${cart.order.order_number}?`}
        message="This closes the unpaid order and cancels any active kitchen tickets."
        placeholder="Cancellation reason"
        confirmLabel="Confirm cancellation"
        destructive required busy={cancelOrder.isPending}
        error={cancelOrder.error ? errorMessage(cancelOrder.error) : undefined}
        onCancel={() => { setCancelTableOrder(false); cancelOrder.reset(); }}
        onSubmit={(reason) => cart.order && cancelOrder.mutate({ order: cart.order, reason })}
      />}
      {cart.order && cancelItem && <CancelSentItemSheet order={cart.order} item={cancelItem}
        onClose={() => setCancelItem(null)}
        onSaved={(updated, tickets) => {
          queryClient.setQueryData(['restaurant', 'table-order', tableId], updated);
          void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
          if (autoPrintKot) void (async () => {
            for (const ticket of tickets) {
              const result = await printKot(ticket, updated, false);
              if (result.ok) await restaurantApi.markKotPrinted(ticket.id).catch(() => undefined);
              else {
                const message = kotPrintFailureMessage(result);
                await restaurantApi.markKotPrintFailed(ticket.id, message).catch(() => undefined);
                toast.warning(message);
              }
            }
          })();
        }}
      />}
      {cart.order && optionsItem && <LineOptionsSheet orderId={cart.order.id} item={optionsItem} onClose={() => setOptionsItem(null)} onSaved={(updated: RestaurantOrder) => {
        queryClient.setQueryData(['restaurant', 'table-order', tableId], updated);
        void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
        setOptionsItem(null);
      }} />}
      <LineEditorModal
        line={editingLine}
        imageUrl={editingLine ? images.get(editingLine.product.id) : null}
        priceEditable={!isTableMode && canOverridePrice}
        priceLockedReason={
          isTableMode
            ? 'Table orders keep the price recorded on the order — give a discount at checkout instead.'
            : 'Your account is not allowed to change prices.'
        }
        onClose={() => setEditingProductId(null)}
        onQuantity={(q) => {
          if (!editingLine) return;
          if (canCancelSent && editingLine.orderItem && q < editingLine.orderItem.sent_quantity) {
            setEditingProductId(null);
            setCancelItem(editingLine.orderItem);
          } else cart.setQuantity(editingLine.orderItem?.id ?? editingLine.product.id, q);
        }}
        onPrice={(p) => editingLine && cart.setPrice(editingLine.product.id, p)}
        onRemove={() => editingLine && confirmRemove(editingLine.orderItem?.id ?? editingLine.product.id)}
      />
      <CustomerSearchModal visible={customerOpen} onClose={() => setCustomerOpen(false)} onPick={pickCustomer} />
      <HeldBillsModal visible={heldOpen} onClose={() => setHeldOpen(false)} onResume={resumeHeldBill} />
      <SaleDoneModal
        invoice={completed}
        printing={reprint.isPending}
        onPrint={() => completed && reprint.mutate(completed.id)}
        onView={() => {
          const id = completed?.id;
          resetForNewSale();
          if (id) router.push(`/invoice/${id}`);
        }}
        onNewSale={resetForNewSale}
      />
    </SafeAreaView>
  );
}

function OrderShortcut({ title, count, detail, icon, onPress }: {
  title: string; count: number; detail: string; icon: 'inbox' | 'shopping-bag'; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `${title}, ${count} ${detail}` : title}
      onPress={onPress}
      style={({ pressed }) => [styles.orderShortcut, pressed && { backgroundColor: colors.accent }]}
    >
      <View style={{ width: count > 0 ? 38 : 24, minHeight: 28, justifyContent: 'center' }}>
        <Feather name={icon} size={20} color={colors.primary} />
        {count > 0 && <View style={{ position: 'absolute', top: -5, left: 13 }}>
          <Badge label={String(count)} background={colors.primary} foreground="#FFFFFF" />
        </View>}
      </View>
      <View style={{ flex: 1 }}>
        <AppText variant="subheading" numberOfLines={1}>{title}</AppText>
        {count > 0 && <AppText variant="caption">{count} {detail}</AppText>}
      </View>
    </Pressable>
  );
}

function PanelTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xs }}>
      <AppText variant="heading">{title}</AppText>
      <Badge label={detail} />
    </Row>
  );
}

function CheckoutButton({
  total,
  detail,
  disabled,
  loading,
  onPress,
}: {
  total: string;
  detail: string;
  disabled: boolean;
  loading: boolean;
  onPress: () => void;
}) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Checkout ${total}`}
      accessibilityState={{ disabled: off, busy: loading }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.checkout,
        disabled ? styles.checkoutOff : { backgroundImage: gradient.brand, boxShadow: shadow.primary },
        pressed && { transform: [{ scale: 0.98 }] },
      ]}
    >
      {loading ? <ActivityIndicator color="#FFFFFF" /> : <Feather name="check-circle" size={20} color="#FFFFFF" />}
      <View style={{ flex: 1 }}>
        <Text style={styles.checkoutTitle}>Checkout</Text>
        <Text style={styles.checkoutDetail} numberOfLines={1}>
          {detail}
        </Text>
      </View>
      <Text style={styles.checkoutTotal}>{total}</Text>
      <Feather name="chevron-right" size={20} color="#FFFFFF" />
    </Pressable>
  );
}

function CartPanel({
  lines,
  images,
  onEdit,
  onEditCounterOptions,
  hasCounterOptions,
  onQuantity,
  footer,
  emptyAction,
}: {
  lines: CartLine[];
  images: Map<string, string | null>;
  onEdit: (productId: string) => void;
  onEditCounterOptions: (productId: string) => void;
  hasCounterOptions: (line: CartLine) => boolean;
  onQuantity: (productId: string, quantity: number) => void;
  footer?: ReactNode;
  emptyAction?: ReactNode;
}) {
  const labels = useBusinessLabels();
  if (lines.length === 0) {
    return <EmptyState icon="shopping-bag" title="No items yet" message={`Tap items ${labels.onCatalog} to add them to this bill.`} action={emptyAction} />;
  }
  return (
    <FlatList
      data={lines}
      keyExtractor={(line) => line.orderItem?.id ?? line.product.id}
      contentContainerStyle={{ padding: space.md, gap: space.sm, paddingBottom: space.lg }}
      keyboardShouldPersistTaps="handled"
      ListFooterComponent={footer ? <View style={{ marginTop: space.sm }}>{footer}</View> : undefined}
      renderItem={({ item }) => {
        const unit = effectivePrice(item);
        return (
          <Pressable
            onPress={() => onEdit(item.orderItem?.id ?? item.product.id)}
            accessibilityHint="Edit quantity or price"
            style={({ pressed }) => [styles.line, pressed && { backgroundColor: colors.muted }]}
          >
            <ProductThumb name={item.product.name} imageUrl={images.get(item.product.id)} size={52} radius={12} />
            <View style={{ flex: 1, gap: 3 }}>
              <AppText variant="subheading" numberOfLines={2} style={{ fontSize: 14, lineHeight: 18 }}>
                {item.product.name}
              </AppText>
              <AppText variant="caption">
                {money(unit)}
                {unitSuffix(item.product.unit) ? `/${unitSuffix(item.product.unit)}` : ''} ×{' '}
                {formatQuantityWithUnit(item.quantity, item.product.unit)}
              </AppText>
              {lineDetails(item.orderItem?.fulfillment_mode, item.orderItem?.modifier_snapshot ?? item.modifierSnapshot, true).map((detail) => (
                <AppText key={detail} variant="caption">{detail}</AppText>
              ))}
              {item.orderItem && kitchenNoteLines(item.orderItem).map((note, index) => (
                <AppText key={index} variant="caption">{note}</AppText>
              ))}
              {hasCounterOptions(item) && <Pressable accessibilityRole="button" onPress={() => onEditCounterOptions(item.product.id)} hitSlop={8}>
                <AppText variant="caption" color={colors.primary}>Edit options</AppText>
              </Pressable>}
              <Row style={{ gap: 6, flexWrap: 'wrap' }}>
                {item.overridePrice !== null ? (
                  <Badge label="Price changed" icon="tag" background={colors.warningSoft} foreground="#B45309" />
                ) : (
                  <Row style={{ gap: 4 }}>
                    <Feather name="edit-2" size={11} color={colors.primary} />
                    <AppText variant="caption" color={colors.primary}>
                      {item.orderItem && item.orderItem.quantity > item.orderItem.sent_quantity ? 'Edit options' : 'Edit'}
                    </AppText>
                  </Row>
                )}
              </Row>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 8 }}>
              <Text style={styles.lineTotal}>{money(unit * item.quantity)}</Text>
              <Stepper
                size="sm"
                value={item.quantity}
                onDecrement={() => onQuantity(item.orderItem?.id ?? item.product.id, item.quantity - 1)}
                onIncrement={() => onQuantity(item.orderItem?.id ?? item.product.id, item.quantity + 1)}
              />
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  orderShortcuts: { flexDirection: 'row', gap: space.sm, paddingBottom: space.sm },
  orderShortcut: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  footer: {
    padding: space.md,
    gap: space.sm,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    boxShadow: shadow.bar,
  },
  problem: { gap: 6, backgroundColor: colors.warningSoft, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 6 },
  sidePanel: { backgroundColor: colors.card, borderLeftWidth: 1, borderLeftColor: colors.edge },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: 10,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.edge,
    boxShadow: shadow.sm,
  },
  lineTotal: { fontFamily: fonts.bold, fontSize: 15, color: colors.foreground, fontVariant: ['tabular-nums'] },
  checkout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 58,
    paddingHorizontal: 16,
    borderRadius: radius.xl,
    backgroundColor: colors.primary,
  },
  checkoutOff: { backgroundColor: '#C4B5FD' },
  checkoutTitle: { fontFamily: fonts.bold, fontSize: 16, color: '#FFFFFF' },
  checkoutDetail: { fontFamily: fonts.regular, fontSize: 12, color: 'rgba(255, 255, 255, 0.82)' },
  checkoutTotal: { fontFamily: fonts.bold, fontSize: 18, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
});
