import { SYNC_INTERVAL_MS } from '~/lib/query';
import { useBillParcels } from '@/features/pos/hooks/useBillParcels';
import { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import type { BillOrderPayload, RestaurantOrder, TakeawayCheckoutDraft } from '@/features/restaurant/api';
import { orderLocationLabel } from '@/features/restaurant/lib/tableLabel';
import { cartLinesFromOrder } from '@/features/restaurant/lib/orderCartLines';
import { computeTotals } from '@/features/pos/lib/calc';
import { autoSupplyType, computeGstCartTotals } from '@/features/pos/lib/gstCalc';
import { useCheckoutConfig } from '@/features/pos/lib/checkoutElements';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { useSplitPayment } from '@/features/restaurant/lib/splitPayment';
import { getVisiblePaymentMethods, getVisiblePaymentTypes } from '@/features/pos/lib/checkoutLayout';
import type { PaymentMethod } from '@/features/pos/api';
import * as settingsApi from '@/features/settings/api';
import { Header, StackFrame } from '~/components/chrome';
import { toast } from '~/components/toast';
import { AppText, Button, Card, ErrorState, Field, IconTile, LoadingState, Row, Segmented, formatQuantity } from '~/components/ui';
import { ParcelCard, PaymentMethodTiles } from '~/features/billing/CheckoutForm';
import { CustomerSearchModal } from '~/features/billing/CustomerSearchModal';
import { SplitPaymentFields } from '~/features/order/SplitPaymentFields';
import { errorMessage, money, todayIso } from '~/lib/format';
import { uuidV4 } from '~/lib/ids';
import { useLayout } from '~/lib/layout';
import { useAndroidPart } from '~/lib/modules';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { printInvoiceReceipt } from '~/lib/printing/receipt';
import { colors, fonts, radius, shadow, space } from '~/theme';

type DiscountType = 'none' | 'flat' | 'percent';

const METHOD_LABELS: Record<PaymentMethod, string> = { cash: 'Cash', card: 'Card', upi: 'UPI' };

export default function BillScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const order = useQuery({ queryKey: ['restaurant', 'order', id], queryFn: () => restaurantApi.getOrder(id!), enabled: !!id, refetchInterval: SYNC_INTERVAL_MS });
  if (order.isPending) return <StackFrame><Header title="Checkout" back /><LoadingState /></StackFrame>;
  if (!order.data) return <StackFrame><Header title="Checkout" back /><ErrorState message={errorMessage(order.error)} onRetry={() => order.refetch()} /></StackFrame>;
  return <BillCheckout key={order.data.id} id={order.data.id} order={order} />;
}

function BillCheckout({ id, order }: { id: string; order: UseQueryResult<RestaurantOrder> }) {
  const queryClient = useQueryClient();
  const { gutter, isTablet } = useLayout();
  const autoPrintReceipt = useDevicePrinters((s) => s.autoPrintReceipt);

  const outstandingEnabled = useAndroidPart('creditSales');
  const parcelEnabled = useAndroidPart('parcelCharges');
  const checkoutConfig = useCheckoutConfig();
  const methods = getVisiblePaymentMethods(checkoutConfig);
  const canBillUnpaid = getVisiblePaymentTypes(checkoutConfig, outstandingEnabled).includes('credit');

  const preferences = useQuery({ queryKey: ['settings', 'business-preferences'], queryFn: settingsApi.getBusinessPreferences, refetchInterval: 30_000 });

  const draft = order.data?.checkout_draft;
  const [method, setMethod] = useState<PaymentMethod | null>(draft?.method ?? null);
  const [discountType, setDiscountType] = useState<DiscountType>(draft?.discount_type ?? 'none');
  const [discountValue, setDiscountValue] = useState(draft?.discount_value ?? '');
  const [reference, setReference] = useState(draft?.payment_reference ?? '');
  const [tendered, setTendered] = useState(draft?.amount_tendered ?? '');
  const [payNow, setPayNow] = useState<'paid' | 'later'>(draft && draft.payment_type !== 'paid' ? 'later' : 'paid');
  const [dueDate, setDueDate] = useState(draft?.due_date || todayIso());
  const [customerPicker, setCustomerPicker] = useState(false);
  const savingDraft = useRef(false);
  // One idempotency key per checkout attempt: a retry after a dropped connection re-sends the same
  // key, so the server returns the invoice it already made instead of billing the table twice.
  const clientReferenceId = useRef(uuidV4());

  const paymentMethod: PaymentMethod = method ?? methods[0] ?? 'cash';
  const parcels = useBillParcels(parcelEnabled ? preferences.data : undefined, order.data, !!order.data?.items.some((item) => !item.is_cancelled));
  const { count: parcelCount, charge: parcelCharge } = parcels;
  // The shared POS pricing engine (computeTotals mirrors the backend's sales service): discount
  // comes off the subtotal, then tax is applied per line on what's left — so the payable shown here
  // is exactly the invoice total, not "order total minus discount".
  // A Multiple GST shop prices the same bill with its own engine: per-item GST, with prices that
  // may already include it. A table's walk-in guests are billed CGST + SGST.
  const prefs = preferences.data;
  const totals = useMemo(() => {
    const lines = cartLinesFromOrder(order.data);
    const type = discountType === 'none' ? null : discountType;
    const value = discountType === 'none' ? 0 : Number(discountValue) || 0;
    if (prefs?.billing_layout === 'multi_gst') {
      return computeGstCartTotals(lines, {
        discountType: type,
        discountValue: value,
        pricesIncludeTax: !!prefs.prices_include_tax,
        supplyType: autoSupplyType(prefs.shop_state_code, null),
        parcelCharge,
      }).totals;
    }
    return computeTotals(lines, type, value, null, parcelCharge);
  }, [order.data, discountType, discountValue, parcelCharge, prefs]);
  const discount = totals.discountAmount;
  const payable = totals.total;
  const splitPaymentsEnabled = useFeatureFlag('split_payments') && methods.length > 1;
  const splitPayment = useSplitPayment(payable, methods, payNow === 'later', draft);
  const usesSplitPayment = splitPaymentsEnabled && splitPayment.active;
  const checkoutDraft: TakeawayCheckoutDraft = {
    method: paymentMethod, payment_type: payNow === 'paid' ? 'paid' : usesSplitPayment ? 'partial' : 'credit',
    payment_reference: reference, discount_type: discountType === 'none' ? null : discountType,
    discount_value: discountValue, amount_tendered: tendered, due_date: dueDate,
    split_active: splitPayment.active, split_rows: splitPayment.rows,
  };
  usePreventRemove(order.data?.order_type === 'takeaway' && order.data.status === 'open', ({ repeat }) => {
    const current = queryClient.getQueryData<RestaurantOrder>(['restaurant', 'order', id]);
    if (!current || current.status !== 'open') {
      repeat();
      return;
    }
    if (savingDraft.current) return;
    savingDraft.current = true;
    void restaurantApi.updateOrder(current.id, { checkout_draft: checkoutDraft }).then((updated) => {
      queryClient.setQueryData(['restaurant', 'order', id], updated);
      repeat();
    }).catch((error: unknown) => toast.error(errorMessage(error, 'Could not save checkout. Try going back again.')))
      .finally(() => { savingDraft.current = false; });
  });
  const tenderedNumber = Number(tendered) || 0;
  const changeDue = paymentMethod === 'cash' && tenderedNumber > 0 ? tenderedNumber - payable : null;

  const bill = useMutation({
    mutationFn: () => {
      const payload: BillOrderPayload = {
        payment_method: paymentMethod,
        expected_total: payable,
        payment_reference: usesSplitPayment || paymentMethod === 'cash' ? null : reference.trim() || null,
        discount_type: discountType === 'none' ? null : discountType,
        discount_value: discountType === 'none' ? 0 : Number(discountValue) || 0,
        amount_tendered: !usesSplitPayment && paymentMethod === 'cash' && tenderedNumber > 0 ? tenderedNumber : null,
        mark_paid: payNow === 'paid',
        due_date: payNow === 'later' ? dueDate : null,
        ...(usesSplitPayment ? { payment_legs: splitPayment.legs } : {}),
        ...parcels.checkout,
        client_reference_id: clientReferenceId.current,
      };
      return restaurantApi.billOrder(id!, payload);
    },
    onSuccess: async (result) => {
      toast.success(`Billed as ${result.invoice_number}`);
      void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
      void queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.setQueryData<RestaurantOrder>(['restaurant', 'order', id], (current) => current ? {
        ...current, status: 'billed', invoice_id: result.invoice_id, held_at: null,
      } : current);
      router.dismissTo(order.data?.order_type === 'takeaway' ? '/takeaway' : '/tables');
      router.push(`/invoice/${result.invoice_id}`);
      if (autoPrintReceipt) {
        const printed = await printInvoiceReceipt(result.invoice_id).catch((err: unknown) => ({ ok: false as const, message: errorMessage(err) }));
        if (printed.ok) toast.success('Receipt sent to printer');
        else toast.warning(printed.message);
      }
    },
    onError: (err) => {
      toast.error(errorMessage(err, 'Could not bill this order'));
      // e.g. parcel charges turned off from another device — show what the server accepts now.
      void queryClient.invalidateQueries({ queryKey: ['settings', 'business-preferences'] });
    },
  });

  const attachCustomer = useMutation({
    mutationFn: (customerId: string) => restaurantApi.updateOrder(id!, { customer_id: customerId }),
    onSuccess: (updated) => queryClient.setQueryData(['restaurant', 'order', id], updated),
    onError: (error) => toast.error(errorMessage(error, 'Could not select this customer')),
  });

  const o = order.data!;
  const dueDateValid = /^\d{4}-\d{2}-\d{2}$/.test(dueDate);
  const tenderedShort = changeDue !== null && changeDue < 0;
  const blocked = o.status !== 'open' || attachCustomer.isPending || (payNow === 'later' && (!dueDateValid || !o.customer_id)) || (usesSplitPayment ? !splitPayment.valid : tenderedShort);

  return (
    <StackFrame>
      <Header title="Checkout" subtitle={`${orderLocationLabel(o.table_name, 'Takeaway')} · ${o.order_number}`} back />
      <KeyboardAvoidingView behavior="height" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: gutter, gap: space.lg }} keyboardShouldPersistTaps="handled">
          <View style={[styles.columns, isTablet && { flexDirection: 'row', alignItems: 'flex-start' }]}>
            <Card style={[{ gap: space.sm }, isTablet && { flex: 1 }]}>
              <Row style={{ gap: space.sm, marginBottom: 4 }}>
                <IconTile name="shopping-bag" size={32} />
                <AppText variant="subheading" style={{ flex: 1 }}>
                  Items
                </AppText>
              </Row>
              {o.items
                .filter((i) => !i.is_cancelled)
                .map((item) => (
                  <Row key={item.id} style={{ justifyContent: 'space-between', gap: space.md }}>
                    <View style={styles.qty}>
                      <Text style={styles.qtyText}>{formatQuantity(item.quantity)}</Text>
                    </View>
                    <AppText style={{ flex: 1 }} numberOfLines={2}>
                      {item.product_name}
                    </AppText>
                    <AppText variant="mono">{money(item.line_total)}</AppText>
                  </Row>
                ))}
              <View style={styles.dashed} />
              <Line label="Subtotal" value={money(totals.subtotal)} />
              {discount > 0 ? <Line label="Discount" value={`− ${money(discount)}`} color="#047857" /> : null}
              <Line label="Tax" value={money(totals.taxAmount)} />
              {parcels.control ? <ParcelCard {...parcels.control} /> : null}
              {parcelCount > 0 ? <Line label={`Parcel charges (${parcelCount})`} value={money(totals.parcelCharge)} /> : null}
              <Row style={styles.payable}>
                <AppText variant="subheading" color={colors.accentForeground}>
                  Payable
                </AppText>
                <AppText variant="title" color={colors.accentForeground} style={{ fontVariant: ['tabular-nums'] }}>
                  {money(payable)}
                </AppText>
              </Row>
            </Card>

            <Card style={[{ gap: space.lg }, isTablet && { flex: 1 }]}>
              {splitPaymentsEnabled && <Button title={usesSplitPayment ? 'Use one payment method' : 'Split payment'} variant="outline" onPress={splitPayment.toggle} />}
              {usesSplitPayment ? <SplitPaymentFields split={splitPayment} methods={methods} /> : <>
              <View style={{ gap: space.sm }}>
                <AppText variant="label" color={colors.mutedForeground}>
                  Payment method
                </AppText>
                <PaymentMethodTiles methods={methods.length ? methods : (['cash'] as PaymentMethod[])} value={paymentMethod} onChange={setMethod} />
              </View>

              {paymentMethod === 'cash' ? (
                <Field
                  label="Amount received (optional)"
                  icon="dollar-sign"
                  value={tendered}
                  onChangeText={setTendered}
                  keyboardType="decimal-pad"
                  placeholder={payable.toFixed(2)}
                  error={tenderedShort ? `Received is ${money(-changeDue!)} short of the bill.` : null}
                  hint={changeDue !== null && changeDue >= 0 ? `Change due: ${money(changeDue)}` : undefined}
                />
              ) : (
                <Field
                  label={`${METHOD_LABELS[paymentMethod]} reference (optional)`}
                  icon="hash"
                  value={reference}
                  onChangeText={setReference}
                  autoCapitalize="characters"
                  placeholder="Transaction / approval number"
                />
              )}
              </>}

              <View style={{ gap: space.sm }}>
                <AppText variant="label" color={colors.mutedForeground}>
                  Discount
                </AppText>
                <Segmented
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'flat', label: '₹ Flat' },
                    { value: 'percent', label: '% Percent' },
                  ]}
                  value={discountType}
                  onChange={setDiscountType}
                />
                {discountType !== 'none' ? (
                  <Field
                    value={discountValue}
                    onChangeText={setDiscountValue}
                    keyboardType="decimal-pad"
                    placeholder={discountType === 'percent' ? 'e.g. 10' : 'e.g. 50'}
                  />
                ) : null}
              </View>

              {canBillUnpaid ? (
                <View style={{ gap: space.sm }}>
                  <AppText variant="label" color={colors.mutedForeground}>
                    Payment
                  </AppText>
                  <Segmented
                    options={[
                      { value: 'paid', label: 'Paid now' },
                      { value: 'later', label: 'Pay later (tab)' },
                    ]}
                    value={payNow}
                    onChange={setPayNow}
                  />
                  {payNow === 'later' ? <>
                    <Button title={o.customer_name ?? 'Choose customer'} icon="user" variant="outline" onPress={() => setCustomerPicker(true)} />
                    <Field
                      label="Due date"
                      value={dueDate}
                      onChangeText={setDueDate}
                      placeholder="YYYY-MM-DD"
                      error={dueDateValid ? null : 'Use the format YYYY-MM-DD.'}
                      hint="An unpaid bill needs a customer on the order and a due date."
                    />
                  </> : null}
                </View>
              ) : null}
            </Card>
          </View>
        </ScrollView>
        <View style={[styles.footer, { paddingHorizontal: gutter }]}>
          <Button
            title={usesSplitPayment ? 'Confirm split payment' : payNow === 'later' ? `Bill ${money(payable)} as unpaid` : `Collect ${money(payable)} & bill`}
            icon="check-circle"
            size="lg"
            loading={bill.isPending}
            disabled={blocked || parcels.pending}
            onPress={() => bill.mutate()}
            fullWidth
          />
        </View>
      </KeyboardAvoidingView>
      <CustomerSearchModal visible={customerPicker} onClose={() => setCustomerPicker(false)} onPick={(customer) => {
        setCustomerPicker(false);
        if (customer) attachCustomer.mutate(customer.id);
      }} />
    </StackFrame>
  );
}

function Line({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <AppText color={colors.mutedForeground}>{label}</AppText>
      <AppText color={color} style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </AppText>
    </Row>
  );
}

const styles = StyleSheet.create({
  columns: { gap: space.lg },
  footer: {
    paddingVertical: space.md,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    boxShadow: shadow.bar,
  },
  qty: { minWidth: 30, height: 26, paddingHorizontal: 6, borderRadius: 8, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  qtyText: { fontFamily: fonts.bold, fontSize: 13, color: colors.accentForeground, fontVariant: ['tabular-nums'] },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: colors.border, marginVertical: space.sm },
  payable: { justifyContent: 'space-between', marginTop: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.accent },
});
