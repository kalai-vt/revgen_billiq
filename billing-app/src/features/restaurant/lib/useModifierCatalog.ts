import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listCategories } from '@/features/categories/api';
import { listProducts } from '@/features/products/api';
import { useDebouncedProductSearch } from '@/features/products/hooks/useDebouncedProductSearch';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import type { Product } from '@/features/products/api';
import { RESTAURANT_SYNC_INTERVAL_MS } from './sync';
import { listModifiers, saveModifier, type ModifierInput, type RestaurantModifier } from '../api';

export function useModifierCatalogAccess() {
  const restaurant = useFeatureFlag('restaurant');
  const addons = useFeatureFlag('restaurant_addons');
  const instructions = useFeatureFlag('restaurant_instructions');
  return { addons: restaurant && addons, instructions: restaurant && instructions };
}

export function useAvailableLineOptions() {
  const { addons, instructions } = useModifierCatalogAccess();
  const catalog = useQuery({
    queryKey: ['restaurant', 'modifiers'],
    queryFn: () => listModifiers(),
    enabled: addons || instructions,
    refetchInterval: RESTAURANT_SYNC_INTERVAL_MS,
  });
  return (product: Product) => !!catalog.data?.some((option) =>
    option.active && (option.kind === 'addon' ? addons : instructions)
    && (option.product_ids.includes(product.id) || (!!product.category_id && option.category_ids.includes(product.category_id))),
  );
}

export function useModifierCatalog(canManage: boolean) {
  const access = useModifierCatalogAccess();
  const enabled = canManage && (access.addons || access.instructions);
  const client = useQueryClient();
  const [draft, setDraft] = useState<(ModifierInput & { id?: string }) | null>(null);
  const [choices, setChoices] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useDebouncedProductSearch(search);
  const catalog = useQuery({ queryKey: ['restaurant', 'modifiers'], queryFn: () => listModifiers(), enabled });
  const categories = useQuery({ queryKey: ['categories', 'all'], queryFn: async () => (await listCategories()).items, enabled: enabled && !!draft });
  const products = useQuery({
    queryKey: ['products', 'modifier-mapping', query, page],
    queryFn: () => listProducts({ page, page_size: 25, q: query || undefined, sort_by: 'name' }),
    enabled: enabled && !!draft,
  });
  const save = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error('Choose an option to edit.');
      const { id, ...payload } = draft;
      return saveModifier({ ...payload, name: payload.name.trim(), choices: payload.kind === 'instruction' ? choices.split('\n').map((value) => value.trim()).filter(Boolean) : [] }, id);
    },
    onSuccess: () => {
      setDraft(null);
      void client.invalidateQueries({ queryKey: ['restaurant', 'modifiers'] });
    },
  });
  function edit(option: ModifierInput['kind'] | RestaurantModifier) {
    const initial = typeof option === 'string' ? {
      kind: option, name: '', active: true, rate: '0', max_quantity: 1, category_ids: [], product_ids: [], choices: [], allow_multiple: false, required: false,
    } : option;
    save.reset();
    setSearch('');
    setPage(1);
    setChoices(initial.choices.join('\n'));
    setDraft(initial);
  }
  function update(fields: Partial<ModifierInput>) {
    setDraft((current) => current && { ...current, ...fields });
  }
  function toggleMapping(field: 'category_ids' | 'product_ids', id: string) {
    setDraft((current) => current && {
      ...current,
      [field]: current[field].includes(id) ? current[field].filter((value) => value !== id) : [...current[field], id],
    });
  }
  return {
    ...access, enabled, draft, edit, close: () => setDraft(null), update, toggleMapping,
    catalog, categories, products, page, setPage, search, setSearch: (value: string) => { setSearch(value); setPage(1); }, choices, setChoices, save,
    valid: !!draft?.name.trim() && !!(draft.category_ids.length || draft.product_ids.length)
      && (draft.kind === 'addon' ? draft.rate !== '' && Number(draft.rate) >= 0 && draft.max_quantity >= 1 : !!choices.trim()),
  };
}
