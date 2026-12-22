import { toast } from 'sonner';
import { printDocument, type PrintRequest } from '@/features/pos/lib/silentPrint';

export type { PrintRequest };

const pending = new Set<string>();

/** Only submit to the printer selected in BillIQ. Never open a device picker or retry
 * automatically after a failure, since a printer may already have received the job. */
export async function printInPlace(request: PrintRequest): Promise<void> {
  const key = request.kind === 'bill' ? request.snapshot.reference : request.kind + request.id;
  if (pending.has(key)) return;
  pending.add(key);
  try {
    const outcome = await printDocument(request);
    if (outcome === 'sent') {
      toast.success('Sent to printer');
    } else if (outcome === 'paper') {
      toast.warning('Thermal paper required', {
        description: 'Select 58mm or 80mm in Settings → Automatic Printing for direct USB or Bluetooth printing.',
        duration: 8000,
      });
    } else {
      toast.warning('Printer not connected', {
        description: 'Check the printer and its connection in Settings → Automatic Printing. Then select Print again.',
        duration: 8000,
      });
    }
  } catch (error) {
    console.warn('Could not prepare document for printing', error);
    toast.error('Could not prepare the document', {
      description: 'Check your connection and try printing again.',
    });
  } finally {
    pending.delete(key);
  }
}
