import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { CustomerFeaturePanelItem, TenantFeatureItem } from '@/services/featuresApi';

vi.mock('@/services/featuresApi', () => ({
  listBusinessTypes: vi.fn(),
  updateBusinessType: vi.fn(),
  scopedBulkUpdate: vi.fn(),
  resetFeatures: vi.fn(),
  getFeatureImpact: vi.fn(),
  updateFeatureFlag: vi.fn(),
}));

const api = await import('@/services/featuresApi');
const { ModuleDomainTab } = await import('./ModuleDomainTab');
const { ModuleCard } = await import('./ModuleCard');
const { BusinessTypeField } = await import('./BusinessTypeField');

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function item(overrides: Partial<TenantFeatureItem>): TenantFeatureItem {
  return {
    module_key: 'x',
    label: 'X',
    description: '',
    category: 'business',
    domain: 'general',
    is_implemented: true,
    always_on: false,
    requires: [],
    min_version: '1.0.0',
    version_gated: false,
    config_schema: [],
    status: 'enabled',
    effective_status: 'enabled',
    blocked_by: [],
    blocked_by_labels: [],
    hidden_from_nav: false,
    access_level: 'full_access',
    config: null,
    is_custom: false,
    updated_at: null,
    updated_by_admin_name: null,
    reason: null,
    ...overrides,
  };
}

const ITEMS: TenantFeatureItem[] = [
  item({ module_key: 'pos_billing', label: 'POS Billing', category: 'core' }),
  item({ module_key: 'android_billing', label: 'Android Billing', domain: 'android', requires: ['pos_billing'] }),
  item({ module_key: 'restaurant', label: 'Restaurant', domain: 'restaurant', food_only: true, restricted_by_business_type: true, status: 'disabled', effective_status: 'disabled' }),
  item({ module_key: 'parcel_charges', label: 'Parcel Charges', domain: 'restaurant', food_only: true, restricted_by_business_type: true, status: 'disabled', effective_status: 'disabled' }),
  item({ module_key: 'kot', label: 'Kitchen Order Tickets', domain: 'restaurant', food_only: true, status: 'disabled', effective_status: 'disabled' }),
];

const noop = () => undefined;

describe('Android App tab', () => {
  it('lists only Android switches and explains independent waiter access', async () => {
    await wrap(
      <ModuleDomainTab tenantId="t1" items={ITEMS} isLoading={false} domain="android" onOpenConfig={noop} onOpenSchedule={noop} onOpenHistory={noop} />,
    );
    expect(screen.getByText('Android Billing')).toBeInTheDocument();
    expect(screen.queryByText('POS Billing')).not.toBeInTheDocument();
    expect(screen.getByText(/can be enabled independently of Waiter Access · Web/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reset to Default/ })).toBeInTheDocument();
  });

  it('keeps the Android switches out of All Modules', async () => {
    await wrap(
      <ModuleDomainTab tenantId="t1" items={ITEMS} isLoading={false} domain="general" onOpenConfig={noop} onOpenSchedule={noop} onOpenHistory={noop} />,
    );
    expect(screen.getByText('POS Billing')).toBeInTheDocument();
    expect(screen.queryByText('Android Billing')).not.toBeInTheDocument();
  });
});

describe('restaurant-only modules on a shop', () => {
  beforeEach(() => {
    vi.mocked(api.scopedBulkUpdate).mockReset().mockResolvedValue({ updated: ['kot'], skipped: [] });
  });

  it('shows the badge and a locked switch', async () => {
    const restricted = ITEMS[2];
    await wrap(<ModuleCard tenantId="t1" item={restricted} allItems={ITEMS} onOpenConfig={noop} onOpenSchedule={noop} onOpenHistory={noop} />);
    expect(screen.getByText('Restaurant only')).toBeInTheDocument();
    expect(screen.getByText('Not for this business')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Restaurant (restaurant only)' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('Enable All skips the modules this customer cannot have', async () => {
    const user = userEvent.setup();
    await wrap(
      <ModuleDomainTab tenantId="t1" items={ITEMS} isLoading={false} domain="restaurant" onOpenConfig={noop} onOpenSchedule={noop} onOpenHistory={noop} />,
    );
    await user.click(screen.getByRole('button', { name: /Enable All/ }));
    await waitFor(() => expect(api.scopedBulkUpdate).toHaveBeenCalledWith('t1', ['kot'], 'enabled', undefined, true));
  });
});

describe('BusinessTypeField', () => {
  const customer = {
    tenant_id: 't1',
    company_name: 'Spice Hub',
    industry: 'restaurant',
    industry_label: 'Restaurant / Café',
    business_kind: 'food',
  } as CustomerFeaturePanelItem;

  beforeEach(() => {
    vi.mocked(api.listBusinessTypes).mockResolvedValue([
      { value: 'restaurant', label: 'Restaurant / Café', kind: 'food' },
      { value: 'retail', label: 'Retail', kind: 'retail' },
    ]);
    vi.mocked(api.updateBusinessType).mockReset().mockResolvedValue({ business_type: 'retail' });
  });

  it('changes the type, warning that the restaurant parts go away', async () => {
    const user = userEvent.setup();
    await wrap(<BusinessTypeField customer={customer} />);
    expect(screen.getByText('Restaurant / Café')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Change business type' }));
    await user.click(await screen.findByRole('combobox', { name: 'Business type' }));
    await user.click(await screen.findByRole('option', { name: 'Retail' }));
    expect(await screen.findByText(/stop showing for this customer/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Reason (optional)'), 'Runs a grocery shop');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateBusinessType).toHaveBeenCalledWith('t1', 'retail', 'Runs a grocery shop'));
  });
});
