import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('@/services/featuresApi', () => ({
  updateBillingLayout: vi.fn(),
}));

const api = await import('@/services/featuresApi');
const { BillingLayoutField } = await import('./BillingLayoutField');

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('BillingLayoutField', () => {
  beforeEach(() => {
    vi.mocked(api.updateBillingLayout).mockReset().mockResolvedValue({ billing_layout: 'multi_gst' });
  });

  it('shows Simple Billing for a customer that has no layout yet', async () => {
    await wrap(<BillingLayoutField customer={{ tenant_id: 't1', company_name: 'Spice Hub' }} />);
    expect(screen.getByText('Simple Billing')).toBeInTheDocument();
  });

  it('moves a shop to Multiple GST Billing, with the reason and the GST-rate warning', async () => {
    const user = userEvent.setup();
    await wrap(<BillingLayoutField customer={{ tenant_id: 't1', company_name: 'Green Field Agro', billing_layout: 'simple' }} />);

    await user.click(screen.getByRole('button', { name: 'Change billing screen' }));
    // Nothing changed yet, so there is nothing to save.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.click(await screen.findByRole('combobox', { name: 'Billing screen' }));
    await user.click(await screen.findByRole('option', { name: 'Multiple GST Billing' }));
    expect(await screen.findByText(/billed at 0% GST/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Reason (optional)'), 'Sells at 5%, 12% and 18%');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateBillingLayout).toHaveBeenCalledWith('t1', 'multi_gst', 'Sells at 5%, 12% and 18%'),
    );
  });

  it('moves a shop back to Simple Billing', async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateBillingLayout).mockResolvedValue({ billing_layout: 'simple' });
    await wrap(<BillingLayoutField customer={{ tenant_id: 't2', company_name: 'Acme', billing_layout: 'multi_gst' }} />);
    expect(screen.getByText('Multiple GST Billing')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Change billing screen' }));
    await user.click(await screen.findByRole('combobox', { name: 'Billing screen' }));
    await user.click(await screen.findByRole('option', { name: 'Simple Billing' }));
    expect(screen.queryByText(/billed at 0% GST/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateBillingLayout).toHaveBeenCalledWith('t2', 'simple', undefined));
  });
});
