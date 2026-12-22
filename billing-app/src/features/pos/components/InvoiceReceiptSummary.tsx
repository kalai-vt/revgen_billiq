import type { Invoice } from '@/features/pos/api';
import { GstBreakdownTable } from '@/features/pos/components/GstBreakdownTable';
import { formatQuantityWithUnit } from '@/lib/units';

interface InvoiceReceiptSummaryProps {
  invoice: Invoice;
}

export function InvoiceReceiptSummary({ invoice }: InvoiceReceiptSummaryProps) {
  return (
    <div className="space-y-1 text-sm">
      {invoice.gst_number && <p className="text-muted-foreground">GSTIN: {invoice.gst_number}</p>}
      {invoice.customer_gstin && <p className="text-muted-foreground">Customer GSTIN: {invoice.customer_gstin}</p>}
      {invoice.items.map((item) => (
        <div key={item.id} className="flex justify-between">
          <span>
            {item.product_name} × {formatQuantityWithUnit(item.quantity, item.unit)}
          </span>
          <span>{item.line_total.toFixed(2)}</span>
        </div>
      ))}
      <div className="mt-2 space-y-1 border-t pt-2">
        <div className="flex justify-between text-muted-foreground">
          <span>Subtotal</span>
          <span>{invoice.subtotal.toFixed(2)}</span>
        </div>
        {invoice.discount_amount > 0 && (
          <div className="flex justify-between text-muted-foreground">
            <span>Discount</span>
            <span>-{invoice.discount_amount.toFixed(2)}</span>
          </div>
        )}
        {invoice.supply_type ? (
          <>
            <div className="flex justify-between text-muted-foreground">
              <span>Taxable value</span>
              <span>{invoice.taxable_amount.toFixed(2)}</span>
            </div>
            {invoice.supply_type === 'intra' ? (
              <>
                <div className="flex justify-between text-muted-foreground">
                  <span>CGST</span>
                  <span>{(invoice.cgst_amount ?? 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>SGST</span>
                  <span>{(invoice.sgst_amount ?? 0).toFixed(2)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between text-muted-foreground">
                <span>IGST</span>
                <span>{(invoice.igst_amount ?? 0).toFixed(2)}</span>
              </div>
            )}
          </>
        ) : (
          <div className="flex justify-between text-muted-foreground">
            <span>Tax ({invoice.tax_percentage}%)</span>
            <span>{invoice.tax_amount.toFixed(2)}</span>
          </div>
        )}
        {(invoice.parcel_charge ?? 0) > 0 && (
          <div className="flex justify-between text-muted-foreground">
            <span>Parcel charges ({invoice.parcel_count ?? 0})</span>
            <span>{(invoice.parcel_charge ?? 0).toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between text-base font-semibold">
          <span>Total</span>
          <span>{invoice.total_amount.toFixed(2)}</span>
        </div>
        <div className="flex justify-between text-muted-foreground">
          <span>Payment method</span>
          <span className="uppercase">{invoice.payment_method}</span>
        </div>
        {invoice.payment_reference && (
          <div className="flex justify-between gap-4 text-muted-foreground">
            <span>Reference</span>
            {/* Breaks rather than overflows: a UPI transaction id is long, and it is only useful
                if the whole thing is readable when matching it to a statement. */}
            <span className="break-all text-right font-medium">{invoice.payment_reference}</span>
          </div>
        )}
        {invoice.amount_tendered !== null && (
          <div className="flex justify-between text-muted-foreground">
            <span>Amount tendered</span>
            <span>{invoice.amount_tendered.toFixed(2)}</span>
          </div>
        )}
        {invoice.change_due !== null && (
          <div className="flex justify-between text-muted-foreground">
            <span>Change due</span>
            <span>{invoice.change_due.toFixed(2)}</span>
          </div>
        )}
        {invoice.payment_status !== 'paid' && invoice.payment_status !== 'cancelled' && (
          <>
            <div className="flex justify-between text-muted-foreground">
              <span>Paid</span>
              <span>{invoice.paid_amount.toFixed(2)}</span>
            </div>
            <div className="flex justify-between font-medium">
              <span>Outstanding</span>
              <span className={invoice.is_overdue ? 'text-destructive' : ''}>{invoice.outstanding_amount.toFixed(2)}</span>
            </div>
            {invoice.due_date && (
              <div className="flex justify-between text-muted-foreground">
                <span>Due date</span>
                <span className={invoice.is_overdue ? 'text-destructive' : ''}>{invoice.due_date}</span>
              </div>
            )}
          </>
        )}
      </div>
      {invoice.supply_type && (invoice.gst_breakdown?.length ?? 0) > 0 && (
        <GstBreakdownTable
          className="mt-2"
          supplyType={invoice.supply_type}
          rows={(invoice.gst_breakdown ?? []).map((row) => ({
            rate: row.rate,
            taxable: row.taxable_amount,
            cgst: row.cgst_amount,
            sgst: row.sgst_amount,
            igst: row.igst_amount,
            tax: row.tax_amount,
          }))}
        />
      )}
    </div>
  );
}
