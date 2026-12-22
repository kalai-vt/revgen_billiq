/** Stand-in for billing-app's browser device-mode profile (localStorage). On Android the printer
 * for each role is chosen in Settings › Printers (src/lib/printing/devicePrinters.ts) instead. */
import { notOnAndroid } from './browserTransports';

export type PrintDeviceMode = 'qz' | 'revgenai-agent' | 'web-usb' | 'web-bluetooth' | 'browser-dialog';

export function isVirtualPrinter(_name: string): boolean {
  notOnAndroid('Browser printer selection');
}

export function resolveDeviceMode(_serverMode: PrintDeviceMode | null | undefined): PrintDeviceMode | null {
  return null;
}
