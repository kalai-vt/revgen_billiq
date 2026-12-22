/** Stand-in for billing-app's Web USB printer (Chrome only). Android uses the native USB path. */
import { notOnAndroid } from './browserTransports';

export async function reconnect(): Promise<never> {
  notOnAndroid('Web USB');
}

export async function printRaw(_commands: string[]): Promise<void> {
  notOnAndroid('Web USB');
}
