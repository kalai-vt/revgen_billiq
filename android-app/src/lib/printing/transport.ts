import { PermissionsAndroid, Platform } from 'react-native';
import EscposPrinter from '../../../modules/escpos-printer';
import type { PrinterTarget } from './devicePrinters';
import { bytesToBase64 } from './base64';

const TCP_TIMEOUT_MS = 8_000;

export class PrinterTransportError extends Error {}

/** Android 12+ asks for "Nearby devices" before an app may talk to paired Bluetooth devices. */
export async function ensureBluetoothPermission(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return;
  const permission = PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT;
  if (await PermissionsAndroid.check(permission)) return;
  const result = await PermissionsAndroid.request(permission, {
    title: 'Allow Bluetooth printing',
    message: 'RevGen BillIQ needs access to nearby devices to print to your paired Bluetooth printer.',
    buttonPositive: 'Allow',
  });
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new PrinterTransportError(
      'Bluetooth permission was not granted. Allow "Nearby devices" for RevGen BillIQ in Android settings to print.',
    );
  }
}

function targetKey(target: PrinterTarget): string {
  if (target.kind === 'lan') return `lan:${target.host}:${target.port}`;
  if (target.kind === 'bluetooth') return `bt:${target.address}`;
  return `usb:${target.deviceName}`;
}

// One job at a time per printer: an auto-printed KOT and a manual reprint racing for the same
// Bluetooth socket would otherwise fail with "connection refused" on one of them.
const queues = new Map<string, Promise<unknown>>();

function enqueue<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(run);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return next;
}

function nativeMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return 'The printer did not respond.';
}

/** Sends raw ESC/POS bytes to one printer. */
export function sendToPrinter(target: PrinterTarget, bytes: Uint8Array): Promise<void> {
  const data = bytesToBase64(bytes);
  return enqueue(targetKey(target), async () => {
    try {
      if (target.kind === 'lan') {
        await EscposPrinter.printTcp(target.host, target.port, data, TCP_TIMEOUT_MS);
      } else if (target.kind === 'bluetooth') {
        await ensureBluetoothPermission();
        await EscposPrinter.printBluetooth(target.address, data);
      } else {
        await EscposPrinter.printUsb(target.deviceName, data);
      }
    } catch (err) {
      if (err instanceof PrinterTransportError) throw err;
      throw new PrinterTransportError(nativeMessage(err));
    }
  });
}

export async function listBluetoothPrinters() {
  await ensureBluetoothPermission();
  return EscposPrinter.listBondedBluetoothDevices();
}

export async function listUsbPrinters() {
  return EscposPrinter.listUsbDevices();
}

export async function requestUsbPermission(deviceName: string): Promise<boolean> {
  return EscposPrinter.requestUsbPermission(deviceName);
}
