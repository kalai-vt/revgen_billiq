import { beforeEach, describe, expect, it } from 'vitest';
import { useCartStore } from '@/features/pos/store/cartStore';
import type { Product } from '@/features/products/api';

const urea = { id: 'urea', name: 'Urea', selling_price: 30, unit: 'kg', pack_label: 'Bag', pack_size: 45 } as unknown as Product;

beforeEach(() => useCartStore.setState({ lines: [] }));

describe('cartStore.addProduct', () => {
  it('adds one unit by default, as it always has', () => {
    useCartStore.getState().addProduct(urea);
    useCartStore.getState().addProduct(urea);
    expect(useCartStore.getState().lines).toEqual([{ product: urea, quantity: 2, overridePrice: null }]);
  });

  it('adds a whole pack in one go (a 45 kg bag)', () => {
    useCartStore.getState().addProduct(urea, 45);
    expect(useCartStore.getState().lines[0].quantity).toBe(45);
  });

  it('adds a bag to loose kg already in the cart, without float noise', () => {
    useCartStore.getState().addProduct(urea, 0.1);
    useCartStore.getState().addProduct(urea, 0.2);
    expect(useCartStore.getState().lines[0].quantity).toBe(0.3);
    useCartStore.getState().addProduct(urea, 45);
    expect(useCartStore.getState().lines[0].quantity).toBe(45.3);
  });
});
