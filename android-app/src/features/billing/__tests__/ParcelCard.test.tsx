/**
 * Checkout › Parcel charges: − / + change the number of parcels (never below 0 or above the
 * server's cap), and the totals card shows the charge on its own line.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { CartTotals } from '@/features/pos/lib/calc';
import { MAX_PARCELS, ParcelCard, TotalsCard } from '../CheckoutForm';

jest.setTimeout(30_000);

it('shows count × charge and steps the count with − / +', async () => {
  const onChange = jest.fn();
  await render(<ParcelCard count={2} perParcel={15} onChange={onChange} />);

  expect(screen.getByText('Parcel charges')).toBeTruthy();
  expect(screen.getByText(/2 × ₹15/)).toBeTruthy();
  expect(screen.getByText('₹30.00')).toBeTruthy();

  await fireEvent.press(screen.getByLabelText('Increase parcels'));
  expect(onChange).toHaveBeenLastCalledWith(3);
  await fireEvent.press(screen.getByLabelText('Decrease parcels'));
  expect(onChange).toHaveBeenLastCalledWith(1);
});

it('stops at 0 and at the most a bill can carry', async () => {
  const onChange = jest.fn();
  const { rerender } = await render(<ParcelCard count={0} perParcel={10} onChange={onChange} />);
  await fireEvent.press(screen.getByLabelText('Decrease parcels'));
  expect(onChange).toHaveBeenLastCalledWith(0);

  await rerender(<ParcelCard count={MAX_PARCELS} perParcel={10} onChange={onChange} />);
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
