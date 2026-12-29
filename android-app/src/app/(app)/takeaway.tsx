import { router } from 'expo-router';
import { FlatList, RefreshControl, View } from 'react-native';
import { useTakeawayBills } from '@/features/restaurant/lib/useTakeawayBills';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { Header, StackFrame } from '~/components/chrome';
import { AppText, Button, Card, EmptyState, ErrorState, Field, LoadingState, Row } from '~/components/ui';
import { dateTime, errorMessage, money } from '~/lib/format';
import { useAndroidPart } from '~/lib/modules';
import { useLayout } from '~/lib/layout';
import { colors, space } from '~/theme';

export default function TakeawayScreen() {
  const restaurant = useFeatureFlag('restaurant');
  const billing = useAndroidPart('billing');
  return restaurant && billing ? <TakeawayBills /> : <StackFrame><Header title="Takeaway" back /><EmptyState title="Takeaway is unavailable" /></StackFrame>;
}

function TakeawayBills() {
  const { gutter } = useLayout();
  const { bills, choose, input, setInput, page, setPage, hasNextPage } = useTakeawayBills((id) => router.push(`/order/${id}`));
  const error = choose.error ?? bills.error;
  return (
    <StackFrame>
      <Header title="Takeaway" subtitle={bills.data?.open_count ? `Open bills (${bills.data.open_count})` : undefined} back />
      <View style={{ paddingHorizontal: gutter, gap: space.sm, paddingBottom: space.sm }}>
        <Button title="New takeaway order" icon="plus" disabled={choose.isPending} onPress={() => choose.mutate(null)} />
        <Field accessibilityLabel="Search takeaway bills" placeholder="Search by order number or customer" value={input} onChangeText={setInput} />
      </View>
      {error && <ErrorState message={errorMessage(error)} onRetry={() => { choose.reset(); void bills.refetch(); }} />}
      {bills.isPending ? <LoadingState /> : (
        <FlatList
          data={bills.data?.items ?? []}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: gutter, gap: space.sm }}
          refreshControl={<RefreshControl refreshing={bills.isRefetching} onRefresh={() => void bills.refetch()} colors={[colors.primary]} />}
          renderItem={({ item }) => <Card style={{ gap: space.sm }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <AppText variant="subheading">{item.order_number}</AppText>
              <AppText variant="caption">{item.held ? 'Held' : 'Open'}</AppText>
            </Row>
            <AppText>{item.item_count} items · {money(item.total)}{item.customer_name ? ` · ${item.customer_name}` : ''}</AppText>
            <AppText variant="caption">Updated {dateTime(item.updated_at)}</AppText>
            <Button title="Resume bill" variant="outline" disabled={choose.isPending} onPress={() => choose.mutate(item.id)} />
          </Card>}
          ListEmptyComponent={<EmptyState title="No takeaway bills found" />}
          ListFooterComponent={page > 0 || hasNextPage ? <Row style={{ gap: space.sm, justifyContent: 'flex-end' }}>
            <Button title="Previous" variant="outline" disabled={!page || bills.isFetching} onPress={() => setPage(page - 1)} />
            <Button title="Next" variant="outline" disabled={!hasNextPage || bills.isFetching} onPress={() => setPage(page + 1)} />
          </Row> : undefined}
        />
      )}
    </StackFrame>
  );
}
