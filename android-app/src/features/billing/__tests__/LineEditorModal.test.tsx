/**
 * The cart line editor: fields start from the line when the sheet opens, a cart refresh while it
 * is open never wipes what the cashier typed, and Save reports only what changed.
 */
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Product } from '@/features/products/api';
import type { CartLine } from '@/features/pos/store/cartStore';
import { LineEditorModal } from '../LineEditorModal';

const product = (id: string, name: string, selling_price: number) =>
  ({ id, name, selling_price, tax_rate_percent: 5 }) as unknown as Product;
const PANEER = product('p1', 'Paneer Tikka', 120);
const LASSI = product('p2', 'Sweet Lassi', 60);

function setup() {
  const handlers = { onClose: jest.fn(), onQuantity: jest.fn(), onPrice: jest.fn(), onRemove: jest.fn() };
  const ui = (line: CartLine | null) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <LineEditorModal line={line} priceEditable priceLockedReason="" {...handlers} />
    </SafeAreaProvider>
  );
  return { handlers, ui };
}

it('opens with the line’s quantity and price, and saves only what changed', async () => {
  const { handlers, ui } = setup();
  await render(ui({ product: PANEER, quantity: 2, overridePrice: null }));
  expect(screen.getByDisplayValue('2')).toBeTruthy();
  await fireEvent.changeText(screen.getByDisplayValue('120'), '95');
  await fireEvent.press(screen.getByText('Save'));
  expect(handlers.onPrice).toHaveBeenCalledWith(95);
  expect(handlers.onQuantity).not.toHaveBeenCalled();
  expect(handlers.onClose).toHaveBeenCalled();
});

it('going back to the catalogue price clears the override', async () => {
  const { handlers, ui } = setup();
  await render(ui({ product: PANEER, quantity: 1, overridePrice: 99 }));
  await fireEvent.changeText(screen.getByDisplayValue('99'), '120');
  await fireEvent.press(screen.getByText('Save'));
  expect(handlers.onPrice).toHaveBeenCalledWith(null);
});

it('keeps what was typed when the cart refreshes while the sheet is open', async () => {
  const { handlers, ui } = setup();
  const view = await render(ui({ product: PANEER, quantity: 1, overridePrice: null }));
  await fireEvent.changeText(screen.getByDisplayValue('120'), '110');
  // Same line, new object — e.g. the order syncing in from the web, or a parent re-render.
  await view.rerender(ui({ product: { ...PANEER }, quantity: 1, overridePrice: null }));
  expect(screen.getByDisplayValue('110')).toBeTruthy();
  await fireEvent.press(screen.getByText('Save'));
  expect(handlers.onPrice).toHaveBeenCalledWith(110);
});

it('starts fresh when opened for another item', async () => {
  const { ui } = setup();
  const view = await render(ui({ product: PANEER, quantity: 1, overridePrice: null }));
  await fireEvent.changeText(screen.getByDisplayValue('120'), '110');
  await view.rerender(ui(null));
  await view.rerender(ui({ product: LASSI, quantity: 3, overridePrice: null }));
  expect(screen.getByDisplayValue('60')).toBeTruthy();
  expect(screen.getByDisplayValue('3')).toBeTruthy();
  expect(screen.queryByDisplayValue('110')).toBeNull();
});

it('labels a loose item’s quantity and price with its unit, and takes decimals', async () => {
  const { handlers, ui } = setup();
  const urea = { ...product('p3', 'Urea', 30), unit: 'kg' } as Product;
  await render(ui({ product: urea, quantity: 1, overridePrice: null }));
  expect(screen.getByText('Quantity (kg)')).toBeTruthy();
  await fireEvent.changeText(screen.getByDisplayValue('1'), '2.5');
  await fireEvent.press(screen.getByText('Save'));
  expect(handlers.onQuantity).toHaveBeenCalledWith(2.5);
});
