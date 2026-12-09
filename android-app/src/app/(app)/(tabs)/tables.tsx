import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import type { SettableTableStatus, TableWithOrder } from '@/features/restaurant/api';
import { tableLabel } from '@/features/restaurant/lib/tableLabel';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { BrandBar, ConnectionBanner, Header, type McIconName } from '~/components/chrome';
import { Button, EmptyState, ErrorState, LoadingState } from '~/components/ui';
import { toast } from '~/components/toast';
import { TableCard } from '~/features/tables/TableCard';
import { SYNC_INTERVAL_MS } from '~/lib/query';
import { columnsFor, useLayout } from '~/lib/layout';
import { errorMessage, money } from '~/lib/format';
import { isManagerOrOwner, useAuthStore } from '~/lib/session';
import { useAndroidPartState, useBusinessLabels } from '~/lib/modules';
import { colors, fonts, gradient, radius, shadow, space, tableStatusStyle } from '~/theme';

const ALL = '__all__';

type SummaryKey = 'total' | 'occupied' | 'available' | 'reserved';

/** The four tiles above the floor (mock: Total / Occupied / Available / Reserved). Tapping one
 * filters the board to that state; tapping it again shows everything. */
const SUMMARY: { key: SummaryKey; label: string; icon: McIconName; tint: string; background: string }[] = [
  { key: 'total', label: 'Total', icon: 'table-chair', tint: '#15803D', background: '#ECFDF3' },
  { key: 'occupied', label: 'Occupied', icon: 'account-group-outline', tint: '#B91C1C', background: '#FEF0F0' },
  { key: 'available', label: 'Available', icon: 'seat-outline', tint: '#1D4ED8', background: '#EEF4FF' },
  { key: 'reserved', label: 'Reserved', icon: 'calendar-check-outline', tint: '#B45309', background: '#FFF8E6' },
];

function matchesSummary(table: TableWithOrder, key: SummaryKey): boolean {
  if (key === 'total') return true;
  if (key === 'occupied') return table.status === 'occupied' || table.status === 'billing';
  return table.status === key;
}

function FloorChip({ label, icon, active, onPress }: { label: string; icon: McIconName; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.floorChip, active && styles.floorChipActive, pressed && { transform: [{ scale: 0.97 }] }]}
    >
      <MaterialCommunityIcons name={icon} size={18} color={active ? '#FFFFFF' : colors.foreground} />
      <Text style={[styles.floorText, active && { color: '#FFFFFF' }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export default function TablesScreen() {
  const queryClient = useQueryClient();
  const { width, isTablet, gutter } = useLayout();
  const role = useAuthStore((s) => s.user?.role);
  const canRelease = useFeatureFlag('table_management') && isManagerOrOwner(role);
  const [floorId, setFloorId] = useState<string>(ALL);
  const [summaryFilter, setSummaryFilter] = useState<SummaryKey>('total');
  const [pendingTableId, setPendingTableId] = useState<string | null>(null);
  // Restaurant is not a plan default — an admin enables it per tenant (plus Tables under Android
  // App). Without it every table endpoint answers 402, so say why instead of showing an error.
  const restaurant = useAndroidPartState('tables');
  const labels = useBusinessLabels();

  const layout = useQuery({
    queryKey: ['restaurant', 'layout'],
    queryFn: restaurantApi.getLayout,
    refetchInterval: SYNC_INTERVAL_MS,
    enabled: restaurant.enabled,
  });

  const floors = useMemo(() => (layout.data ?? []).filter((f) => f.tables.length > 0 || f.floor), [layout.data]);
  const tables: TableWithOrder[] = useMemo(() => {
    const all = (layout.data ?? []).flatMap((f) => (floorId === ALL || f.floor?.id === floorId ? f.tables : []));
    return all.filter((t) => t.is_active);
  }, [layout.data, floorId]);

  const counts = useMemo(() => {
    const result = { available: 0, occupied: 0, reserved: 0, billing: 0, cleaning: 0 };
    for (const t of tables) result[t.status] += 1;
    return result;
  }, [tables]);
  const summaryCounts: Record<SummaryKey, number> = {
    total: tables.length,
    occupied: counts.occupied + counts.billing,
    available: counts.available,
    reserved: counts.reserved,
  };
  const shownTables = useMemo(() => tables.filter((t) => matchesSummary(t, summaryFilter)), [tables, summaryFilter]);

  function refreshBoard() {
    void queryClient.invalidateQueries({ queryKey: ['restaurant', 'layout'] });
  }

  const openOrder = useMutation({
    mutationFn: (table: TableWithOrder) => restaurantApi.createOrder({ order_type: 'dine_in', table_id: table.id }),
    onSuccess: (order) => {
      refreshBoard();
      router.push(`/order/${order.id}`);
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not open an order for this table')),
    onSettled: () => setPendingTableId(null),
  });

  const takeaway = useMutation({
    mutationFn: () => restaurantApi.createOrder({ order_type: 'takeaway' }),
    onSuccess: (order) => router.push(`/order/${order.id}`),
    onError: (err) => toast.error(errorMessage(err, 'Could not start a takeaway order')),
  });

  const setStatus = useMutation({
    mutationFn: ({ tableId, status }: { tableId: string; status: SettableTableStatus }) =>
      restaurantApi.setTableStatus(tableId, status),
    onSuccess: (table) => {
      toast.success(`${tableLabel(table.name)} marked ${tableStatusStyle[table.status].label.toLowerCase()}`);
      refreshBoard();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not change the table status')),
  });

  const release = useMutation({
    mutationFn: ({ tableId, cancelOrder }: { tableId: string; cancelOrder: boolean }) =>
      restaurantApi.releaseTable(tableId, cancelOrder),
    onSuccess: (table) => {
      toast.success(`${tableLabel(table.name)} released`);
      void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not release this table')),
  });

  /** Same rule as the web board: an occupied table opens the order already on it; a free one
   * starts a new order. Two live orders on one table must never happen. */
  function handleSelect(table: TableWithOrder) {
    if (table.active_order_id) {
      router.push(`/order/${table.active_order_id}`);
      return;
    }
    setPendingTableId(table.id);
    openOrder.mutate(table);
  }

  function handleLongPress(table: TableWithOrder) {
    const label = tableLabel(table.name);
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [];
    if (!table.active_order_id) {
      for (const status of ['available', 'reserved', 'cleaning'] as const) {
        if (status !== table.status) {
          buttons.push({ text: `Mark ${tableStatusStyle[status].label.toLowerCase()}`, onPress: () => setStatus.mutate({ tableId: table.id, status }) });
        }
      }
    }
    if (canRelease && table.status !== 'available') {
      buttons.push({
        text: 'Release table',
        style: 'destructive',
        onPress: () => confirmRelease(table),
      });
    }
    if (buttons.length === 0) return;
    buttons.push({ text: 'Close', style: 'cancel' });
    Alert.alert(label, table.active_order_number ? `Order ${table.active_order_number}` : undefined, buttons);
  }

  /** Mirrors the web ReleaseTableDialog: a tab with items is never discarded without saying so. */
  function confirmRelease(table: TableWithOrder) {
    const hasItems = (table.active_order_item_count ?? 0) > 0;
    const inKitchen = table.kitchen_state === 'sent' || table.kitchen_state === 'preparing' || table.kitchen_state === 'ready';
    const count = table.active_order_item_count ?? 0;
    Alert.alert(
      `Release ${tableLabel(table.name)}?`,
      hasItems
        ? `${tableLabel(table.name)} has an active order with ${count} item${count === 1 ? '' : 's'} worth ${money(table.active_order_total)}. ` +
            `Releasing the table will cancel that order${inKitchen ? ' and pull its kitchen ticket(s) — tell the kitchen to stop' : ''}. This can't be undone.`
        : 'This table has no items on it. Releasing it just makes it available again — the table itself is not deleted.',
      [
        { text: 'Keep table', style: 'cancel' },
        {
          text: hasItems ? 'Cancel order & release' : 'Release',
          style: 'destructive',
          onPress: () => release.mutate({ tableId: table.id, cancelOrder: hasItems }),
        },
      ],
    );
  }

  const columns = columnsFor(width - (isTablet ? 100 : 0) - gutter * 2, isTablet ? 180 : 150, 8);
  const occupiedCount = counts.occupied + counts.billing;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'left', 'right']}>
      <ConnectionBanner />
      <BrandBar />
      <Header
        title="Tables"
        icon="table-chair"
        subtitle={layout.dataUpdatedAt ? `${occupiedCount} of ${tables.length} in use · Live` : undefined}
        right={
          <Button
            title="Takeaway"
            icon="shopping-bag"
            variant="primary"
            size="sm"
            loading={takeaway.isPending}
            onPress={() => takeaway.mutate()}
            accessibilityLabel="New takeaway order"
          />
        }
      />

      {!restaurant.isLoading && !restaurant.enabled ? (
        <EmptyState
          icon="lock"
          title="Tables aren't switched on"
          message={`Tables, orders and kitchen tickets are switched on per account by RevGenAI. Contact RevGenAI support to turn on the Restaurant module for this app — billing, ${labels.catalog.toLowerCase()} and invoices keep working meanwhile.`}
          action={<Button title={`Open ${labels.catalog.toLowerCase()}`} variant="outline" onPress={() => router.navigate('/menu')} />}
        />
      ) : layout.isPending ? (
        <LoadingState label="Loading tables…" />
      ) : layout.error && !layout.data ? (
        <ErrorState message={errorMessage(layout.error)} onRetry={() => layout.refetch()} />
      ) : tables.length === 0 && floorId === ALL ? (
        <EmptyState
          icon="grid"
          title="No tables yet"
          message="Add floors and tables in BillIQ on the web (Restaurant › Table Setup). They appear here automatically."
        />
      ) : (
        <View style={{ flex: 1 }}>
          {floors.length > 1 ? (
            // flexGrow 0: a horizontal ScrollView otherwise stretches to fill the column and its
            // chips balloon into tall ovals.
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={[styles.floors, { paddingHorizontal: gutter }]}
            >
              <FloorChip label="All Floors" icon="layers-outline" active={floorId === ALL} onPress={() => setFloorId(ALL)} />
              {floors.map((f) =>
                f.floor ? (
                  <FloorChip
                    key={f.floor.id}
                    label={f.floor.name}
                    icon="office-building-outline"
                    active={floorId === f.floor.id}
                    onPress={() => setFloorId(f.floor!.id)}
                  />
                ) : null,
              )}
            </ScrollView>
          ) : null}
          <View style={[styles.summary, { marginHorizontal: gutter }]}>
            {SUMMARY.map((tile) => {
              const active = summaryFilter === tile.key && tile.key !== 'total';
              return (
                <Pressable
                  key={tile.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${summaryCounts[tile.key]} ${tile.label}${tile.key === 'total' ? ' tables' : ''}`}
                  onPress={() => setSummaryFilter(summaryFilter === tile.key ? 'total' : tile.key)}
                  style={({ pressed }) => [
                    styles.summaryTile,
                    { backgroundColor: tile.background },
                    active && { borderColor: tile.tint },
                    pressed && { transform: [{ scale: 0.97 }] },
                  ]}
                >
                  <MaterialCommunityIcons name={tile.icon} size={22} color={tile.tint} />
                  <Text style={[styles.summaryCount, { color: tile.tint }]}>{summaryCounts[tile.key]}</Text>
                  <Text style={[styles.summaryLabel, { color: tile.tint }]} numberOfLines={1}>
                    {tile.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <FlatList
            key={`cols-${columns}`}
            data={shownTables}
            numColumns={columns}
            keyExtractor={(t) => t.id}
            contentContainerStyle={{ paddingHorizontal: gutter - 6, paddingTop: 2, paddingBottom: space.xl }}
            refreshControl={<RefreshControl refreshing={layout.isRefetching && !layout.isPending} onRefresh={() => void layout.refetch()} colors={[colors.primary]} />}
            renderItem={({ item }) => (
              <TableCard
                table={item}
                busy={pendingTableId === item.id}
                onPress={() => handleSelect(item)}
                onLongPress={() => handleLongPress(item)}
                onRelease={canRelease && item.status !== 'available' ? () => confirmRelease(item) : undefined}
              />
            )}
            ListEmptyComponent={
              <EmptyState
                icon="grid"
                title={summaryFilter === 'total' ? 'No tables on this floor' : `No ${summaryFilter} tables`}
                action={summaryFilter !== 'total' ? <Button title="Show all tables" variant="outline" onPress={() => setSummaryFilter('total')} /> : undefined}
              />
            }
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  floors: { gap: 10, paddingTop: space.xs, paddingBottom: space.md, alignItems: 'center' },
  floorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.edge,
    boxShadow: shadow.sm,
  },
  floorChipActive: { backgroundColor: colors.primary, borderColor: colors.primary, backgroundImage: gradient.brand, boxShadow: shadow.primary },
  floorText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.foreground },
  summary: {
    flexDirection: 'row',
    gap: 8,
    padding: 8,
    marginBottom: space.sm,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    boxShadow: shadow.sm,
  },
  summaryTile: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: 10,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  summaryCount: { fontFamily: fonts.bold, fontSize: 20, fontVariant: ['tabular-nums'] },
  summaryLabel: { fontFamily: fonts.medium, fontSize: 12 },
});
