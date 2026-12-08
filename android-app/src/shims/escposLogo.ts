/** Stand-in for billing-app's `@/lib/printing/escposLogo`, which rasterizes the tenant logo and
 * uploaded QR images through a browser <canvas> — there is no canvas on Android.
 *
 * Returning null is the documented fallback path of the shared receipt builder: no logo image,
 * and any custom QR image falls back to the generated QR code (same data, rendered by the
 * printer itself). Everything else on the receipt is unchanged. */
import type { ThermalPaperSize } from '@/lib/printing/escpos';

export async function buildLogoCommand(_logoUrl: string, _paperSize: ThermalPaperSize): Promise<string | null> {
  return null;
}

export async function buildQrImageCommand(_imageUrl: string, _paperSize: ThermalPaperSize): Promise<string | null> {
  return null;
}
