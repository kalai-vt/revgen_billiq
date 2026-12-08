import { Pressable, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import { Sheet } from '~/components/Sheet';
import { AppText, Button, EmptyState, LoadingState } from '~/components/ui';
import { colors, radius, space, tableStatusStyle } from '~/theme';

/** Pick a free table to move an order to (the web's TransferTableDialog). */
export function TablePickerModal({
  visible,
  currentTableId,
  busy,
  onCancel,
  onPick,
}: {
  visible: boolean;
  currentTableId: string | null;
  busy: boolean;
  onCancel: () => void;
  onPick: (tableId: string) => void;
}) {
  const layout = useQuery({ queryKey: ['restaurant', 'layout'], queryFn: restaurantApi.getLayout, enabled: visible });
  const tables = (layout.data ?? [])
    .flatMap((f) => f.tables.map((t) => ({ ...t, floorName: f.floor?.name ?? null })))
    .filter((t) => t.is_active && t.id !== currentTableId && t.status === 'available');

  return (
    <Sheet visible={visible} title="Move to another table" onClose={onCancel} maxWidth={480} footer={<Button title="Cancel" variant="outline" onPress={onCancel} fullWidth />}>
      {layout.isPending ? (
        <LoadingState />
      ) : tables.length === 0 ? (
        <EmptyState icon="grid" title="No free tables" message="Every other table is occupied, reserved or being cleaned." />
      ) : (
        <View style={styles.grid}>
          {tables.map((item) => (
            <Pressable
              key={item.id}
              disabled={busy}
              onPress={() => onPick(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Move to ${item.name}`}
              style={({ pressed }) => [
                styles.table,
                { borderColor: tableStatusStyle[item.status].border, backgroundColor: tableStatusStyle[item.status].background },
                pressed && { borderColor: colors.primary, transform: [{ scale: 0.97 }] },
                busy && { opacity: 0.6 },
              ]}
            >
              <AppText variant="subheading" numberOfLines={1}>
                {item.name}
              </AppText>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Feather name="users" size={11} color={colors.mutedForeground} />
                <AppText variant="caption" numberOfLines={1}>
                  {item.seats}
                  {item.floorName ? ` · ${item.floorName}` : ''}
                </AppText>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  table: { width: 124, minHeight: 72, padding: 12, gap: 6, borderRadius: radius.xl, borderWidth: 1.5, justifyContent: 'space-between' },
});
