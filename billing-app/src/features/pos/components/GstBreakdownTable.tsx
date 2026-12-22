import type { SupplyType } from '@/features/pos/api';
import { cn } from '@/lib/utils';

export interface GstBreakdownRow {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
}

interface GstBreakdownTableProps {
  rows: GstBreakdownRow[];
  supplyType: SupplyType;
  className?: string;
}

const money = (value: number) => `₹${value.toFixed(2)}`;

/** A Multiple GST bill's tax, one row per GST rate: the till's live preview and the saved bill
 * both show it, so the cashier sees the same summary the customer's bill will print. */
export function GstBreakdownTable({ rows, supplyType, className }: GstBreakdownTableProps) {
  if (rows.length === 0) return null;
  const intra = supplyType === 'intra';
  const total = rows.reduce(
    (sum, row) => ({
      taxable: sum.taxable + row.taxable,
      cgst: sum.cgst + row.cgst,
      sgst: sum.sgst + row.sgst,
      igst: sum.igst + row.igst,
      tax: sum.tax + row.tax,
    }),
    { taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 },
  );
  const cell = 'px-2 py-1 text-right tabular-nums';
  return (
    <div className={cn('overflow-x-auto rounded-lg border', className)}>
      <table className="w-full text-[11px]" aria-label="GST breakdown">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th className="px-2 py-1 text-left font-medium">GST rate</th>
            <th className={cn(cell, 'font-medium')}>Taxable</th>
            {intra ? (
              <>
                <th className={cn(cell, 'font-medium')}>CGST</th>
                <th className={cn(cell, 'font-medium')}>SGST</th>
              </>
            ) : (
              <th className={cn(cell, 'font-medium')}>IGST</th>
            )}
            <th className={cn(cell, 'font-medium')}>Total GST</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.rate} className="border-t">
              <td className="px-2 py-1">GST {row.rate}%</td>
              <td className={cell}>{money(row.taxable)}</td>
              {intra ? (
                <>
                  <td className={cell}>{money(row.cgst)}</td>
                  <td className={cell}>{money(row.sgst)}</td>
                </>
              ) : (
                <td className={cell}>{money(row.igst)}</td>
              )}
              <td className={cell}>{money(row.tax)}</td>
            </tr>
          ))}
          {rows.length > 1 && (
            <tr className="border-t font-semibold">
              <td className="px-2 py-1">Total</td>
              <td className={cell}>{money(total.taxable)}</td>
              {intra ? (
                <>
                  <td className={cell}>{money(total.cgst)}</td>
                  <td className={cell}>{money(total.sgst)}</td>
                </>
              ) : (
                <td className={cell}>{money(total.igst)}</td>
              )}
              <td className={cell}>{money(total.tax)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
