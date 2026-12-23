import type { Product } from '@/features/products/api';

function matchesShortcut(name: string, letters: string[]): boolean {
  let matched = 0;
  let wordStart = true;
  for (const character of name) {
    if (character === letters[matched] && (matched > 0 || wordStart)) {
      matched += 1;
      if (matched === letters.length) return true;
    }
    wordStart = character === ' ';
  }
  return false;
}

export function searchLoadedProducts(products: Product[], input: string): Product[] {
  const query = input.trim().toLowerCase();
  if (!query) return products;

  // Same word-boundary and ordered-letter rule as the API's catalog search.
  const shortcut = /^\p{L}{2,12}$/u.test(query) ? [...query] : null;
  const direct: Product[] = [];
  const abbreviated: Product[] = [];
  for (const product of products) {
    const name = product.name.toLowerCase();
    if (name.includes(query) || product.identifier_value?.toLowerCase().includes(query) || product.barcode?.toLowerCase().includes(query)) {
      direct.push(product);
    } else if (shortcut && matchesShortcut(name, shortcut)) {
      abbreviated.push(product);
    }
  }
  return [...direct, ...abbreviated];
}
