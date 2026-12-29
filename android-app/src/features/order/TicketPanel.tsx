import { ParcelCard, type ParcelControl } from '~/features/billing/CheckoutForm';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useMemo } from 'react';
import type { Kot, OrderItem, RestaurantOrder } from '@/features/restaurant/api';
import { kitchenNoteLines } from '@/features/restaurant/lib/useKotNotes';
import { lineDetails } from '@/features/restaurant/lib/lineDetails';
import { ProductThumb } from '~/components/ProductThumb';
import { groupOrderItems, type OrderLineGroup } from './orderLines';
import { useMenuProducts } from './useMenu';
import { AppText, Badge, Button, Card, Divider, EmptyState, IconTile, Row, SectionHeader, Stepper, formatQuantity } from '~/components/ui';
import { dateTime, money } from '~/lib/format';
import { useBusinessLabels } from '~/lib/modules';
import { colors, fonts, kotStatusStyle, radius, shadow, space } from '~/theme';

export interface TicketActions {
  onIncrement: (group: OrderLineGroup) => void;
  onDecrement: (group: OrderLineGroup) => void;
  onNote: (group: OrderLineGroup) => void;
  onEditOptions: (item: OrderItem) => void;
  onSendKot: () => void;
  onReprintKot: (kot: Kot) => void;
  onCancelKot: (kot: Kot) => void;
  onCancelOrder?: () => void;
  onCancelSentItem?: (item: OrderItem) => void;
  onPrintBill: () => void;
  onCheckout: () => void;
}

export function unsentCount(order: RestaurantOrder): number {
  return order.items.reduce((sum, item) => sum + (item.is_cancelled ? 0 : Math.max(0, item.quantity - item.sent_quantity)), 0);
}

function kitchenBadge(group: OrderLineGroup) {
  if (group.unsent === 0) return <Badge label="Sent" icon="check" background={colors.successSoft} foreground="#047857" />;
  if (group.sent > 0) {
    return (
      <Badge
        label={`${formatQuantity(group.sent)} sent · ${formatQuantity(group.unsent)} new`}
        dot={colors.warning}
        background={colors.warningSoft}
        foreground="#B45309"
      />
    );
  }
  return <Badge label="New" dot={colors.warning} background={colors.warningSoft} foreground="#B45309" />;
}

/** One ticket row: every line for the same item, price and note, as "× qty". */
function GroupRow({
  group,
  imageUrl,
  editable,
  actions,
}: {
  group: OrderLineGroup;
  imageUrl: string | null;
  editable: boolean;
  actions: TicketActions;
}) {
  const item = group.items.find((line) => line.quantity > line.sent_quantity);
  const notes = kitchenNoteLines(group.items[0]);
  const details = lineDetails(group.items[0]?.fulfillment_mode, group.items[0]?.modifier_snapshot, true);
  return (
    <View style={styles.item}>
      <ProductThumb name={group.name} imageUrl={imageUrl} size={48} radius={12} />
      <View style={{ flex: 1, gap: 4 }}>
        <Row style={{ alignItems: 'flex-start', gap: 8 }}>
          <AppText variant="subheading" numberOfLines={2} style={{ flex: 1, fontSize: 14, lineHeight: 18 }}>
            {group.name}
          </AppText>
          <Text style={styles.amount}>{money(group.lineTotal)}</Text>
        </Row>
        {details.map((detail) => <AppText key={detail} variant="caption">{detail}</AppText>)}
        <Row style={{ gap: 6, flexWrap: 'wrap' }}>
          <AppText variant="caption">
            {money(group.unitPrice)} × {formatQuantity(group.quantity)}
          </AppText>
          {kitchenBadge(group)}
        </Row>
        {notes.length ? (
          <Row style={{ gap: 4 }}>
            <Feather name="message-square" size={12} color={colors.mutedForeground} />
            <AppText variant="caption" numberOfLines={2} style={{ flex: 1 }}>
              {notes.join('\n')}
            </AppText>
          </Row>
        ) : null}
        {editable ? (
          <Row style={{ justifyContent: 'space-between', gap: 8, marginTop: 2 }}>
            <View style={{ gap: 6 }}>
              {item && <Pressable onPress={() => actions.onEditOptions(item)} hitSlop={6} accessibilityRole="button" style={styles.noteLink}>
                <Feather name="sliders" size={11} color={colors.primary} />
                <AppText variant="caption" color={colors.primary}>Edit options</AppText>
              </Pressable>}
              {group.unsent > 0 && <Pressable onPress={() => actions.onNote(group)} hitSlop={6} accessibilityRole="button" style={styles.noteLink}>
                <Feather name="edit-3" size={11} color={colors.primary} />
                <AppText variant="caption" color={colors.primary}>{notes.length ? 'Edit note' : 'Add note'}</AppText>
              </Pressable>}
            </View>
            <Stepper size="sm" value={group.quantity} onDecrement={() => actions.onDecrement(group)} onIncrement={() => actions.onIncrement(group)} />
          </Row>
        ) : null}
      </View>
    </View>
  );
}

function KotRow({ kot, canCancel, actions }: { kot: Kot; canCancel: boolean; actions: TicketActions }) {
  const status = kotStatusStyle[kot.status];
  const failed = kot.print_status === 'failed';
  const live = kot.status !== 'served' && kot.status !== 'cancelled';
  return (
    <View style={[styles.kot, failed && { borderColor: '#FCD34D', backgroundColor: '#FFFDF5' }]}>
      <Row style={{ justifyContent: 'space-between', gap: 8 }}>
        <Row style={{ gap: 8, flexShrink: 1 }}>
          <IconTile name="clipboard" tint={status.foreground} size={30} />
          <AppText variant="subheading">{kot.parent_kot_id ? 'Cancellation · ' : ''}{kot.kot_number}</AppText>
          <Badge label={status.label} background={status.background} foreground={status.foreground} />
        </Row>
        <AppText variant="caption">{dateTime(kot.created_at)}</AppText>
      </Row>
      <AppText variant="caption" numberOfLines={3}>
        {kot.items.map((i) => `${formatQuantity(i.quantity)} × ${i.product_name}`).join(', ')}
      </AppText>
      {failed ? (
        <Row style={{ gap: 6 }}>
          <Feather name="alert-triangle" size={13} color={colors.warning} />
          <AppText variant="caption" color="#92400E" style={{ flex: 1 }}>
            {"Didn't print"}{kot.last_print_error ? `: ${kot.last_print_error}` : ''}
          </AppText>
        </Row>
      ) : kot.print_count > 0 ? (
        <AppText variant="caption">Printed {kot.print_count}×</AppText>
      ) : kot.parent_kot_id && kot.print_status === 'pending' ? (
        <AppText variant="caption">Print pending</AppText>
      ) : null}
      {kot.status !== 'cancelled' ? (
        <Row style={{ gap: space.sm }}>
          <Button title={failed ? 'Retry print' : 'Reprint'} icon="printer" size="sm" variant={failed ? 'primary' : 'outline'} onPress={() => actions.onReprintKot(kot)} />
          {canCancel && live && !kot.parent_kot_id ? <Button title="Cancel KOT" size="sm" variant="ghost" onPress={() => actions.onCancelKot(kot)} /> : null}
        </Row>
      ) : kot.cancel_reason ? (
        <AppText variant="caption">Cancelled: {kot.cancel_reason}</AppText>
      ) : null}
    </View>
  );
}

export function TicketPanel({
  order,
  parcel,
  parcelCharge = 0,
  savingParcels = false,
  kotEnabled,
  canCancelKot,
  busy,
  actions,
  showActions = true,
}: {
  order: RestaurantOrder;
  parcel?: ParcelControl | null;
  parcelCharge?: number;
  savingParcels?: boolean;
  kotEnabled: boolean;
  canCancelKot: boolean;
  busy: { sendKot: boolean; printBill: boolean };
  actions: TicketActions;
  showActions?: boolean;
}) {
  const editable = order.status === 'open';
  const labels = useBusinessLabels();
  const groups = useMemo(() => groupOrderItems(order.items), [order.items]);
  const itemCount = groups.reduce((sum, g) => sum + g.quantity, 0);
  // Photos come from the menu (already loaded for the menu panel); order lines don't carry them.
  const menu = useMenuProducts();
  const images = useMemo(() => new Map((menu.data ?? []).map((p) => [p.id, p.image_url ?? null])), [menu.data]);
  const kots = [...order.kots].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const unsent = unsentCount(order);
  const totals = order.totals;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: space.md, gap: space.md, paddingBottom: space.xl }}>
        {groups.length === 0 ? (
          <EmptyState icon="shopping-bag" title="No items yet" message={`Tap items ${labels.onCatalog} to add them to this order.`} />
        ) : (
          <Card style={styles.box}>
            <Row style={styles.boxHeader}>
              <AppText variant="heading" style={{ fontSize: 16 }}>
                Order items
              </AppText>
              <Badge label={`${formatQuantity(itemCount)} item${itemCount === 1 ? '' : 's'}`} />
            </Row>
            {groups.map((group) => (
              <View key={group.key}>
                <Divider />
                <GroupRow group={group} imageUrl={images.get(group.productId) ?? null} editable={editable} actions={actions} />
                {editable && kotEnabled && canCancelKot && group.items.filter((item) => item.sent_quantity > 0).map((item) => (
                  <Button key={item.id} title={`Cancel / replace ${group.name}`} variant="ghost" size="sm" onPress={() => actions.onCancelSentItem?.(item)} />
                ))}
              </View>
            ))}
          </Card>
        )}

        {kotEnabled && kots.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <SectionHeader title={`Kitchen tickets · ${kots.length}`} />
            {kots.map((kot) => (
              <KotRow key={kot.id} kot={kot} canCancel={canCancelKot} actions={actions} />
            ))}
          </View>
        ) : null}
        {actions.onCancelOrder && <Button title="Cancel order" icon="x-circle" variant="outline" onPress={actions.onCancelOrder} />}
      </ScrollView>

      {showActions ? (
        <View style={styles.footer}>
          {parcel ? <ParcelCard {...parcel} /> : null}
          {totals ? (
            <Row style={{ alignItems: 'flex-end', justifyContent: 'space-between', gap: space.md }}>
              <View style={{ gap: 2 }}>
                <AppText variant="caption">
                  Subtotal {money(totals.subtotal)} · Tax {money(totals.tax_amount)}
                </AppText>
                <AppText variant="overline">Order total</AppText>
              </View>
              <AppText variant="title" color={colors.accentForeground} style={{ fontVariant: ['tabular-nums'] }}>
                {money(totals.total + parcelCharge)}
              </AppText>
            </Row>
          ) : null}
          {editable ? (
            <View style={{ gap: space.sm }}>
              {kotEnabled ? (
                <Button
                  title={unsent > 0 ? `Send to kitchen (${formatQuantity(unsent)})` : 'All items sent'}
                  icon="send"
                  size="lg"
                  disabled={unsent === 0}
                  loading={busy.sendKot}
                  onPress={actions.onSendKot}
                  fullWidth
                />
              ) : null}
              <Row style={{ gap: space.sm }}>
                <Button
                  title="Print bill"
                  icon="printer"
                  variant="outline"
                  disabled={groups.length === 0}
                  loading={busy.printBill}
                  onPress={actions.onPrintBill}
                  style={{ flex: 1 }}
                />
                <Button
                  title="Checkout"
                  icon="credit-card"
                  variant={kotEnabled ? 'secondary' : 'primary'}
                  iconRight={kotEnabled ? undefined : 'chevron-right'}
                  disabled={groups.length === 0 || savingParcels}
                  onPress={actions.onCheckout}
                  style={{ flex: 1 }}
                />
              </Row>
            </View>
          ) : (
            <Badge label={`Order ${order.status}`} style={{ alignSelf: 'center' }} />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { paddingVertical: 0, paddingHorizontal: space.md },
  item: { flexDirection: 'row', gap: space.md, paddingVertical: space.md },
  boxHeader: { justifyContent: 'space-between', paddingVertical: space.md },
  amount: { fontFamily: fonts.bold, fontSize: 15, color: colors.foreground, fontVariant: ['tabular-nums'] },
  noteLink: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' },
  kot: {
    gap: 8,
    padding: space.md,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.edge,
    backgroundColor: colors.card,
    boxShadow: shadow.sm,
  },
  footer: {
    gap: space.md,
    padding: space.md,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    boxShadow: shadow.bar,
  },
});
