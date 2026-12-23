import { memo, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { Product } from '@/features/products/api';
import { searchLoadedProducts } from '@/features/products/lib/searchLoadedProducts';
import { AppText, Chip, EmptyState, ErrorState, Field, LoadingState, formatQuantity } from '~/components/ui';
import { ProductCover, ProductThumb } from '~/components/ProductThumb';
import { errorMessage, money } from '~/lib/format';
import { columnsFor } from '~/lib/layout';
import { useBusinessLabels } from '~/lib/modules';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { formatQuantityWithUnit, packLabel, unitSuffix } from '@/lib/units';
import { colors, fonts, radius, shadow, space } from '~/theme';
import { useCategories, useMenuProducts } from './useMenu';
import { ProductViewPicker, useProductView } from './productView';

const ALL = '__all__';
/** Items with no category, or whose category was deleted or switched off. */
const UNCATEGORISED = '__uncategorised__';
const noop = () => undefined;
const GRID_PAD = 7;
const CONTROL_HEIGHT = 34;

const ProductTile = memo(function ProductTile({
  product,
  quantityOnOrder,
  onAdd,
  onRemove,
  width,
  showPack,
  compact,
}: {
  product: Product;
  quantityOnOrder: number;
  onAdd: (product: Product, quantity?: number) => void;
  onRemove?: (product: Product) => void;
  width: number;
  /** Units & Loose Items is on: offer the product's pack (a 45 kg bag) as its own button. */
  showPack: boolean;
  compact: boolean;
}) {
  const inCart = quantityOnOrder > 0;
  const unit = unitSuffix(product.unit);
  const pack = showPack ? packLabel(product) : null;
  const onBill = unit ? formatQuantityWithUnit(quantityOnOrder, product.unit) : formatQuantity(quantityOnOrder);
  return (
    <View style={{ width, padding: 5 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Add ${unit ? `1 ${unit} of ` : ''}${product.name}, ${money(product.selling_price)}${unit ? ` per ${unit}` : ''}${inCart ? `, ${onBill} on the bill` : ''}`}
        onPress={() => onAdd(product)}
        style={({ pressed }) => [styles.tile, compact && styles.listTile, inCart && styles.tileActive, pressed && styles.tilePressed]}
      >
        <View>
          {compact ? <ProductThumb name={product.name} imageUrl={product.image_url} size={48} radius={10} /> : (
            <ProductCover name={product.name} imageUrl={product.image_url} aspectRatio={1.35} radius={12} />
          )}
          {!compact && inCart ? (
            <View style={styles.qtyBadge}>
              <Text style={styles.qtyText}>{onBill}</Text>
            </View>
          ) : null}
        </View>
        <View style={[styles.tileBody, compact && styles.listBody]}>
          <View style={compact ? styles.listDetails : { gap: 6 }}>
            <AppText variant="subheading" numberOfLines={2} style={[styles.name, compact && { minHeight: 0 }]}>
              {product.name}
            </AppText>
            <Text style={styles.price} numberOfLines={1}>
              {money(product.selling_price)}
              {unit ? <Text style={styles.perUnit}>/{unit}</Text> : null}
            </Text>
          </View>
          <View style={compact ? styles.listControls : { gap: 6 }}>
          {/* One control slot, same height either way so tiles in a row stay aligned: "+ Add" until
              the item is on the bill, then − qty + (the minus only exists once there is something
              to take off). */}
          {inCart && onRemove ? (
            <View style={styles.stepper}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove one ${product.name}`}
                hitSlop={6}
                onPress={() => onRemove(product)}
                style={({ pressed }) => [styles.stepButton, pressed && styles.stepButtonPressed]}
              >
                <Feather name="minus" size={16} color="#FFFFFF" />
              </Pressable>
              <Text style={styles.stepValue} numberOfLines={1} adjustsFontSizeToFit>
                {onBill}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Add one more ${product.name}`}
                hitSlop={6}
                onPress={() => onAdd(product)}
                style={({ pressed }) => [styles.stepButton, pressed && styles.stepButtonPressed]}
              >
                <Feather name="plus" size={16} color="#FFFFFF" />
              </Pressable>
            </View>
          ) : (
            <View style={[styles.addButton, inCart && styles.addButtonActive]}>
              <Feather name="plus" size={15} color={inCart ? '#FFFFFF' : colors.primary} />
              <Text style={[styles.addLabel, inCart && { color: '#FFFFFF' }]}>{inCart ? `Add · ${onBill}` : 'Add'}</Text>
            </View>
          )}
          {pack ? (
            // Sold loose and by the pack (Urea by the kg or a 45 kg bag): the card adds one unit,
            // this adds a whole pack.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add ${pack} of ${product.name}`}
              hitSlop={4}
              onPress={() => onAdd(product, product.pack_size ?? 1)}
              style={({ pressed }) => [styles.packButton, pressed && styles.stepButtonPressed]}
            >
              <Feather name="plus" size={13} color={colors.primary} />
              <Text style={styles.packLabel} numberOfLines={1}>
                {pack}
              </Text>
            </Pressable>
          ) : null}
          </View>
        </View>
      </Pressable>
    </View>
  );
});

/** Searchable, category-filtered photo menu. Tapping a card adds one unit — the same action as the
 * web Table Order page's product search panel; with `onRemove`, a card that is on the bill shows
 * a − qty + stepper. `bottomInset` leaves room for a floating bar. */
export function MenuPanel({
  width,
  quantities,
  onAdd,
  onRemove,
  disabled,
  bottomInset = 0,
}: {
  width: number;
  quantities: Map<string, number>;
  onAdd: (product: Product, quantity?: number) => void;
  onRemove?: (product: Product) => void;
  disabled?: boolean;
  bottomInset?: number;
}) {
  const products = useMenuProducts();
  const unitsModule = useFeatureFlag('units_of_measure');
  const labels = useBusinessLabels();
  const categories = useCategories();
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>(ALL);
  // The panel's real width (insets, borders) — `width` is only the first guess.
  const [measured, setMeasured] = useState(width);

  // Until the category list arrives every item counts as categorised, so nothing jumps tabs.
  const known = useMemo(() => (categories.data ? new Set(categories.data.map((c) => c.id)) : null), [categories.data]);
  const tabOf = useMemo(
    () => (p: Product) => (p.category_id && (!known || known.has(p.category_id)) ? p.category_id : UNCATEGORISED),
    [known],
  );

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products.data ?? []) map.set(tabOf(p), (map.get(tabOf(p)) ?? 0) + 1);
    return map;
  }, [products.data, tabOf]);

  const visible = useMemo(() => {
    const items = products.data ?? [];
    const categoryItems = categoryId === ALL ? items : items.filter((product) => tabOf(product) === categoryId);
    return searchLoadedProducts(categoryItems, query);
  }, [products.data, query, categoryId, tabOf]);

  const viewPicker = useProductView('grid');
  const compact = viewPicker.view === 'list';
  const inner = Math.max(0, measured - GRID_PAD * 2);
  const columns = compact ? 1 : columnsFor(inner, 158, 6);
  const tileWidth = Math.floor(inner / columns);
  const categoryList = (categories.data ?? []).filter((c) => (counts.get(c.id) ?? 0) > 0);
  const uncategorised = counts.get(UNCATEGORISED) ?? 0;

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setMeasured(e.nativeEvent.layout.width)}>
      <View style={{ paddingHorizontal: space.md, paddingTop: space.sm, gap: space.sm }}>
        <Field
          value={query}
          onChangeText={setQuery}
          placeholder="Search items, codes or barcodes"
          autoCorrect={false}
          returnKeyType="search"
          icon="search"
          right={
            query ? (
              <Pressable accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQuery('')} style={styles.clear}>
                <Feather name="x" size={14} color={colors.mutedForeground} />
              </Pressable>
            ) : null
          }
        />
        <View style={{ alignItems: 'flex-end' }}>
          <ProductViewPicker {...viewPicker} />
        </View>
        {categoryList.length > 0 || uncategorised > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingVertical: 6, paddingRight: space.md }}
            style={{ marginHorizontal: -2 }}
          >
            <Chip label="All" icon="grid" active={categoryId === ALL} count={products.data?.length} onPress={() => setCategoryId(ALL)} />
            {categoryList.map((c) => (
              <Chip key={c.id} label={c.name} active={categoryId === c.id} count={counts.get(c.id)} onPress={() => setCategoryId(c.id)} />
            ))}
            {uncategorised > 0 ? (
              <Chip
                label="Uncategorised"
                active={categoryId === UNCATEGORISED}
                count={uncategorised}
                onPress={() => setCategoryId(UNCATEGORISED)}
              />
            ) : null}
          </ScrollView>
        ) : null}
      </View>
      {products.isPending ? (
        <LoadingState label={`Loading ${labels.catalog.toLowerCase()}…`} />
      ) : products.error && !products.data ? (
        <ErrorState message={errorMessage(products.error)} onRetry={() => products.refetch()} />
      ) : (
        <FlatList
          key={`menu-${viewPicker.view}-${columns}`}
          data={visible}
          numColumns={columns}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          initialNumToRender={12}
          windowSize={7}
          contentContainerStyle={{ padding: GRID_PAD, paddingBottom: space.xxl + bottomInset }}
          renderItem={({ item }) => (
            <ProductTile
              product={item}
              width={tileWidth}
              quantityOnOrder={quantities.get(item.id) ?? 0}
              onAdd={disabled ? noop : onAdd}
              onRemove={onRemove ? (disabled ? noop : onRemove) : undefined}
              showPack={unitsModule}
              compact={compact}
            />
          )}
          ListEmptyComponent={
            <EmptyState
              icon="search"
              title={query ? 'No matching items' : 'No items in this category'}
              message={query ? `Nothing ${labels.onCatalog} matches “${query}”.` : `Add items from the ${labels.catalog} tab or BillIQ on the web.`}
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    padding: 6,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: colors.card,
    boxShadow: shadow.sm,
  },
  tileActive: { borderColor: colors.primary, backgroundColor: '#FBFAFF' },
  tilePressed: { transform: [{ scale: 0.97 }], backgroundColor: colors.accent },
  listTile: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm },
  listBody: { flexDirection: 'row', alignItems: 'center', padding: 0, paddingTop: 0, paddingHorizontal: 0, paddingBottom: 0 },
  listDetails: { flex: 1, gap: 3 },
  listControls: { width: 106, gap: 6 },
  tileBody: { flex: 1, gap: 6, paddingHorizontal: 4, paddingTop: 8, paddingBottom: 2, justifyContent: 'space-between' },
  name: { fontSize: 14, lineHeight: 18, minHeight: 36 },
  price: { fontFamily: fonts.bold, fontSize: 15, color: colors.foreground, fontVariant: ['tabular-nums'] },
  addButton: {
    height: CONTROL_HEIGHT,
    borderRadius: radius.md,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addButtonActive: { backgroundColor: colors.primary, boxShadow: shadow.primary },
  addLabel: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary },
  perUnit: { fontFamily: fonts.medium, fontSize: 12, color: colors.mutedForeground },
  packButton: {
    height: 30,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  packLabel: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary, flexShrink: 1 },
  stepper: {
    height: CONTROL_HEIGHT,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    boxShadow: shadow.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 3,
  },
  stepButton: { width: 34, height: CONTROL_HEIGHT - 6, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  stepButtonPressed: { backgroundColor: 'rgba(255,255,255,0.18)' },
  stepValue: { flex: 1, textAlign: 'center', color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 15, fontVariant: ['tabular-nums'] },
  qtyBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 28,
    height: 28,
    paddingHorizontal: 7,
    borderRadius: 14,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: shadow.primary,
  },
  qtyText: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 13, fontVariant: ['tabular-nums'] },
  clear: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
});
