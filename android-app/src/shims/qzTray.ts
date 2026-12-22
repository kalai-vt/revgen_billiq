/** Stand-in for billing-app's QZ Tray client (desktop browsers only). See browserTransports.ts. */
import { notOnAndroid } from './browserTransports';

export async function listPrinters(): Promise<string[]> {
  notOnAndroid('QZ Tray');
}

export async function printRaw(_printerName: string, _commands: string[]): Promise<void> {
  notOnAndroid('QZ Tray');
}

export async function printPdf(_printerName: string, _pdf: Blob): Promise<void> {
  notOnAndroid('QZ Tray');
}
