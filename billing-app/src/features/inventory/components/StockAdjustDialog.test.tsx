import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StockAdjustDialog } from '@/features/inventory/components/StockAdjustDialog';
import * as inventoryApi from '@/features/inventory/api';
import type { InventoryItem } from '@/features/inventory/api';

vi.mock('@/features/inventory/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/inventory/api')>()),
  adjustStock: vi.fn(),
}));

const base = {
  product_id: 'urea',
  product_name: 'Urea',
  identifier_type: 'pid',
  identifier_value: 'U-1',
  category_name: null,
  quantity: 40,
  reorder_level: 5,
  cost_price: 25,
  selling_price: 30,
  tax_rate_percent: 0,
  is_low_stock: false,
  is_out_of_stock: false,
  updated_at: '2026-12-01T00:00:00Z',
  unit: 'kg',
} as InventoryItem;

function open(item: InventoryItem) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <StockAdjustDialog item={item} trigger={<button type="button">Adjust</button>} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Adjust'));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(inventoryApi.adjustStock).mockResolvedValue({} as never);
});

describe('StockAdjustDialog — Batch & Expiry', () => {
  it('asks for the expiry date when adding stock of a product that tracks it', async () => {
    open({ ...base, track_expiry: true });
    expect(await screen.findByText('40 kg')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity (kg)'), { target: { value: '45' } });
    fireEvent.change(screen.getByLabelText('Expiry date'), { target: { value: '2027-03-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Inventory' }));
    await waitFor(() =>
      expect(inventoryApi.adjustStock).toHaveBeenCalledWith('urea', {
        movement_type: 'add',
        quantity: 45,
        reason: 'purchase',
        notes: null,
        expiry_date: '2027-03-31',
      }),
    );
  });

  it('does not ask when reducing stock — sales and damage take the earliest batch', async () => {
    open({ ...base, track_expiry: true });
    fireEvent.click(await screen.findByRole('tab', { name: 'Reduce Stock' }));
    expect(screen.queryByLabelText('Expiry date')).not.toBeInTheDocument();
  });

  it('never asks for products that do not track expiry', async () => {
    open({ ...base, track_expiry: false });
    expect(await screen.findByLabelText('Quantity (kg)')).toBeInTheDocument();
    expect(screen.queryByLabelText('Expiry date')).not.toBeInTheDocument();
  });
});
