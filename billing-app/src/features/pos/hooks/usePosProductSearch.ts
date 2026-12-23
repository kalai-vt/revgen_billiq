import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as productsApi from '@/features/products/api';
import { useDebouncedProductSearch } from '@/features/products/hooks/useDebouncedProductSearch';

export function usePosProductSearch() {
  const [qInput, setQInput] = useState('');
  const q = useDebouncedProductSearch(qInput);
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['pos-product-search', q, categoryId],
    queryFn: () =>
      productsApi.listProducts({
        q: q || undefined,
        shortcuts: true,
        category_id: categoryId ?? undefined,
        is_active: true,
        page: 1,
        page_size: 50,
      }),
  });

  return { qInput, setQInput, categoryId, setCategoryId, ...query };
}
