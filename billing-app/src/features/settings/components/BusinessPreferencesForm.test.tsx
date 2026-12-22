import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/features/settings/api', () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  getFeatureFlags: vi.fn(),
}));

const settingsApi = await import('@/features/settings/api');
const { BusinessPreferencesForm } = await import('./BusinessPreferencesForm');

const SETTINGS = {
  default_tax_percent: 5,
  allow_discounts: true,
  enable_barcode: true,
  enable_customer_selection: false,
  allow_negative_stock: true,
  default_low_stock_threshold: 5,
  default_payment_method: 'cash',
  parcel_charge_enabled: true,
  parcel_charge_amount: 10,
} as unknown as Awaited<ReturnType<typeof settingsApi.getSettings>>;

function renderWithFlags(flags: Record<string, boolean>) {
  vi.mocked(settingsApi.getSettings).mockResolvedValue(SETTINGS);
  vi.mocked(settingsApi.getFeatureFlags).mockResolvedValue(flags);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BusinessPreferencesForm />
    </QueryClientProvider>,
  );
}

describe('BusinessPreferencesForm parcel charges', () => {
  it('offers the parcel setting once the admin has switched Parcel Charges on', async () => {
    renderWithFlags({ parcel_charges: true });
    expect(await screen.findByLabelText('Parcel charges')).toBeChecked();
    expect(screen.getByText('Enable optional parcel charges during billing.')).toBeInTheDocument();
    expect(screen.getByLabelText('Charge per parcel (₹)')).toBeInTheDocument();
  });

  it('hides it for an account without the module (every shop)', async () => {
    renderWithFlags({ parcel_charges: false });
    expect(await screen.findByLabelText('Allow discounts during billing')).toBeInTheDocument();
    expect(screen.queryByText('Other settings')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Parcel charges')).not.toBeInTheDocument();
  });
});

describe('BusinessPreferencesForm expiry alert', () => {
  it('asks how many days ahead to alert once Batch & Expiry is on', async () => {
    renderWithFlags({ batch_expiry: true });
    expect(await screen.findByLabelText('Expiry alert (days before)')).toHaveValue('15');
  });

  it('is not shown to an account without the module', async () => {
    renderWithFlags({ batch_expiry: false });
    expect(await screen.findByLabelText('Allow discounts during billing')).toBeInTheDocument();
    expect(screen.queryByLabelText('Expiry alert (days before)')).not.toBeInTheDocument();
  });
});
