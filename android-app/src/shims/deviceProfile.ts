/** Stand-in for billing-app's browser device-mode profile (localStorage). On Android the printer
 * for each role is chosen in Settings › Printers (src/lib/printing/devicePrinters.ts) instead. */
export type PrintDeviceMode = 'qz' | 'revgenai-agent' | 'web-usb' | 'web-bluetooth' | 'browser-dialog';

export function resolveDeviceMode(_serverMode: PrintDeviceMode | null | undefined): PrintDeviceMode | null {
  return null;
}

export function loadLocalDeviceMode(): PrintDeviceMode | null {
  return null;
}
