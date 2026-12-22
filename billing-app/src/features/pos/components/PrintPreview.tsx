import { Printer } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { TemplatePreview, paperSizeToPreviewMode, type BrandingValues } from '@/features/invoice-designer/components/TemplatePreview';
import { getPromotionConfig } from '@/features/invoice-designer/api';
import { useTemplateForDocument } from '@/features/invoice-designer/hooks';
import { invoiceToPreviewData, returnToPreviewData } from '@/features/invoice-designer/lib/mapInvoiceToPreviewData';
import { getInvoice, getReturn } from '@/features/pos/api';
import { provisionalBillToPreviewData } from '@/features/pos/lib/provisionalBill';
import { getBusinessPreferences, getBranding } from '@/features/settings/api';
import { printInPlace, type PrintRequest } from '@/lib/printing/printInPlace';
import { PrintPaperStyle } from '@/lib/printing/printPage';
import { apiErrorMessage } from '@/lib/query-error';

/** Read-only preview for existing direct URLs. Printing always uses the configured device. */
export default function PrintPreview({ request }: { request: PrintRequest }) {
  const { tenant } = useAuth();
  const invoiceId = request.kind === 'invoice' ? request.id : undefined;
  const returnId = request.kind === 'return' ? request.id : undefined;
  const invoice = useQuery({
    queryKey: ['invoice', invoiceId],
    queryFn: () => getInvoice(invoiceId!),
    enabled: !!invoiceId,
  });
  const ret = useQuery({
    queryKey: ['return', returnId],
    queryFn: () => getReturn(returnId!),
    enabled: !!returnId,
  });
  const preferences = useQuery({ queryKey: ['business-preferences'], queryFn: getBusinessPreferences });
  const brand = useQuery({ queryKey: ['branding'], queryFn: getBranding });
  const settings = preferences.data && brand.data ? { ...preferences.data, ...brand.data } : undefined;
  const { template, isLoading, error: templateError } = useTemplateForDocument(
    request.kind === 'return' ? 'credit_note' : 'tax_invoice',
  );
  const { data: promotionContent } = useQuery({ queryKey: ['promotion-config'], queryFn: getPromotionConfig });
  const error = preferences.error || brand.error || templateError || invoice.error || ret.error;
  const missingTemplate = !isLoading && !template;
  const ready = !!(settings && template && !error && (request.kind === 'bill' || invoice.data || ret.data));

  function renderSheet() {
    if (error) return <p role="alert">{apiErrorMessage(error, 'Could not load the document for printing.')}</p>;
    if (missingTemplate) return <p role="alert">No print template is available for this document.</p>;
    if (!ready || !settings || !template) return <p role="status">Preparing preview...</p>;

    const { date_format, decimal_precision } = settings;
    const data = request.kind === 'bill'
      ? provisionalBillToPreviewData(request.snapshot, date_format, decimal_precision)
      : request.kind === 'invoice'
        ? invoiceToPreviewData(invoice.data!, date_format, decimal_precision)
        : returnToPreviewData(ret.data!, date_format, decimal_precision);

    const branding: BrandingValues = {
      company_name: tenant?.company_name ?? '',
      phone: tenant?.phone ?? null,
      email: tenant?.email ?? null,
      logo_url: settings.logo_url,
      gst_number: settings.gst_number ?? null,
      tagline: settings.tagline,
      address_line1: settings.address_line1,
      address_line2: settings.address_line2,
      city: settings.city,
      state: settings.state,
      pincode: settings.pincode,
      website: settings.website,
      pan_number: settings.pan_number,
      fssai_number: settings.fssai_number,
      drug_license_number: settings.drug_license_number,
      msme_udyam_number: settings.msme_udyam_number,
      social_links: settings.social_links,
      feedback_url: settings.feedback_url,
      upi_vpa: settings.upi_vpa,
    };

    return (
      <div data-slot="print-sheet">
        <PrintPaperStyle paperSize={settings.auto_print_paper_size} />
        <TemplatePreview
          config={template.config}
          branding={branding}
          mode={paperSizeToPreviewMode(settings.auto_print_paper_size)}
          data={data}
          promotionContent={promotionContent ?? null}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl p-8 print:max-w-none print:p-0">
      <div className="mb-4 flex justify-end print:hidden">
        <Button disabled={!ready} onClick={() => printInPlace(request)}><Printer />Print</Button>
      </div>
      {renderSheet()}
    </div>
  );
}
