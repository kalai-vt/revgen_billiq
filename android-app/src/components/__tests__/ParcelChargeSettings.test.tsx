/**
 * More › Other settings › Parcel charges: the owner turns the charge on, types the amount and
 * saves it shop-wide; managers and staff only see it.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { User } from '@/features/auth/api';
import { useAuthStore } from '~/lib/session';
import { ParcelChargeSettings, parseAmount } from '../ParcelChargeSettings';

jest.setTimeout(30_000);

jest.mock('@/features/settings/api', () => ({
  getBusinessPreferences: jest.fn(),
  updateSettings: jest.fn(),
}));
const settingsApi = jest.requireMock('@/features/settings/api') as {
  getBusinessPreferences: jest.Mock;
  updateSettings: jest.Mock;
};

function renderAs(role: User['role'], prefs: { parcel_charge_enabled: boolean; parcel_charge_amount: number }) {
  useAuthStore.setState({ user: { id: 'u1', email: 'x@y.z', role } as User });
  settingsApi.getBusinessPreferences.mockResolvedValue({ allow_discounts: true, ...prefs });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ParcelChargeSettings />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  settingsApi.getBusinessPreferences.mockReset();
  settingsApi.updateSettings.mockReset();
});

it('reads amounts the way people type them', () => {
  expect(parseAmount('10')).toBe(10);
  expect(parseAmount(' 12.50 ')).toBe(12.5);
  expect(parseAmount('7,5')).toBe(7.5);
  expect(parseAmount('10.')).toBe(10);
  expect(Number.isNaN(parseAmount('ten'))).toBe(true);
  expect(Number.isNaN(parseAmount('-5'))).toBe(true);
});

it('the owner turns parcel charges on with an amount and saves it for the shop', async () => {
  settingsApi.updateSettings.mockResolvedValue({ parcel_charge_enabled: true, parcel_charge_amount: 15 });
  await renderAs('owner', { parcel_charge_enabled: false, parcel_charge_amount: 0 });

  // The switch unlocks once the saved setting has loaded.
  await waitFor(() => expect(settingsApi.getBusinessPreferences).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByLabelText('Parcel charges').props.disabled).toBeFalsy());
  expect(screen.getByText('Enable optional parcel charges during billing.')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Parcel charges'), 'valueChange', true);

  // On without an amount can't be saved.
  expect(await screen.findByText('Enter the charge per parcel.')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('e.g. 10'), '15');
  await fireEvent.press(screen.getByText('Save'));

  await waitFor(() => expect(settingsApi.updateSettings).toHaveBeenCalledWith({ parcel_charge_enabled: true, parcel_charge_amount: 15 }));
});

it('turning it off keeps the amount for next time', async () => {
  settingsApi.updateSettings.mockResolvedValue({ parcel_charge_enabled: false, parcel_charge_amount: 20 });
  await renderAs('owner', { parcel_charge_enabled: true, parcel_charge_amount: 20 });

  expect(await screen.findByDisplayValue('20')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Parcel charges'), 'valueChange', false);
  await fireEvent.press(screen.getByText('Save'));

  await waitFor(() => expect(settingsApi.updateSettings).toHaveBeenCalledWith({ parcel_charge_enabled: false, parcel_charge_amount: 20 }));
});

it('staff see the setting but cannot change it', async () => {
  await renderAs('staff', { parcel_charge_enabled: true, parcel_charge_amount: 10 });

  expect(await screen.findByDisplayValue('10')).toBeTruthy();
  expect(screen.getByText('Only the shop owner can change this.')).toBeTruthy();
  expect(screen.getByLabelText('Parcel charges').props.disabled ?? screen.getByLabelText('Parcel charges').props.accessibilityState?.disabled).toBe(true);
  expect(screen.queryByText('Save')).toBeNull();
});
