import type { ThermalPaperSize } from '@/lib/printing/escpos';

/** How tickets look on THIS device's printers — chosen in Settings › Printers › Print layout and
 * saved with the device's printer pairings (devicePrinters.ts). The receipt *content* (business
 * details, template fields, footer, QR codes) still comes from the tenant's BillIQ settings and
 * Invoice Designer template, exactly as on the web; these options decide what of it is printed,
 * where, and how big — so one cramped 58 mm Bluetooth printer can be tuned without changing the
 * restaurant-wide template the web tills use. */

/** Small = the printer's narrower Font B (42 columns on 58 mm, 64 on 80 mm), which most thermal
 * printers support; Normal = Font A (32 / 48 columns); Large = Font A at double height. */
export type PrintTextSize = 'small' | 'normal' | 'large';
export type PrintAlign = 'left' | 'center';

export interface KotLayout {
  /** 'auto' follows the restaurant's kitchen-printer setting from the server. */
  paperWidth: 'auto' | ThermalPaperSize;
  /** Size of the item lines ("2 x Paneer Tikka"). */
  itemSize: PrintTextSize;
  /** Print the table / TAKEAWAY line big, so it reads across the pass. */
  bigTable: boolean;
  showRestaurantName: boolean;
  showKotNumber: boolean;
  showOrderNumber: boolean;
  showTime: boolean;
  showItemNotes: boolean;
  showOrderNotes: boolean;
}

export interface ReceiptLayout {
  textSize: Exclude<PrintTextSize, 'large'>;
  headerAlign: PrintAlign;
  /** 'template' keeps the Invoice Designer's business-name size. */
  businessNameSize: 'template' | 'normal' | 'large';
  showLogo: boolean;
  showAddress: boolean;
  showGstin: boolean;
  showPhone: boolean;
  showBillNumber: boolean;
  showDateTime: boolean;
  showCashier: boolean;
  showCustomer: boolean;
  /** 'compact' = "2 x Paneer Tikka ..... 480.00" on one line; 'detailed' = name, then qty × rate. */
  itemStyle: 'compact' | 'detailed';
  showSubtotal: boolean;
  showTax: boolean;
  showPayment: boolean;
  showAmountInWords: boolean;
  showFooter: boolean;
  /** Replaces the footer from BillIQ settings on this device's receipts when set. */
  footerOverride: string;
  showQrCodes: boolean;
}

export const DEFAULT_KOT_LAYOUT: KotLayout = {
  paperWidth: 'auto',
  itemSize: 'normal',
  bigTable: true,
  showRestaurantName: false,
  showKotNumber: true,
  showOrderNumber: true,
  showTime: true,
  showItemNotes: true,
  showOrderNotes: true,
};

export const DEFAULT_RECEIPT_LAYOUT: ReceiptLayout = {
  textSize: 'normal',
  headerAlign: 'center',
  businessNameSize: 'template',
  showLogo: true,
  showAddress: true,
  showGstin: true,
  showPhone: true,
  showBillNumber: true,
  showDateTime: true,
  showCashier: true,
  showCustomer: true,
  itemStyle: 'compact',
  showSubtotal: true,
  showTax: true,
  showPayment: true,
  showAmountInWords: true,
  showFooter: true,
  footerOverride: '',
  showQrCodes: true,
};

/** Saved settings from an older app version may lack newer keys (or carry removed ones):
 * keep only known keys, of the right type, over the defaults. */
export function mergeLayout<T extends object>(defaults: T, saved: unknown): T {
  const result = { ...defaults };
  if (!saved || typeof saved !== 'object') return result;
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const value = (saved as Record<string, unknown>)[key as string];
    if (value !== undefined && typeof value === typeof defaults[key]) result[key] = value as T[keyof T];
  }
  return result;
}
