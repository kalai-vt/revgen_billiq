/** Stand-in for billing-app's Windows Print Agent client (desktop browsers only). See browserTransports.ts. */
import type { KotTicketData, ReceiptBusinessInfo, ReceiptData, ThermalPaperSize } from '@/lib/printing/escpos';
import { notOnAndroid } from './browserTransports';

export async function printThermal(
  _printerId: string,
  _business: ReceiptBusinessInfo,
  _data: ReceiptData,
  _paperSize: ThermalPaperSize,
): Promise<void> {
  notOnAndroid('The RevGenAI Print Agent');
}

export async function printPdf(_printerId: string, _pdf: Blob): Promise<void> {
  notOnAndroid('The RevGenAI Print Agent');
}

export async function printKot(_printerId: string, _kot: KotTicketData, _paperSize: ThermalPaperSize): Promise<void> {
  notOnAndroid('The RevGenAI Print Agent');
}
