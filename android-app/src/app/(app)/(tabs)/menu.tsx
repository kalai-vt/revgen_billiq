import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Switch, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as productsApi from '@/features/products/api';
import { useDebouncedProductSearch } from '@/features/products/hooks/useDebouncedProductSearch';
import * as categoriesApi from '@/features/categories/api';
import type { Category } from '@/features/categories/api';
import { useModifierCatalogAccess } from '@/features/restaurant/lib/useModifierCatalog';
import { BrandBar, ConnectionBanner, Header } from '~/components/chrome';
import { ProductCover, ProductThumb } from '~/components/ProductThumb';
import { TextPrompt } from '~/components/TextPrompt';
import { toast } from '~/components/toast';
import { AppText, Badge, Button, EmptyState, ErrorState, Field, IconTile, LoadingState, Row, Segmented } from '~/components/ui';
import { errorMessage, money } from '~/lib/format';
import { ProductViewPicker, useProductView } from '~/features/order/productView';
import { columnsFor, useLayout } from '~/lib/layout';
import { catalogIcon, useAndroidPart, useBusinessKind, useBusinessLabels } from '~/lib/modules';
import { hasRole, isManagerOrOwner, useAuthStore } from '~/lib/session';
import { colors, radius, shadow, space } from '~/theme';

const PAGE_SIZE = 100;

export default function MenuScreen() {
  const queryClient = useQueryClient();
  const { gutter, width } = useLayout();
  const viewPicker = useProductView('list');
  const grid = viewPicker.view === 'grid';
  const availableWidth = width - 2 * gutter;
  const columns = grid ? columnsFor(availableWidth + space.sm, 150 + space.sm, 5) : 1;
  const tileWidth = Math.floor((availableWidth - (columns - 1) * space.sm) / columns);
  const role = useAuthStore((s) => s.user?.role);
  const canEdit = isManagerOrOwner(role);
  const menuOptions = useModifierCatalogAccess();
  const canDelete = hasRole(role, 'owner');
  const categoriesEnabled = useAndroidPart('categories');
  // "Menu" for a Restaurant / Café; "Products" for a Retail shop.
  const kind = useBusinessKind();
  const labels = useBusinessLabels();

  const [tab, setTab] = useState<'products' | 'categories'>('products');
  const [query, setQuery] = useState('');
  const search = useDebouncedProductSearch(query);
  const [showInactive, setShowInactive] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | 'new' | null>(null);

  const products = useInfiniteQuery({
    queryKey: ['products', 'list', search, showInactive],
    queryFn: ({ pageParam }) =>
      productsApi.listProducts({
        page: pageParam,
        page_size: PAGE_SIZE,
        q: search || undefined,
        shortcuts: true,
        is_active: showInactive ? undefined : true,
        sort_by: 'name',
        sort_dir: 'asc',
      }),
    initialPageParam: 1,
    getNextPageParam: (page) => page.page * page.page_size < page.total ? page.page + 1 : undefined,
  });
  const items = useMemo(() => products.data?.pages.flatMap((page) => page.items) ?? [], [products.data]);
  const total = products.data?.pages[0]?.total;
  const categories = useQuery({
    queryKey: ['categories', 'all'],
    queryFn: async () => (await categoriesApi.listCategories()).items,
  });
  const categoryName = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c.name])), [categories.data]);

  function invalidateMenu() {
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    void queryClient.invalidateQueries({ queryKey: ['categories'] });
  }

  const saveCategory = useMutation({
    mutationFn: async (name: string) => {
      if (editingCategory === 'new') return categoriesApi.createCategory({ name });
      return categoriesApi.updateCategory((editingCategory as Category).id, { name });
    },
    onSuccess: (c) => {
      toast.success(`Saved ${c.name}`);
      setEditingCategory(null);
      invalidateMenu();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not save the category')),
  });

  const toggleCategory = useMutation({
    mutationFn: (c: Category) => categoriesApi.updateCategory(c.id, { is_active: !c.is_active }),
    onSuccess: invalidateMenu,
    onError: (err) => toast.error(errorMessage(err, 'Could not update the category')),
  });

  const deleteCategory = useMutation({
    mutationFn: (c: Category) => categoriesApi.deleteCategory(c.id),
    onSuccess: () => {
      toast.success('Category deleted');
      invalidateMenu();
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not delete the category')),
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'left', 'right']}>
      <ConnectionBanner />
      <BrandBar />
      <Header
        title={labels.catalog}
        icon={catalogIcon(kind)}
        subtitle={canEdit ? undefined : `View only — managers can edit ${labels.theCatalog}`}
        right={
          canEdit ? (
            <Button
              title="Add"
              icon="plus"
              size="sm"
              onPress={() => (tab === 'products' ? router.push('/product/new') : setEditingCategory('new'))}
            />
          ) : undefined
        }
      />
      {canEdit && (menuOptions.addons || menuOptions.instructions) && <View style={{ paddingHorizontal: gutter, paddingTop: space.xs }}>
        <Button title="Menu options" icon="sliders" variant="outline" size="sm" onPress={() => router.push('/menu-options')} />
      </View>}
      {categoriesEnabled ? (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.xs }}>
          <Segmented
            options={[
              { value: 'products', label: 'Items', icon: 'coffee' },
              { value: 'categories', label: 'Categories', icon: 'folder' },
            ]}
            value={tab}
            onChange={setTab}
            style={{ maxWidth: 420 }}
          />
        </View>
      ) : null}

      {tab === 'products' ? (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: gutter, paddingTop: space.md, gap: space.sm }}>
            <Field
              value={query}
              onChangeText={setQuery}
              placeholder="Search items"
              accessibilityLabel="Search items"
              autoCorrect={false}
              returnKeyType="search"
              icon="search"
              right={query ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQuery('')} style={styles.clear}>
                  <Feather name="x" size={14} color={colors.mutedForeground} />
                </Pressable>
              ) : null}
            />
            <Row style={{ justifyContent: 'space-between' }}>
              <AppText variant="overline">{total == null ? '' : `${total} item${total === 1 ? '' : 's'}`}</AppText>
              <ProductViewPicker {...viewPicker} />
            </Row>
            <Row style={{ justifyContent: 'flex-end' }}>
              <Row style={{ gap: 6 }}>
                <AppText variant="caption">Show inactive</AppText>
                <Switch accessibilityLabel="Show inactive" value={showInactive} onValueChange={setShowInactive} trackColor={{ true: colors.primary, false: colors.border }} thumbColor="#FFFFFF" />
              </Row>
            </Row>
          </View>
          {products.isPending ? (
            <LoadingState />
          ) : products.error && !products.data ? (
            <ErrorState message={errorMessage(products.error)} onRetry={() => products.refetch()} />
          ) : (
            <FlatList
              key={`${viewPicker.view}-${columns}`}
              data={items}
              numColumns={columns}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(p) => p.id}
              columnWrapperStyle={columns > 1 ? { gap: space.sm } : undefined}
              contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: space.xs, paddingBottom: space.xxl, gap: space.sm }}
              refreshControl={<RefreshControl refreshing={products.isRefetching} onRefresh={() => void products.refetch()} colors={[colors.primary]} />}
              onEndReachedThreshold={0.4}
              onEndReached={() => {
                if (products.hasNextPage && !products.isFetching && !products.isFetchNextPageError) void products.fetchNextPage();
              }}
              ListFooterComponent={products.isFetchingNextPage ? <ActivityIndicator color={colors.primary} /> : products.isFetchNextPageError ? (
                <Button title="Retry loading items" variant="outline" onPress={() => void products.fetchNextPage()} />
              ) : undefined}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole={canEdit ? 'button' : undefined}
                  disabled={!canEdit}
                  onPress={() => router.push(`/product/${item.id}`)}
                  style={({ pressed }) => [styles.row, grid && { width: tileWidth, flexDirection: 'column', alignItems: 'stretch', gap: space.sm }, !item.is_active && { opacity: 0.7 }, pressed && styles.rowPressed]}
                >
                  {grid ? <ProductCover name={item.name} imageUrl={item.image_url} radius={12} /> : (
                    <ProductThumb name={item.name} imageUrl={item.image_url} size={56} radius={14} />
                  )}
                  <View style={{ flex: 1, gap: 4 }}>
                    <AppText variant="subheading" numberOfLines={grid ? 2 : 1}>
                      {item.name}
                    </AppText>
                    <Row style={{ gap: 6, flexWrap: 'wrap' }}>
                      <Badge
                        label={(item.category_id && categoryName.get(item.category_id)) || item.category_name || 'Uncategorised'}
                        background={colors.muted}
                        foreground={colors.mutedForeground}
                      />
                      <AppText variant="caption">Tax {item.tax_rate_percent}%</AppText>
                      {!item.is_active ? <Badge label="Inactive" background={colors.destructiveSoft} foreground={colors.destructive} /> : null}
                    </Row>
                  </View>
                  <View style={grid ? styles.gridPrice : { alignItems: 'flex-end', gap: 4 }}>
                    <AppText variant="subheading" style={{ fontVariant: ['tabular-nums'] }}>
                      {money(item.selling_price)}
                    </AppText>
                    {canEdit ? <Feather name="chevron-right" size={16} color={colors.subtle} /> : null}
                  </View>
                </Pressable>
              )}
              ListEmptyComponent={<EmptyState icon="book-open" title={search ? 'No matching items' : 'No items yet'} message={!search && canEdit ? `Tap Add to create your first ${kind === 'food' ? 'menu item' : 'product'}.` : undefined} />}
            />
          )}
        </View>
      ) : (
        <FlatList
          data={categories.data ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: space.md, paddingBottom: space.xxl, gap: space.sm }}
          refreshControl={<RefreshControl refreshing={categories.isRefetching} onRefresh={() => void categories.refetch()} colors={[colors.primary]} />}
          renderItem={({ item }) => (
            <Row style={[styles.row, !item.is_active && { opacity: 0.75 }]}>
              <IconTile name="folder" tint={item.is_active ? colors.primary : colors.mutedForeground} size={40} />
              <View style={{ flex: 1 }}>
                <AppText variant="subheading">{item.name}</AppText>
                <AppText variant="caption">{item.is_active ? `Shown ${labels.onCatalog}` : `Hidden from ${labels.theCatalog}`}</AppText>
              </View>
              {canEdit ? (
                <>
                  <Switch
                    value={item.is_active}
                    onValueChange={() => toggleCategory.mutate(item)}
                    trackColor={{ true: colors.primary, false: colors.border }}
                    thumbColor="#FFFFFF"
                    accessibilityLabel={`${item.name} active`}
                  />
                  <Button icon="edit-2" variant="ghost" size="sm" accessibilityLabel={`Rename ${item.name}`} onPress={() => setEditingCategory(item)} />
                  {canDelete ? (
                    <Button
                      icon="trash-2"
                      variant="ghost"
                      size="sm"
                      accessibilityLabel={`Delete ${item.name}`}
                      onPress={() =>
                        Alert.alert(`Delete ${item.name}?`, 'Items in this category become uncategorised.', [
                          { text: 'Keep', style: 'cancel' },
                          { text: 'Delete', style: 'destructive', onPress: () => deleteCategory.mutate(item) },
                        ])
                      }
                    />
                  ) : null}
                </>
              ) : null}
            </Row>
          )}
          ListEmptyComponent={categories.isPending ? <LoadingState /> : <EmptyState icon="folder" title="No categories yet" />}
        />
      )}

      <TextPrompt
        visible={editingCategory !== null}
        title={editingCategory === 'new' ? 'New category' : 'Rename category'}
        initialValue={editingCategory && editingCategory !== 'new' ? editingCategory.name : ''}
        placeholder="e.g. Starters"
        required
        busy={saveCategory.isPending}
        onCancel={() => setEditingCategory(null)}
        onSubmit={(name) => saveCategory.mutate(name)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  gridPrice: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4 },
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
  clear: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
});
