import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Invoice } from '@/features/pos/api';
import { InvoiceSuccessDialog } from './InvoiceSuccessDialog';

const printInPlace = vi.hoisted(() => vi.fn());
vi.mock('@/lib/printing/printInPlace', () => ({ printInPlace }));
vi.mock('@/features/pos/components/InvoiceReceiptSummary', () => ({ InvoiceReceiptSummary: () => null }));
vi.mock('@/features/pos/components/WhatsAppShareButton', () => ({ WhatsAppShareButton: () => null }));

const invoice = { id: 'inv-1', invoice_number: 'INV-000045' } as Invoice;

describe('InvoiceSuccessDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'print').mockImplementation(() => {});
    vi.spyOn(window, 'open').mockReturnValue(null);
  });
  afterEach(() => {
    expect(window.print).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('auto-prints once when preferences load and keeps the completed sale available', async () => {
    const { rerender } = render(<InvoiceSuccessDialog invoice={invoice} onClose={() => {}} />);
    expect(printInPlace).not.toHaveBeenCalled();
    rerender(<InvoiceSuccessDialog invoice={invoice} autoPrint onClose={() => {}} />);
    rerender(<InvoiceSuccessDialog invoice={{ ...invoice }} autoPrint onClose={() => {}} />);
    await waitFor(() => expect(printInPlace).toHaveBeenCalledTimes(1));
    expect(printInPlace).toHaveBeenCalledWith({ kind: 'invoice', id: invoice.id, invoice });
    expect(screen.getByRole('button', { name: 'New sale' })).toBeEnabled();
  });

  it('manual Print uses the same printer even when auto-print is off', async () => {
    render(<InvoiceSuccessDialog invoice={invoice} onClose={() => {}} />);
    expect(printInPlace).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Print' }));
    expect(printInPlace).toHaveBeenCalledWith({ kind: 'invoice', id: invoice.id, invoice });
  });
});
