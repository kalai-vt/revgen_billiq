import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import * as posApi from '@/features/pos/api';
import { Header, StackFrame } from '~/components/chrome';
import { AppText, Badge, EmptyState, ErrorState, Field, IconTile, LoadingState } from '~/components/ui';
import { dateTime, errorMessage, money } from '~/lib/format';
import { useLayout } from '~/lib/layout';
import { colors, radius, shadow, space } from '~/theme';

const PAGE_SIZE = 25;

export default function InvoicesScreen() {
  const { gutter } = useLayout();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');

  const invoices = useInfiniteQuery({
    queryKey: ['invoices', 'list', submitted],
    queryFn: ({ pageParam }) =>
      posApi.listInvoices({ page: pageParam, page_size: PAGE_SIZE, q: submitted || undefined, sort_by: 'created_at', sort_dir: 'desc' }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.page_size < last.total ? last.page + 1 : undefined),
  });

  const items = invoices.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <StackFrame>
      <Header title="Invoices" back />
      <View style={{ paddingHorizontal: gutter, paddingTop: space.xs, paddingBottom: space.sm }}>
        <Field
          value={query}
          onChangeText={setQuery}
          placeholder="Search invoice number or customer"
          returnKeyType="search"
          icon="search"
          onSubmitEditing={() => setSubmitted(query.trim())}
          right={
            <Pressable accessibilityLabel="Search" hitSlop={8} onPress={() => setSubmitted(query.trim())} style={styles.go}>
              <Feather name="arrow-right" size={16} color="#FFFFFF" />
            </Pressable>
          }
        />
      </View>
      {invoices.isPending ? (
        <LoadingState />
      ) : invoices.error && items.length === 0 ? (
        <ErrorState message={errorMessage(invoices.error)} onRetry={() => invoices.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: space.xs, paddingBottom: space.xxl, gap: space.sm }}
          onEndReached={() => invoices.hasNextPage && !invoices.isFetchingNextPage && invoices.fetchNextPage()}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={invoices.isRefetching} onRefresh={() => void invoices.refetch()} colors={[colors.primary]} />}
          renderItem={({ item }) => (
            <Pressable onPress={() => router.push(`/invoice/${item.id}`)} style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
              <IconTile name="file-text" tint={item.status === 'paid' ? colors.success : colors.warning} size={42} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="subheading" numberOfLines={1}>
                  {item.invoice_number}
                </AppText>
                <AppText variant="caption" numberOfLines={1}>
                  {dateTime(item.created_at)}
                  {item.customer_name ? ` · ${item.customer_name}` : ''}
                </AppText>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <AppText variant="subheading" style={{ fontVariant: ['tabular-nums'] }}>
                  {money(item.total_amount)}
                </AppText>
                <Badge
                  label={item.status}
                  background={item.status === 'paid' ? colors.successSoft : colors.warningSoft}
                  foreground={item.status === 'paid' ? '#047857' : '#B45309'}
                />
              </View>
            </Pressable>
          )}
          ListEmptyComponent={<EmptyState icon="file-text" title={submitted ? 'No matching invoices' : 'No invoices yet'} />}
        />
      )}
    </StackFrame>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.edge,
    boxShadow: shadow.sm,
  },
  rowPressed: { backgroundColor: colors.muted, transform: [{ scale: 0.99 }] },
  go: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
});
