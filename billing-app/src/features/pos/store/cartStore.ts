import { create } from 'zustand';
import type { Product } from '@/features/products/api';
import type { ModifierSnapshot, OrderItem } from '@/features/restaurant/api';

export interface CartLine {
  product: Product;
  quantity: number;
  overridePrice: number | null;
  orderItem?: OrderItem;
  modifierSnapshot?: ModifierSnapshot | null;
}

interface CartState {
  lines: CartLine[];
  heldBillId: string | null;
  /** Adds `quantity` (default 1) of a product — a pack button adds its pack size, e.g. 45 kg. */
  addProduct: (product: Product, quantity?: number) => void;
  setQuantity: (productId: string, quantity: number) => void;
  setPrice: (productId: string, price: number | null) => void;
  removeLine: (productId: string) => void;
  setModifiers: (productId: string, modifierSnapshot: ModifierSnapshot) => void;
  clear: () => void;
  setLines: (lines: CartLine[], heldBillId?: string | null) => void;
}

export const useCartStore = create<CartState>((set) => ({
  lines: [],
  heldBillId: null,

  addProduct: (product, quantity = 1) =>
    set((state) => {
      const existing = state.lines.find((line) => line.product.id === product.id);
      const lines = existing
        ? state.lines.map((line) =>
            line.product.id === product.id
              ? // Rounded so 0.1 + 0.2 kg reads 0.3, not 0.30000000000000004.
                { ...line, quantity: Math.round((line.quantity + quantity) * 1000) / 1000 }
              : line,
          )
        : [...state.lines, { product, quantity, overridePrice: null }];
      return { lines };
    }),

  setQuantity: (productId, quantity) =>
    set((state) => ({
      lines: state.lines.map((line) => (line.product.id === productId ? { ...line, quantity } : line)),
    })),

  setPrice: (productId, price) =>
    set((state) => ({
      lines: state.lines.map((line) => (line.product.id === productId ? { ...line, overridePrice: price } : line)),
    })),

  removeLine: (productId) =>
    set((state) => {
      const lines = state.lines.filter((line) => line.product.id !== productId);
      return { lines, heldBillId: lines.length ? state.heldBillId : null };
    }),

  setModifiers: (productId, modifierSnapshot) =>
    set((state) => ({
      lines: state.lines.map((line) => (line.product.id === productId ? { ...line, modifierSnapshot } : line)),
    })),

  clear: () => set({ lines: [], heldBillId: null }),

  setLines: (lines, heldBillId = null) => set({ lines, heldBillId: lines.length ? heldBillId : null }),
}));
