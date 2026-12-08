import { Pressable, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { FloorLayout } from '@/features/restaurant/api';
import { NO_TABLE } from '@/features/pos/components/TableSelector';
import { Sheet } from '~/components/Sheet';
import { AppText, IconTile, Row } from '~/components/ui';
import { money } from '~/lib/format';
import { colors, radius, shadow, space, tableStatusStyle } from '~/theme';

/** The web Billing screen's TableSelector: "No table" (counter sale) or any table. Occupied tables
 * stay selectable on purpose — ringing up more for a running tab is ordinary, and the server
 * appends to that tab rather than opening a second order on the table. */
export function BillingTablePicker({
  visible,
  layout,
  value,
  onClose,
  onSelect,
}: {
  visible: boolean;
  layout: FloorLayout[];
  value: string;
  onClose: () => void;
  onSelect: (tableId: string) => void;
}) {
  return (
    <Sheet visible={visible} title="Choose table" onClose={onClose}>
      <Option
        selected={value === NO_TABLE}
        title="No table — counter sale"
        detail="A takeaway or walk-in bill"
        icon="shopping-bag"
        onPress={() => onSelect(NO_TABLE)}
      />
      {layout.map((group) => {
        const tables = group.tables.filter((t) => t.is_active);
        if (tables.length === 0) return null;
        return (
          <View key={group.floor?.id ?? 'no-floor'} style={{ gap: space.sm }}>
            {group.floor ? <AppText variant="overline">{group.floor.name}</AppText> : null}
            <View style={styles.grid}>
              {tables.map((table) => {
                const status = tableStatusStyle[table.status];
                const selected = value === table.id;
                return (
                  <Pressable
                    key={table.id}
                    onPress={() => onSelect(table.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.table,
                      { borderColor: selected ? colors.primary : status.border, backgroundColor: selected ? colors.accent : status.background },
                      selected && { boxShadow: shadow.primary },
                      pressed && { transform: [{ scale: 0.97 }] },
                    ]}
                  >
                    <Row style={{ justifyContent: 'space-between', gap: 4 }}>
                      <AppText variant="subheading" numberOfLines={1} style={{ flex: 1 }}>
                        {table.name}
                      </AppText>
                      {selected ? <Feather name="check-circle" size={16} color={colors.primary} /> : null}
                    </Row>
                    <Row style={{ gap: 5 }}>
                      <View style={[styles.dot, { backgroundColor: status.dot }]} />
                      <AppText variant="caption" numberOfLines={1}>
                        {table.active_order_id ? `Tab ${money(table.active_order_total)}` : status.label}
                      </AppText>
                    </Row>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </Sheet>
  );
}

function Option({ selected, title, detail, icon, onPress }: { selected: boolean; title: string; detail: string; icon: 'shopping-bag'; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={[styles.option, selected && { borderColor: colors.primary, backgroundColor: colors.accent }]}
    >
      <IconTile name={icon} solid={selected} size={40} />
      <View style={{ flex: 1 }}>
        <AppText variant="subheading">{title}</AppText>
        <AppText variant="caption">{detail}</AppText>
      </View>
      {selected ? <Feather name="check-circle" size={20} color={colors.primary} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  table: { width: 124, minHeight: 72, padding: 12, borderRadius: radius.xl, borderWidth: 1.5, gap: 6, justifyContent: 'space-between' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
});
