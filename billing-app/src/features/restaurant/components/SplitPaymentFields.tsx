import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PaymentMethod } from '@/features/pos/api';
import { PAYMENT_LABELS, type useSplitPayment } from '../lib/splitPayment';

export function SplitPaymentFields({ split, methods }: { split: ReturnType<typeof useSplitPayment>; methods: PaymentMethod[] }) {
  return (
    <div className="space-y-2 rounded-md border p-3">
      {split.rows.map((row, i) => (
        <div key={i} className="grid grid-cols-2 gap-1">
          <select aria-label={`Payment method ${i + 1}`} className="rounded-md border bg-background px-2 text-sm" value={row.method} onChange={(e) => split.edit(i, { method: e.target.value as PaymentMethod })}>
            {methods.map((method) => <option key={method} value={method}>{PAYMENT_LABELS[method]}</option>)}
          </select>
          <Input aria-label={`Payment amount ${i + 1}`} value={row.amount} inputMode="decimal" placeholder="0.00" onChange={(e) => split.edit(i, { amount: e.target.value })} />
          <Input aria-label={`Reference ${i + 1}`} value={row.reference} placeholder="Reference (optional)" maxLength={80} onChange={(e) => split.edit(i, { reference: e.target.value })} />
          <Button size="sm" variant="ghost" disabled={split.rows.length <= 2} onClick={() => split.remove(i)}>Remove</Button>
        </div>
      ))}
      <Button size="sm" variant="outline" disabled={split.rows.length >= 10} onClick={split.add}>Add payment method</Button>
      <p className="text-xs text-muted-foreground" aria-live="polite">Entered {split.entered.toFixed(2)} · {split.remaining < 0 ? 'Excess' : 'Remaining'} {Math.abs(split.remaining).toFixed(2)}</p>
      <Label className="text-xs font-normal text-muted-foreground">Enter only payments you have confirmed receiving.</Label>
    </div>
  );
}
