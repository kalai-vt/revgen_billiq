import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as restaurantApi from '@/features/restaurant/api';
import type { Kot, KotStatus } from '@/features/restaurant/api';
import { kitchenTicketAction } from '@/features/restaurant/lib/kitchenWorkflow';
import { getBusinessPreferences } from '@/features/settings/api';
import { BrandBar, ConnectionBanner, Header } from '~/components/chrome';
import { toast } from '~/components/toast';
import { AppText, Badge, Button, Card, EmptyState, ErrorState, LoadingState, Row, Segmented, formatQuantity } from '~/components/ui';
import { errorMessage, timeAgo } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { SYNC_INTERVAL_MS } from '~/lib/query';
import { holdSession } from '~/lib/sessionLock';
import { colors, fonts, kotStatusStyle, radius, space } from '~/theme';

const COLUMNS: { status: KotStatus; label: string; accent: string }[] = [
  { status: 'pending', label: 'Pending', accent: '#F59E0B' },
  { status: 'preparing', label: 'Preparing', accent: '#3B82F6' },
  { status: 'ready', label: 'Ready', accent: '#10B981' },
];

function KotCard({ kot, busy, action, onAdvance, accent }: {
  kot: Kot;
  busy: boolean;
  action: ReturnType<typeof kitchenTicketAction>;
  onAdvance: () => void;
  accent: string;
}) {
  const status = kotStatusStyle[kot.status];
  return (
    <Card style={styles.kot}>
      <View style={[styles.kotStrip, { backgroundColor: accent }]} />
      <Row style={{ justifyContent: 'space-between', gap: space.sm }}>
        <AppText variant="heading" style={{ fontSize: 17 }}>
          {kot.parent_kot_id ? 'Cancellation · ' : ''}{kot.kot_number}
        </AppText>
        <Row style={styles.age}>
          <Feather name="clock" size={11} color={colors.mutedForeground} />
          <AppText variant="caption" style={{ fontSize: 11 }}>
            {timeAgo(kot.created_at)}
          </AppText>
        </Row>
      </Row>
      <View style={{ gap: 8 }}>
        {kot.items.map((item) => (
          <Row key={item.id} style={{ gap: 10, alignItems: 'flex-start' }}>
            <View style={styles.qty}>
              <Text style={styles.qtyText}>{formatQuantity(item.quantity)}</Text>
            </View>
            <View style={{ flex: 1, paddingTop: 3 }}>
              <AppText variant="subheading" style={{ fontSize: 14 }}>
                {item.product_name}
              </AppText>
              {item.notes ? (
                <AppText variant="caption" color="#B45309">
                  ↳ {item.notes}
                </AppText>
              ) : null}
            </View>
          </Row>
        ))}
      </View>
      {kot.notes ? (
        <Row style={styles.note}>
          <Feather name="message-square" size={12} color="#B45309" />
          <AppText variant="caption" color="#B45309" style={{ flex: 1 }}>
            {kot.notes}
          </AppText>
        </Row>
      ) : null}
      {action ? (
        <Button
          title={action.label}
          accessibilityLabel={action.label}
          icon={action.next === 'served' ? 'check-circle' : action.next === 'ready' ? 'check' : 'play'}
          size="md"
          variant={kot.status === 'ready' ? 'outline' : 'primary'}
          loading={busy}
          onPress={onAdvance}
        />
      ) : (
        <Badge label={status.label} background={status.background} foreground={status.foreground} />
      )}
    </Card>
  );
}

export default function KitchenScreen() {
  // A kitchen display is watched, not touched: it stays signed in while it's on screen, and the
  // 10-minute idle lock starts counting when someone leaves this tab.
  useFocusEffect(useCallback(() => holdSession(), []));
  const queryClient = useQueryClient();
  const { isTablet, isLandscape, gutter } = useLayout();
  const [column, setColumn] = useState<KotStatus>('pending');
  const [advancingId, setAdvancingId] = useState<string | null>(null);
  const preferences = useQuery({
    queryKey: ['settings', 'business-preferences'],
    queryFn: getBusinessPreferences,
    refetchInterval: SYNC_INTERVAL_MS,
  });
  const simplified = preferences.data?.simplified_kitchen_workflow ?? false;

  const kots = useQuery({
    queryKey: ['restaurant', 'kots'],
    queryFn: () => restaurantApi.listKots(),
    refetchInterval: SYNC_INTERVAL_MS,
  });

  const advance = useMutation({
    mutationFn: ({ kotId, status }: { kotId: string; status: KotStatus }) => restaurantApi.setKotStatus(kotId, status),
    onMutate: ({ kotId }) => setAdvancingId(kotId),
    onSuccess: (kot) => {
      if (kot.status === 'ready') toast.success(`${kot.kot_number} is ready`);
      if (kot.status === 'served' && simplified) toast.success(`${kot.kot_number} completed`);
      void queryClient.invalidateQueries({ queryKey: ['restaurant'] });
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not update that ticket')),
    onSettled: () => setAdvancingId(null),
  });

  const live = (kots.data ?? [])
    .filter((k) => k.status !== 'cancelled' && k.status !== 'served')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const byStatus = (status: KotStatus) =>
    live.filter((k) => k.status === status);

  function list(items: Kot[]) {
    return (
      <FlatList
        data={items}
        keyExtractor={(k) => k.id}
        contentContainerStyle={{ gap: space.md, padding: space.md, paddingBottom: space.xl }}
        refreshControl={<RefreshControl refreshing={kots.isRefetching && !kots.isPending} onRefresh={() => void kots.refetch()} colors={[colors.primary]} />}
        renderItem={({ item }) => {
          const action = kitchenTicketAction(item.status, simplified, !!item.parent_kot_id);
          return (
            <KotCard
              kot={item}
              accent={COLUMNS.find((c) => c.status === item.status)?.accent ?? colors.border}
              busy={advancingId === item.id}
              action={action}
              onAdvance={() => {
                if (action) advance.mutate({ kotId: item.id, status: action.next });
              }}
            />
          );
        }}
        ListEmptyComponent={<EmptyState icon="coffee" title="All clear" message="New kitchen tickets show up here automatically." />}
      />
    );
  }

  const sideBySide = isTablet && isLandscape;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'left', 'right']}>
      <ConnectionBanner />
      <BrandBar />
      <Header title="Kitchen" icon="chef-hat" subtitle={`${live.length} open ticket${live.length === 1 ? '' : 's'}`} />
      {kots.isPending ? (
        <LoadingState label="Loading tickets…" />
      ) : kots.error && !kots.data ? (
        <ErrorState message={errorMessage(kots.error)} onRetry={() => kots.refetch()} />
      ) : simplified ? (
        list(live)
      ) : sideBySide ? (
        <Row style={{ flex: 1, alignItems: 'stretch', gap: space.md, padding: gutter }}>
          {COLUMNS.map((c) => (
            <View key={c.status} style={styles.column}>
              <Row style={styles.columnHeader}>
                <View style={[styles.columnDot, { backgroundColor: c.accent }]} />
                <AppText variant="subheading" style={{ flex: 1 }}>
                  {c.label}
                </AppText>
                <View style={[styles.columnCount, { backgroundColor: `${c.accent}22` }]}>
                  <Text style={[styles.columnCountText, { color: c.accent }]}>{byStatus(c.status).length}</Text>
                </View>
              </Row>
              {list(byStatus(c.status))}
            </View>
          ))}
        </Row>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: gutter, paddingBottom: space.xs }}>
            <Segmented
              options={COLUMNS.map((c) => ({ value: c.status, label: `${c.label} (${byStatus(c.status).length})` }))}
              value={column}
              onChange={setColumn}
            />
          </View>
          {list(byStatus(column))}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  column: {
    flex: 1,
    backgroundColor: '#EEECF6',
    borderRadius: radius.xxl,
  },
  columnHeader: { gap: 8, paddingHorizontal: space.lg, paddingTop: space.md },
  columnDot: { width: 10, height: 10, borderRadius: 5 },
  columnCount: { minWidth: 28, height: 24, borderRadius: 12, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  columnCountText: { fontFamily: fonts.bold, fontSize: 13 },
  kot: { gap: space.md, padding: space.lg, paddingLeft: space.lg + 4 },
  kotStrip: { position: 'absolute', left: 0, top: 14, bottom: 14, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  age: { gap: 4, backgroundColor: colors.muted, borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  qty: { minWidth: 30, height: 26, paddingHorizontal: 6, borderRadius: 8, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  qtyText: { fontFamily: fonts.bold, fontSize: 14, color: colors.accentForeground, fontVariant: ['tabular-nums'] },
  note: { gap: 6, alignItems: 'flex-start', backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: 8 },
});
