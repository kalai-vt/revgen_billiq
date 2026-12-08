import { memo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import type { TableWithOrder } from '@/features/restaurant/api';
import { AppText, Badge, Row } from '~/components/ui';
import { money, timeAgo } from '~/lib/format';
import { colors, fonts, radius, shadow, tableStatusStyle } from '~/theme';
import { TableIllustration } from './TableIllustration';

/** Same labels as the web board (TablesPage.tsx): the floor shows whether food is ready, not
 * which ticket is in which state. */
const KITCHEN_STATE_LABELS: Record<'sent' | 'preparing' | 'ready' | 'served', string> = {
  sent: 'Sent to Kitchen',
  preparing: 'Preparing',
  ready: 'Food ready',
  served: 'Served',
};

export const TableCard = memo(function TableCard({
  table,
  busy,
  onPress,
  onLongPress,
  onRelease,
}: {
  table: TableWithOrder;
  busy: boolean;
  onPress: () => void;
  onLongPress: () => void;
  /** Shown as an "x" on a table that's in use — same as the web board's Release button. Omitted
   * for people who can't release tables (staff) and on free tables. */
  onRelease?: () => void;
}) {
  const status = tableStatusStyle[table.status];
  const foodReady = table.kitchen_state === 'ready';
  const hasOrder = !!table.active_order_id;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${table.name}, ${status.label}, ${table.seats} seats${table.active_order_number ? `, order ${table.active_order_number}` : ''}`}
      accessibilityHint="Opens the table's order. Long-press for more actions."
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={busy}
      style={({ pressed }) => [
        styles.card,
        { borderColor: status.border, backgroundColor: TINT[table.status] },
        pressed && styles.pressed,
        busy && { opacity: 0.6 },
      ]}
    >
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <TableIllustration status={table.status} size={72} />
        <View style={{ alignItems: 'flex-end', gap: 8 }}>
          {onRelease && !busy ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Release ${table.name}`}
              hitSlop={8}
              onPress={onRelease}
              style={({ pressed }) => [styles.release, pressed && styles.releasePressed]}
            >
              <Feather name="x" size={16} color={colors.destructive} />
            </Pressable>
          ) : null}
          {busy ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Row style={styles.seats} accessibilityLabel={`${table.seats} seats`}>
              <Feather name="users" size={12} color={colors.foreground} />
              <Text style={styles.seatsText}>{table.seats}</Text>
            </Row>
          )}
        </View>
      </Row>

      <View style={{ gap: 6 }}>
        <Text style={styles.name} numberOfLines={1}>
          {table.name}
        </Text>
        <Badge label={status.label} dot={status.dot} background={status.background} foreground={status.foreground} />
      </View>

      {hasOrder ? (
        <View style={{ gap: 2 }}>
          <Text style={styles.amount} numberOfLines={1}>
            {money(table.active_order_total)}
          </Text>
          <AppText variant="caption" numberOfLines={1}>
            {table.active_order_item_count} item{table.active_order_item_count === 1 ? '' : 's'}
            {table.active_order_opened_at ? ` · ${timeAgo(table.active_order_opened_at)}` : ''}
          </AppText>
          {table.kitchen_state ? (
            <Row style={[styles.kitchen, foodReady && styles.kitchenReady]}>
              <MaterialCommunityIcons name={foodReady ? 'bell-ring-outline' : 'chef-hat'} size={14} color={foodReady ? '#FFFFFF' : colors.primary} />
              <Text style={[styles.kitchenText, foodReady && { color: '#FFFFFF' }]} numberOfLines={1}>
                {KITCHEN_STATE_LABELS[table.kitchen_state]}
              </Text>
            </Row>
          ) : null}
        </View>
      ) : (
        <Row style={{ gap: 6 }}>
          <Feather name="plus-circle" size={15} color={colors.mutedForeground} />
          <AppText variant="caption">{table.status === 'available' ? 'Tap to start order' : 'Tap to open'}</AppText>
        </Row>
      )}
    </Pressable>
  );
});

/** A whisper of the status colour behind the card, like the floor plan in the mock. */
const TINT: Record<TableWithOrder['status'], string> = {
  available: '#FAFFFC',
  occupied: '#FFF8F8',
  reserved: '#FFFDF5',
  billing: '#F7FAFF',
  cleaning: '#FAFAFA',
};

const styles = StyleSheet.create({
  card: {
    flex: 1,
    minHeight: 200,
    margin: 6,
    padding: 14,
    gap: 10,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    backgroundColor: colors.card,
    boxShadow: shadow.sm,
    justifyContent: 'space-between',
  },
  pressed: { transform: [{ scale: 0.97 }], borderColor: colors.primary },
  name: { fontFamily: fonts.bold, fontSize: 19, letterSpacing: -0.3, color: colors.foreground },
  release: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#FBC9CC',
    boxShadow: shadow.sm,
  },
  releasePressed: { backgroundColor: colors.destructiveSoft },
  seats: { gap: 4, backgroundColor: 'rgba(36, 27, 94, 0.06)', borderRadius: radius.full, paddingHorizontal: 9, paddingVertical: 4 },
  seatsText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.foreground },
  amount: { fontFamily: fonts.bold, fontSize: 18, color: colors.foreground, fontVariant: ['tabular-nums'] },
  kitchen: {
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: 6,
    backgroundColor: colors.accent,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  kitchenReady: { backgroundColor: colors.success },
  kitchenText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.accentForeground },
});
