/** Stand-in for billing-app's Web Bluetooth printer (Chrome only). Android uses native Bluetooth SPP. */
import { notOnAndroid } from './browserTransports';

export async function reconnect(): Promise<never> {
  notOnAndroid('Web Bluetooth');
}

export async function printRaw(_commands: string[]): Promise<void> {
  notOnAndroid('Web Bluetooth');
}
