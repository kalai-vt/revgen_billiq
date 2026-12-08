import { useQuery } from '@tanstack/react-query';
import * as productsApi from '@/features/products/api';
import type { Product } from '@/features/products/api';
import * as categoriesApi from '@/features/categories/api';

const PAGE_SIZE = 100; // the catalog API's maximum (backend/app/modules/catalog/router.py)
const MAX_PAGES = 30;

/** Every active product, paging through the catalog API — the order screen needs the whole menu
 * locally for instant search and category filtering. */
export async function loadMenuProducts(): Promise<Product[]> {
  const all: Product[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await productsApi.listProducts({ page, page_size: PAGE_SIZE, is_active: true, sort_by: 'name', sort_dir: 'asc' });
    all.push(...result.items);
    if (all.length >= result.total || result.items.length < PAGE_SIZE) break;
  }
  return all;
}

export function useMenuProducts() {
  return useQuery({ queryKey: ['products', 'menu'], queryFn: loadMenuProducts, staleTime: 60_000 });
}

export function useCategories() {
  return useQuery({
    queryKey: ['categories', 'active'],
    queryFn: async () => (await categoriesApi.listCategories()).items.filter((c) => c.is_active !== false),
    staleTime: 60_000,
  });
}
