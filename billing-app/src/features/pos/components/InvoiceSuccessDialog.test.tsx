import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Invoice } from '@/features/pos/api';

const qz = vi.hoisted(() => ({ printRaw: vi.fn(), printPdf: vi.fn() }));
const printInPlace = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/printing/qzTray', () => qz);
vi.mock('@/lib/printing/printInPlace', () => ({ printInPlace }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/printing/escpos', () => ({ buildReceiptCommands: () => ['receipt'] }));
vi.mock('@/lib/printing/escposLogo', () => ({ buildLogoCommand: async () => null }));
vi.mock('@/features/settings/api', () => ({ getSettings: async () => ({ logo_url: null }) }));
vi.mock('@/features/invoice-designer/hooks', () => ({ useTemplateForDocument: () => ({ template: undefined, isLoading: false }) }));
vi.mock('@/features/invoice-designer/api', () => ({ getPromotionConfig: async () => null }));
vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ tenant: null }) }));
vi.mock('@/features/pos/components/InvoiceReceiptSummary', () => ({ InvoiceReceiptSummary: () => null }));
vi.mock('@/features/pos/components/WhatsAppShareButton', () => ({ WhatsAppShareButton: () => null }));
vi.mock('@/features/pos/lib/silentPrint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/pos/lib/silentPrint')>()),
  buildInvoiceReceiptPayload: () => ({ business: {}, data: {} }),
  buildQrImageCommands: async () => ({}),
}));

import { InvoiceSuccessDialog } from '@/features/pos/components/InvoiceSuccessDialog';

const invoice = { id: 'inv-1', invoice_number: 'INV-000045' } as Invoice;

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('InvoiceSuccessDialog auto-print', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('uses the print method that arrives after the dialog has mounted', async () => {
    // POS mounts the dialog before the business preferences load, so the first render has no
    // print method. It used to keep that "none" forever and always fall back to the print page.
    qz.printRaw.mockResolvedValue(undefined);
    const { rerender } = render(<InvoiceSuccessDialog invoice={null} onClose={() => {}} />, { wrapper });
    rerender(
      <InvoiceSuccessDialog
        invoice={invoice}
        onClose={() => {}}
        autoPrint
        autoPrintDeviceMode="qz"
        autoPrintPrinterName="POS-58"
        autoPrintPaperSize="58mm"
      />,
    );

    await waitFor(() => expect(qz.printRaw).toHaveBeenCalledWith('POS-58', ['receipt']));
    expect(toast.success).toHaveBeenCalledWith('Receipt sent to POS-58');
    expect(printInPlace).not.toHaveBeenCalled();
  });

  it('says why and prints on the same page when QZ Tray cannot be reached', async () => {
    qz.printRaw.mockRejectedValue(new Error('Unable to establish connection with QZ'));
    render(
      <InvoiceSuccessDialog
        invoice={invoice}
        onClose={() => {}}
        autoPrint
        autoPrintDeviceMode="qz"
        autoPrintPrinterName="POS-58"
        autoPrintPaperSize="58mm"
      />,
      { wrapper },
    );

    await waitFor(() => expect(printInPlace).toHaveBeenCalledWith('/invoices/inv-1/print'));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("Couldn't reach the configured printer (QZ Tray: Unable to establish"));
  });

  it('prints on the same page without a warning when the shop chose the browser print dialog', async () => {
    render(
      <InvoiceSuccessDialog invoice={invoice} onClose={() => {}} autoPrint autoPrintDeviceMode="browser-dialog" autoPrintPaperSize="58mm" />,
      { wrapper },
    );

    await waitFor(() => expect(printInPlace).toHaveBeenCalledWith('/invoices/inv-1/print'));
    expect(qz.printRaw).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
