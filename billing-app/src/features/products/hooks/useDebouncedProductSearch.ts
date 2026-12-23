import { useEffect, useState } from 'react';

export function useDebouncedProductSearch(input: string) {
  const query = input.trim();
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), query ? 180 : 0);
    return () => clearTimeout(timer);
  }, [query]);
  return query ? debounced : '';
}
