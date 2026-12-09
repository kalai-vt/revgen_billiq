import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Search, Plus } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { usePosProductSearch } from '@/features/pos/hooks/usePosProductSearch';
import { useProductConfig } from '@/features/settings/hooks/useProductConfig';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import * as categoriesApi from '@/features/categories/api';
import { productAvatarClasses, productInitial } from '@/features/pos/lib/productAvatar';
import type { PrimarySearchField } from '@/features/settings/api';
import type { Product } from '@/features/products/api';
import { apiErrorMessage } from '@/lib/query-error';
import { packLabel, unitSuffix } from '@/lib/units';
import { cn } from '@/lib/utils';

interface ProductSearchPanelProps {
  onAdd: (product: Product, quantity?: number) => void;
}

const SEARCH_PLACEHOLDER: Record<PrimarySearchField, string> = {
  name: 'Search products by name…',
  identifier_value: 'Search products by name or identifier…',
  barcode: 'Search products by name or barcode…',
  category: 'Search products by name or category…',
};

export function ProductSearchPanel({ onAdd }: ProductSearchPanelProps) {
  const { qInput, setQInput, categoryId, setCategoryId, data, isLoading, error } = usePosProductSearch();
  const { data: productConfig } = useProductConfig();
  const unitsEnabled = useFeatureFlag('units_of_measure');
  const { data: categoriesData } = useQuery({
    queryKey: ['categories', 'pos-filter'],
    queryFn: () => categoriesApi.listCategories({ sort_by: 'name', sort_dir: 'asc' }),
  });

  const categories = categoriesData?.items.filter((c) => c.is_active) ?? [];

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          // Intentional: this is the primary POS search box and the page exists to be
          // typed/scanned into immediately at checkout.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          placeholder={SEARCH_PLACEHOLDER[productConfig?.primary_search_field ?? 'identifier_value']}
          className="pl-8 text-xs"
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
        />
      </div>

      {categories.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          <CategoryPill label="All" active={categoryId === null} onClick={() => setCategoryId(null)} />
          {categories.map((category) => (
            <CategoryPill
              key={category.id}
              label={category.name}
              active={categoryId === category.id}
              onClick={() => setCategoryId(category.id)}
            />
          ))}
        </div>
      )}

      <div className="flex flex-1 gap-2 overflow-x-auto md:flex-col md:gap-1.5 md:overflow-x-visible md:overflow-y-auto md:scrollbar-thin">
        {isLoading &&
          Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-36 shrink-0 md:h-11 md:w-full md:shrink" />
          ))}
        {!isLoading && error && (
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load products"
            description={apiErrorMessage(error, 'Something went wrong loading products.')}
            className="w-full py-4"
          />
        )}
        {!isLoading && !error && data?.items.length === 0 && (
          <EmptyState icon={Search} title="No products found" className="w-full py-4" />
        )}
        {data?.items.map((product) => {
          const unit = unitSuffix(product.unit);
          const pack = unitsEnabled ? packLabel(product) : null;
          const tile = (
            <button
              key={product.id}
              type="button"
              onClick={() => onAdd(product)}
              aria-label={unit ? `Add 1 ${unit} of ${product.name}` : undefined}
              className="flex w-36 shrink-0 flex-col items-start gap-2 rounded-xl border bg-card px-3 py-2 text-left text-xs shadow-sm transition-colors hover:border-primary hover:bg-primary/5 md:w-full md:shrink md:flex-row md:items-center"
            >
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold',
                  productAvatarClasses(product.name),
                )}
              >
                {productInitial(product.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{product.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {product.identifier_value}
                  {product.category_name ? ` · ${product.category_name}` : ''}
                </span>
              </span>
              <span className="flex w-full shrink-0 items-center justify-between gap-2 md:w-auto md:justify-end">
                <span className="font-medium">
                  ₹{product.selling_price.toFixed(2)}
                  {unit && <span className="font-normal text-muted-foreground">/{unit}</span>}
                </span>
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Plus className="size-3.5" />
                </span>
              </span>
            </button>
          );
          if (!pack) return tile;
          // A product sold both loose and by the pack (Urea by the kg or a 45 kg bag): the tile
          // adds one unit, this adds a whole pack. Siblings, since a button can't hold a button.
          return (
            <div key={product.id} className="flex w-36 shrink-0 flex-col gap-1 md:w-full md:shrink">
              {tile}
              <button
                type="button"
                onClick={() => onAdd(product, product.pack_size ?? 1)}
                className="flex items-center justify-center gap-1 rounded-lg border border-dashed px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:border-primary hover:bg-primary/5"
              >
                <Plus className="size-3" /> {pack}
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between border-t pt-2 text-xs text-muted-foreground">
        <span>Total Products</span>
        <span className="font-medium text-foreground">{data?.total ?? 0}</span>
      </div>
    </div>
  );
}

function CategoryPill({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'shrink-0 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors',
        active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/70',
      )}
    >
      {label}
    </button>
  );
}
