import { afterEach, expect, it, vi } from 'vitest';
import * as usb from './webUsbPrinter';
import * as bluetooth from './webBluetoothPrinter';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('only reconnects the selected USB printer and never reopens the picker', async () => {
  const printer = {
    vendorId: 1, productId: 2, serialNumber: 'counter', opened: true,
    configuration: { interfaces: [{ interfaceNumber: 1, alternate: { endpoints: [{ direction: 'out', type: 'bulk' }] } }] },
    claimInterface: vi.fn(),
  };
  const other = { ...printer, serialNumber: 'other' };
  const requestDevice = vi.fn().mockResolvedValue(printer);
  const getDevices = vi.fn().mockResolvedValue([other, printer]);
  vi.stubGlobal('navigator', { usb: { requestDevice, getDevices } });
  await usb.pair();
  expect(await usb.reconnect()).toBe(printer);
  getDevices.mockResolvedValue([other]);
  expect(await usb.reconnect()).toBeNull();
  expect(requestDevice).toHaveBeenCalledOnce();
});

it('only reconnects the selected Bluetooth printer, including browsers without getDevices', async () => {
  const service = { getCharacteristics: async () => [{ properties: { write: true } }] };
  const printer = { id: 'counter', gatt: { connect: async () => ({ getPrimaryServices: async () => [service] }) } };
  const requestDevice = vi.fn().mockResolvedValue(printer);
  const getDevices = vi.fn().mockResolvedValue([{ id: 'other' }, printer]);
  vi.stubGlobal('navigator', { bluetooth: { requestDevice, getDevices } });
  await bluetooth.pair();
  expect(await bluetooth.reconnect()).toBe(printer);
  getDevices.mockResolvedValue([{ id: 'other' }]);
  expect(await bluetooth.reconnect()).toBeNull();
  vi.stubGlobal('navigator', { bluetooth: { requestDevice } });
  expect(await bluetooth.reconnect()).toBe(printer);
  expect(requestDevice).toHaveBeenCalledOnce();
});
