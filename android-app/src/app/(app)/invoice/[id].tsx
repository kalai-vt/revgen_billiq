import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as posApi from '@/features/pos/api';
import { Header, StackFrame } from '~/components/chrome';
import { toast } from '~/components/toast';
import { AppText, Badge, Button, Card, ErrorState, LoadingState, Row, SectionHeader, type IconName } from '~/components/ui';
import { dateTime, errorMessage, money } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { printInvoiceReceipt } from '~/lib/printing/receipt';
import { formatQuantityWithUnit } from '@/lib/units';
import { colors, fonts, gradient, radius, space } from '~/theme';

const STATUS_BADGE: Record<string, { bg: string; fg: string }> = {
  paid: { bg: colors.successSoft, fg: '#047857' },
  pending: { bg: colors.warningSoft, fg: '#B45309' },
  partial: { bg: colors.infoSoft, fg: '#1D4ED8' },
  cancelled: { bg: colors.destructiveSoft, fg: colors.destructive },
  refunded: { bg: colors.muted, fg: colors.mutedForeground },
};

export default function InvoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { gutter } = useLayout();
  const invoice = useQuery({ queryKey: ['invoices', 'detail', id], queryFn: () => posApi.getInvoice(id!), enabled: !!id });

  const print = useMutation({
    mutationFn: () => printInvoiceReceipt(id!),
    onSuccess: (result) => (result.ok ? toast.success('Receipt sent to printer') : toast.warning(result.message)),
    onError: (err) => toast.error(errorMessage(err, 'Could not print the receipt')),
  });

  if (invoice.isPending) {
    return (
      <StackFrame>
        <Header title="Invoice" back />
        <LoadingState />
      </StackFrame>
    );
  }
  if (!invoice.data) {
    return (
      <StackFrame>
        <Header title="Invoice" back />
        <ErrorState message={errorMessage(invoice.error)} onRetry={() => invoice.refetch()} />
      </StackFrame>
    );
  }

  const inv = invoice.data;
  const badge = STATUS_BADGE[inv.status] ?? STATUS_BADGE.pending;

  return (
    <StackFrame>
      <Header
        title={inv.invoice_number}
        subtitle={dateTime(inv.created_at)}
        back
        right={<Button icon="printer" title="Print" variant="outline" size="sm" loading={print.isPending} onPress={() => print.mutate()} />}
      />
      <ScrollView contentContainerStyle={{ padding: gutter, paddingTop: space.xs, gap: space.lg, maxWidth: 720, width: '100%', alignSelf: 'center', paddingBottom: space.xxl }}>
        <View style={styles.hero}>
          <View style={styles.ring} />
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <Text style={styles.heroLabel}>Invoice total</Text>
            <Badge label={inv.status.toUpperCase()} background={badge.bg} foreground={badge.fg} />
          </Row>
          <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>
            {money(inv.total_amount)}
          </Text>
          <Row style={{ gap: 6, flexWrap: 'wrap' }}>
            <HeroPill icon="credit-card" label={inv.payment_method === 'split' ? 'Split payment' : inv.payment_method.toUpperCase()} />
            {inv.payment_reference ? <HeroPill icon="hash" label={inv.payment_reference} /> : null}
            {inv.customer_name ? <HeroPill icon="user" label={inv.customer_name} /> : null}
          </Row>
        </View>

        {inv.outstanding_amount > 0 ? (
          <Row style={[styles.notice, { backgroundColor: colors.warningSoft }]}>
            <Feather name="clock" size={15} color="#B45309" />
            <AppText variant="label" color="#B45309" style={{ flex: 1 }}>
              Outstanding {money(inv.outstanding_amount)}
              {inv.due_date ? ` · due ${inv.due_date}` : ''}
            </AppText>
          </Row>
        ) : null}
        {inv.change_due ? (
          <Row style={[styles.notice, { backgroundColor: colors.successSoft }]}>
            <Feather name="corner-down-left" size={15} color="#047857" />
            <AppText variant="label" color="#047857" style={{ flex: 1 }}>
              Change given: {money(inv.change_due)}
            </AppText>
          </Row>
        ) : null}

        <Card style={{ gap: space.sm }}>
          <SectionHeader title={`${inv.items.length} item${inv.items.length === 1 ? '' : 's'}`} style={{ marginBottom: 4 }} />
          {inv.items.map((item) => (
            <Row key={item.id} style={{ justifyContent: 'space-between', gap: space.md }}>
              <View style={styles.qty}>
                <Text style={styles.qtyText}>{formatQuantityWithUnit(item.quantity, item.unit)}</Text>
              </View>
              <AppText style={{ flex: 1 }} numberOfLines={2}>
                {item.product_name}
              </AppText>
              <AppText variant="mono">{money(item.line_total)}</AppText>
            </Row>
          ))}
          <View style={styles.dashed} />
          <Total label="Subtotal" value={money(inv.subtotal)} />
          {inv.discount_amount > 0 ? <Total label="Discount" value={`− ${money(inv.discount_amount)}`} /> : null}
          {inv.supply_type ? (
            // A Multiple GST bill: its own stored split, CGST + SGST or IGST.
            <>
              <Total label="Taxable value" value={money(inv.taxable_amount)} />
              {inv.supply_type === 'intra' ? (
                <>
                  <Total label="CGST" value={money(inv.cgst_amount ?? 0)} />
                  <Total label="SGST" value={money(inv.sgst_amount ?? 0)} />
                </>
              ) : (
                <Total label="IGST" value={money(inv.igst_amount ?? 0)} />
              )}
            </>
          ) : (
            <Total label={`Tax${inv.tax_percentage ? ` (${inv.tax_percentage}%)` : ''}`} value={money(inv.tax_amount)} />
          )}
          {(inv.parcel_charge ?? 0) > 0 ? <Total label={`Parcel charges (${inv.parcel_count ?? 0})`} value={money(inv.parcel_charge)} /> : null}
          <Row style={{ justifyContent: 'space-between', marginTop: space.xs }}>
            <AppText variant="subheading">Total</AppText>
            <AppText variant="heading" color={colors.accentForeground}>
              {money(inv.total_amount)}
            </AppText>
          </Row>
        </Card>

        <View style={{ gap: space.sm }}>
          <Button title="Print receipt" icon="printer" size="lg" loading={print.isPending} onPress={() => print.mutate()} fullWidth />
          <Button title="Back to tables" icon="grid" variant="outline" onPress={() => router.dismissTo('/tables')} fullWidth />
        </View>
      </ScrollView>
    </StackFrame>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <AppText color={colors.mutedForeground}>{label}</AppText>
      <AppText style={{ fontVariant: ['tabular-nums'] }}>{value}</AppText>
    </Row>
  );
}

function HeroPill({ icon, label }: { icon: IconName; label: string }) {
  return (
    <Row style={styles.pill}>
      <Feather name={icon} size={11} color="#FFFFFF" />
      <Text style={styles.pillText} numberOfLines={1}>
        {label}
      </Text>
    </Row>
  );
}

const styles = StyleSheet.create({
  hero: {
    borderRadius: radius.xxl,
    padding: space.xl,
    gap: space.sm,
    backgroundColor: colors.primary,
    backgroundImage: gradient.brand,
    boxShadow: '0px 14px 32px rgba(108, 71, 255, 0.3)',
    overflow: 'hidden',
  },
  ring: { position: 'absolute', right: -50, bottom: -90, width: 200, height: 200, borderRadius: 100, borderWidth: 28, borderColor: 'rgba(255, 255, 255, 0.08)' },
  heroLabel: { fontFamily: fonts.medium, fontSize: 13, color: 'rgba(255, 255, 255, 0.85)' },
  heroValue: { fontFamily: fonts.bold, fontSize: 34, lineHeight: 40, letterSpacing: -1, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  pill: { gap: 5, backgroundColor: 'rgba(255, 255, 255, 0.16)', borderRadius: radius.full, paddingHorizontal: 10, paddingVertical: 4, maxWidth: '100%' },
  pillText: { fontFamily: fonts.medium, fontSize: 12, color: '#FFFFFF' },
  notice: { gap: 8, padding: space.md, borderRadius: radius.lg },
  qty: { minWidth: 30, height: 26, paddingHorizontal: 6, borderRadius: 8, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  qtyText: { fontFamily: fonts.bold, fontSize: 13, color: colors.accentForeground, fontVariant: ['tabular-nums'] },
  dashed: { borderTopWidth: 1, borderStyle: 'dashed', borderColor: colors.border, marginVertical: space.sm },
});
