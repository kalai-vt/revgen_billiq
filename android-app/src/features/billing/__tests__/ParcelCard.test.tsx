import { useState } from 'react';
import { parcelChargeFor } from '@/features/pos/lib/calc';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { CartTotals } from '@/features/pos/lib/calc';
import { MAX_PARCELS, ParcelCard, TotalsCard } from '../CheckoutForm';

jest.setTimeout(30_000);

it('keeps the bill at 250 unless parcels are explicitly selected', async () => {
  function Bill({ enabled }: { enabled: boolean }) {
    const [count, onChange] = useState(0);
    const parcelCharge = parcelChargeFor(count, { parcel_charge_enabled: enabled, parcel_charge_amount: 10 });
    const totals = { subtotal: 250, discountAmount: 0, taxableAmount: 250, taxAmount: 0,
      effectiveTaxPercentage: 0, parcelCharge, total: 250 + parcelCharge };
    return <TotalsCard totals={totals} parcelCount={count} parcel={enabled ? { count, perParcel: 10, onChange } : null} />;
  }
  const { rerender } = await render(<Bill enabled={false} />);
  expect(screen.queryByLabelText('Add Parcel Charges')).toBeNull();
  await rerender(<Bill enabled />);
  const toggle = () => fireEvent.press(screen.getByLabelText('Add Parcel Charges'));
  expect(screen.getByRole('checkbox').props.accessibilityState.checked).toBe(false);
  expect(screen.queryByLabelText('Increase parcels')).toBeNull();
  expect(screen.getAllByText(/250.00/)).toHaveLength(2);
  await toggle();
  expect(screen.getByText(/260.00/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Decrease parcels'));
  expect(screen.getByText('Parcel charges (1)')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Increase parcels'));
  await fireEvent.press(screen.getByLabelText('Increase parcels'));
  expect(screen.getByText(/280.00/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Decrease parcels'));
  expect(screen.getByText(/270.00/)).toBeTruthy();
  await toggle();
  expect(screen.queryByLabelText('Decrease parcels')).toBeNull();
  expect(screen.getAllByText(/250.00/)).toHaveLength(2);
  await toggle();
  expect(screen.getByText('Parcel charges (1)')).toBeTruthy();
});

it('respects the upper limit', async () => {
  const onChange = jest.fn();
  await render(<ParcelCard count={MAX_PARCELS} perParcel={10} onChange={onChange} />);
  await fireEvent.press(screen.getByLabelText('Increase parcels'));
  expect(onChange).toHaveBeenLastCalledWith(MAX_PARCELS);
});

it('the totals card lists parcel charges only when the bill has them', async () => {
  const base: CartTotals = { subtotal: 200, discountAmount: 0, taxableAmount: 200, taxAmount: 10, parcelCharge: 0, total: 210, effectiveTaxPercentage: 5 };
  const { rerender } = await render(<TotalsCard totals={base} />);
  expect(screen.queryByText(/Parcel charges/)).toBeNull();

  await rerender(<TotalsCard totals={{ ...base, parcelCharge: 30, total: 240 }} parcelCount={3} />);
  expect(screen.getByText('Parcel charges (3)')).toBeTruthy();
  expect(screen.getByText('₹240.00')).toBeTruthy();
});
