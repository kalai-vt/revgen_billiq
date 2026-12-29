import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as posApi from '@/features/pos/api';
import type { HeldBill } from '@/features/pos/api';
import { Sheet } from '~/components/Sheet';
import { toast } from '~/components/toast';
import { AppText, Button, EmptyState, ErrorState, IconTile, Row } from '~/components/ui';
import { RESTAURANT_SYNC_INTERVAL_MS } from '@/features/restaurant/lib/sync';
import { dateTime, errorMessage } from '~/lib/format';
import { colors, radius, space } from '~/theme';

/** Bills parked with "Hold" — on any till, web or Android, since they're stored on the server. */
export function HeldBillsModal({ visible, onClose, onResume }: { visible: boolean; onClose: () => void; onResume: (bill: HeldBill) => void }) {
  const queryClient = useQueryClient();
  const held = useQuery({
    queryKey: ['held-bills'], queryFn: posApi.listHeldBills, enabled: visible,
    refetchInterval: visible ? RESTAURANT_SYNC_INTERVAL_MS : false,
  });
  const discard = useMutation({
    mutationFn: (id: string) => posApi.deleteHeldBill(id),
    onSuccess: () => {
      toast.success('Held bill discarded');
      void queryClient.invalidateQueries({ queryKey: ['held-bills'] });
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not discard that bill')),
  });

  return (
    <Sheet visible={visible} title="Held bills" onClose={onClose}>
      {held.isPending ? (
        <ActivityIndicator color={colors.primary} />
      ) : held.isError && !held.data ? (
        <ErrorState message={errorMessage(held.error, 'Could not load held bills')} onRetry={() => void held.refetch()} />
      ) : (held.data?.items.length ?? 0) === 0 ? (
        <EmptyState icon="pause-circle" title="No held bills" message="Use Hold on a counter sale to park it and serve the next customer." />
      ) : (
        held.data!.items.map((bill) => (
          <View key={bill.id} style={styles.row}>
            <IconTile name="pause-circle" tint={colors.warning} size={40} />
            <Pressable style={{ flex: 1 }} onPress={() => onResume(bill)}>
              <AppText variant="subheading">
                {bill.customer_name || 'Walk-in'} · {bill.lines.length} item{bill.lines.length === 1 ? '' : 's'}
              </AppText>
              <AppText variant="caption">
                {dateTime(bill.created_at)} · by {bill.created_by_name}
              </AppText>
            </Pressable>
            <Row style={{ gap: space.xs }}>
              <Button title="Resume" icon="play" size="sm" onPress={() => onResume(bill)} />
              <Button
                icon="trash-2"
                size="sm"
                variant="ghost"
                accessibilityLabel="Discard held bill"
                onPress={() =>
                  Alert.alert('Discard this held bill?', undefined, [
                    { text: 'Keep', style: 'cancel' },
                    { text: 'Discard', style: 'destructive', onPress: () => discard.mutate(bill.id) },
                  ])
                }
              />
            </Row>
          </View>
        ))
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border },
});
