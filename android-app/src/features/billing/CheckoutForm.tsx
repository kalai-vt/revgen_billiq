import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { CartTotals } from '@/features/pos/lib/calc';
import type { GstBill } from '@/features/pos/lib/gstCalc';
import type { CheckoutElementKey } from '@/features/pos/lib/checkoutElements';
import type { DiscountType, PaymentMethod, PaymentType } from '@/features/pos/api';
import { AppText, Button, Card, Chip, Divider, Field, IconTile, Row, Segmented, Stepper, type IconName } from '~/components/ui';
import { money } from '~/lib/format';
import { colors, fonts, radius, shadow, space } from '~/theme';

export interface CheckoutState {
  customerName: string;
  customerPhone: string;
  customerId: string | null;
  discountType: DiscountType;
  discountValue: string;
  /** null = each line taxed at its own product rate (the web's default); a number overrides all lines. */
  taxOverride: string | null;
  paymentType: PaymentType;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  amountTendered: string;
  paidNow: string;
  dueDate: string;
}

/** Most parcels one bill can carry — the server refuses more (InvoiceCreate.parcel_count). */
export const MAX_PARCELS = 99;

const METHOD_LABELS: Record<PaymentMethod, string> = { cash: 'Cash', card: 'Card', upi: 'UPI' };
const METHOD_ICONS: Record<PaymentMethod, IconName | null> = { cash: null, card: 'credit-card', upi: 'smartphone' };
const TYPE_LABELS: Record<PaymentType, string> = { paid: 'Paid', partial: 'Partial', credit: 'Credit' };

/** Exact amount, then the next round notes above it — the quick-cash buttons market POS apps show. */
function quickAmounts(total: number): number[] {
  if (total <= 0) return [];
  const out: number[] = [];
  for (const step of [10, 100, 500, 2000]) {
    const value = Math.ceil(total / step) * step;
    if (value > total && !out.includes(value)) out.push(value);
  }
  return out.slice(0, 3);
}

function SectionCard({ icon, tint, title, right, children }: { icon: IconName; tint: string; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <Card style={{ gap: space.md }}>
      <Row style={{ gap: space.sm }}>
        <IconTile name={icon} tint={tint} size={32} />
        <AppText variant="subheading" style={{ flex: 1 }}>
          {title}
        </AppText>
        {right}
      </Row>
      {children}
    </Card>
  );
}

/** The web Billing screen's CheckoutPanel controls, each shown only when the tenant's Checkout
 * Elements settings (and modules) allow it. */
export function CheckoutForm({
  state,
  set,
  totals,
  visible,
  paymentTypes,
  paymentMethods,
  splitPaymentActive,
  splitPaymentControls,
  onFindCustomer,
  parcel,
}: {
  state: CheckoutState;
  set: (patch: Partial<CheckoutState>) => void;
  totals: CartTotals;
  visible: (key: CheckoutElementKey) => boolean;
  paymentTypes: PaymentType[];
  paymentMethods: PaymentMethod[];
  splitPaymentActive?: boolean;
  splitPaymentControls?: ReactNode;
  onFindCustomer: () => void;
  /** Present only while the shop has parcel charges on (More > Other settings). */
  parcel?: ParcelControl | null;
}) {
  const tendered = Number(state.amountTendered) || 0;
  const changeDue = state.paymentMethod === 'cash' && state.paymentType === 'paid' && tendered > 0 ? tendered - totals.total : null;
  const showTendered = !splitPaymentActive && state.paymentMethod === 'cash' && state.paymentType === 'paid' && visible('amount_tendered');
  const showReference = !splitPaymentActive && state.paymentMethod !== 'cash' && state.paymentType !== 'credit' && visible('payment_reference');
  const showMethods = !splitPaymentActive && state.paymentType !== 'credit' && paymentMethods.length > 0;
  const showPayment = !!splitPaymentControls || paymentTypes.length > 1 || showMethods || state.paymentType !== 'paid' || showReference || showTendered;

  return (
    <View style={{ gap: space.md }}>
      {visible('customer') || visible('phone') ? (
        <SectionCard
          icon="user"
          tint={colors.primary}
          title="Customer"
          right={<Button title="Find" icon="search" size="sm" variant="secondary" onPress={onFindCustomer} />}
        >
          <View style={{ gap: space.sm }}>
            {visible('customer') ? (
              <Field
                icon="user"
                value={state.customerName}
                onChangeText={(customerName) => set({ customerName, customerId: null })}
                placeholder="Customer name"
              />
            ) : null}
            {visible('phone') ? (
              <Field
                icon="phone"
                value={state.customerPhone}
                onChangeText={(customerPhone) => set({ customerPhone })}
                placeholder="Mobile number"
                keyboardType="phone-pad"
              />
            ) : null}
          </View>
        </SectionCard>
      ) : null}

      {visible('discount') || visible('tax') ? (
        <SectionCard icon="percent" tint={colors.warning} title="Discount & tax">
          {visible('discount') ? (
            <View style={{ gap: space.sm }}>
              <AppText variant="label" color={colors.mutedForeground}>
                Discount
              </AppText>
              <Segmented
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'flat', label: '₹ Flat' },
                  { value: 'percent', label: '% Off' },
                ]}
                value={state.discountType ?? 'none'}
                onChange={(v) => set({ discountType: v === 'none' ? null : v, discountValue: v === 'none' ? '' : state.discountValue })}
              />
              {state.discountType ? (
                <Field
                  icon={state.discountType === 'percent' ? 'percent' : 'tag'}
                  value={state.discountValue}
                  onChangeText={(discountValue) => set({ discountValue })}
                  keyboardType="decimal-pad"
                  placeholder={state.discountType === 'percent' ? 'e.g. 10' : 'e.g. 50'}
                />
              ) : null}
            </View>
          ) : null}

          {visible('discount') && visible('tax') ? <Divider /> : null}

          {visible('tax') ? (
            <View style={{ gap: space.sm }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <AppText variant="label" color={colors.mutedForeground}>
                  Tax %
                </AppText>
                {state.taxOverride !== null ? (
                  <Pressable onPress={() => set({ taxOverride: null })} hitSlop={8}>
                    <AppText variant="label" color={colors.primary}>
                      {"Use each item's rate"}
                    </AppText>
                  </Pressable>
                ) : null}
              </Row>
              <Field
                value={state.taxOverride ?? ''}
                onChangeText={(v) => set({ taxOverride: v.trim() === '' ? null : v })}
                keyboardType="decimal-pad"
                placeholder={`${totals.effectiveTaxPercentage}% (each item's own rate)`}
                hint={state.taxOverride === null ? 'Leave empty to tax each item at its own rate.' : 'Applies this rate to every item on the bill.'}
              />
            </View>
          ) : null}
        </SectionCard>
      ) : null}

      {showPayment ? (
        <SectionCard icon="credit-card" tint={colors.success} title="Payment">
          {paymentTypes.length > 1 ? (
            <Segmented options={paymentTypes.map((t) => ({ value: t, label: TYPE_LABELS[t] }))} value={state.paymentType} onChange={(paymentType) => set({ paymentType })} />
          ) : null}

          {showMethods ? (
            <PaymentMethodTiles methods={paymentMethods} value={state.paymentMethod} onChange={(paymentMethod) => set({ paymentMethod })} />
          ) : null}

          {splitPaymentControls}

          {state.paymentType === 'partial' && !splitPaymentActive ? (
            <Field label="Paid now (₹)" value={state.paidNow} onChangeText={(paidNow) => set({ paidNow })} keyboardType="decimal-pad" placeholder="0" />
          ) : null}
          {state.paymentType !== 'paid' ? (
            <Field
              label="Due date"
              icon="calendar"
              value={state.dueDate}
              onChangeText={(dueDate) => set({ dueDate })}
              placeholder="YYYY-MM-DD"
              hint="A bill not paid in full needs a customer and a due date."
            />
          ) : null}

          {showReference ? (
            <Field
              label={`${METHOD_LABELS[state.paymentMethod]} reference (optional)`}
              icon="hash"
              value={state.paymentReference}
              onChangeText={(paymentReference) => set({ paymentReference })}
              autoCapitalize="characters"
              placeholder="Transaction / approval number"
            />
          ) : null}

          {showTendered ? (
            <View style={{ gap: space.sm }}>
              <Field
                label="Amount received"
                value={state.amountTendered}
                onChangeText={(amountTendered) => set({ amountTendered })}
                keyboardType="decimal-pad"
                placeholder={totals.total.toFixed(2)}
                error={changeDue !== null && changeDue < 0 ? `${money(-changeDue)} short of the bill.` : null}
              />
              {totals.total > 0 ? (
                <Row style={{ gap: space.sm, flexWrap: 'wrap' }}>
                  <Chip
                    label="Exact"
                    active={tendered > 0 && tendered === totals.total}
                    onPress={() => set({ amountTendered: totals.total.toFixed(2) })}
                  />
                  {quickAmounts(totals.total).map((value) => (
                    <Chip key={value} label={`₹${value}`} active={tendered === value} onPress={() => set({ amountTendered: String(value) })} />
                  ))}
                </Row>
              ) : null}
              {changeDue !== null && changeDue >= 0 && visible('change_due') ? (
                <Row style={styles.change}>
                  <AppText variant="label" color="#047857">
                    Change due
                  </AppText>
                  <AppText variant="heading" color="#047857">
                    {money(changeDue)}
                  </AppText>
                </Row>
              ) : null}
            </View>
          ) : null}
        </SectionCard>
      ) : null}

      <TotalsCard totals={totals} parcel={parcel} parcelCount={parcel?.count} />
    </View>
  );
}

export interface ParcelControl {
  count: number;
  perParcel: number;
  onChange: (count: number) => void;
}

export function ParcelCard({ count, perParcel, onChange }: ParcelControl) {
  return (
    <View style={{ gap: space.xs }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel="Add Parcel Charges"
        accessibilityState={{ checked: count > 0 }}
        onPress={() => onChange(count > 0 ? 0 : 1)}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.sm }}
      >
        <Feather name={count > 0 ? 'check-square' : 'square'} size={20} color={colors.primary} />
        <AppText style={{ fontFamily: fonts.medium }}>Add Parcel Charges</AppText>
      </Pressable>
      {count > 0 ? (
        <Row style={{ justifyContent: 'space-between' }}>
          <AppText variant="caption">{count} × {money(perParcel)}</AppText>
          <Stepper
            size="sm"
            noun="parcels"
            value={count}
            onDecrement={() => onChange(Math.max(1, count - 1))}
            onIncrement={() => onChange(Math.min(MAX_PARCELS, count + 1))}
          />
        </Row>
      ) : null}
    </View>
  );
}

/** Cash / Card / UPI as large tappable tiles. */
export function PaymentMethodTiles({
  methods,
  value,
  onChange,
}: {
  methods: PaymentMethod[];
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
}) {
  return (
    <Row style={{ gap: space.sm }}>
      {methods.map((m) => {
        const active = value === m;
        const icon = METHOD_ICONS[m];
        return (
          <Pressable
            key={m}
            accessibilityRole="button"
            accessibilityLabel={METHOD_LABELS[m]}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(m)}
            style={({ pressed }) => [styles.method, active && styles.methodActive, pressed && { transform: [{ scale: 0.97 }] }]}
          >
            <View style={[styles.methodIcon, active && { backgroundColor: colors.primary }]}>
              {icon ? (
                <Feather name={icon} size={17} color={active ? '#FFFFFF' : colors.mutedForeground} />
              ) : (
                <Text style={{ fontFamily: fonts.bold, fontSize: 17, color: active ? '#FFFFFF' : colors.mutedForeground }}>₹</Text>
              )}
            </View>
            <AppText variant="label" color={active ? colors.accentForeground : colors.foreground} style={{ fontFamily: fonts.semibold }}>
              {METHOD_LABELS[m]}
            </AppText>
            {active ? (
              <View style={styles.methodCheck}>
                <Feather name="check" size={10} color="#FFFFFF" />
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </Row>
  );
}

/** Subtotal / discount / tax / parcels / total, as on the printed bill. On a Multiple GST shop
 * (`gst` set) the tax line becomes the taxable value and CGST + SGST or IGST, as its bill prints. */
export function TotalsCard({
  totals,
  flat,
  parcelCount,
  parcel,
  gst,
}: {
  totals: CartTotals;
  flat?: boolean;
  parcelCount?: number;
  parcel?: ParcelControl | null;
  gst?: GstBill | null;
}) {
  return (
    <Card flat={flat} style={{ gap: 6 }}>
      <TotalRow label="Subtotal" value={money(totals.subtotal)} />
      {totals.discountAmount > 0 ? <TotalRow label="Discount" value={`− ${money(totals.discountAmount)}`} color="#047857" /> : null}
      {gst ? (
        <>
          <TotalRow label="Taxable value" value={money(gst.taxable)} />
          {gst.supplyType === 'intra' ? (
            <>
              <TotalRow label="CGST" value={money(gst.cgst)} />
              <TotalRow label="SGST" value={money(gst.sgst)} />
            </>
          ) : (
            <TotalRow label="IGST" value={money(gst.igst)} />
          )}
        </>
      ) : (
        <TotalRow label={`Tax (${totals.effectiveTaxPercentage}%)`} value={money(totals.taxAmount)} />
      )}
      {parcel ? <ParcelCard {...parcel} /> : null}
      {totals.parcelCharge > 0 ? (
        <TotalRow label={parcelCount ? `Parcel charges (${parcelCount})` : 'Parcel charges'} value={money(totals.parcelCharge)} />
      ) : null}
      <View style={styles.dashed} />
      <Row style={{ justifyContent: 'space-between' }}>
        <AppText variant="subheading">Total</AppText>
        <AppText variant="title" color={colors.accentForeground} style={{ fontVariant: ['tabular-nums'] }}>
          {money(totals.total)}
        </AppText>
      </Row>
    </Card>
  );
}

function TotalRow({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <AppText color={colors.mutedForeground}>{label}</AppText>
      <AppText color={color} style={{ fontFamily: fonts.medium, fontVariant: ['tabular-nums'] }}>
        {value}
      </AppText>
    </Row>
  );
}

const styles = StyleSheet.create({
  method: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  methodActive: { borderColor: colors.primary, backgroundColor: '#FAF8FF', boxShadow: shadow.sm },
  methodIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  methodCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  change: { justifyContent: 'space-between', backgroundColor: colors.successSoft, borderRadius: radius.lg, paddingHorizontal: space.md, paddingVertical: 10 },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: colors.border, marginVertical: 6 },
});
