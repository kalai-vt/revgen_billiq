import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { RECEIPT_FIELDS, RECEIPT_LINE_FIELDS, type AssistTurn, type Receipt } from './api';

export function PurchaseReview({ turn, busy, onSave, onConfirm, onCancel }: {
  turn: AssistTurn; busy: boolean; onSave: (receipt: Receipt) => Promise<unknown>; onConfirm: () => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Receipt | null>(null);
  const preview = turn.purchase;
  if (!preview) return null;
  const receipt = draft ?? preview.receipt;
  const editable = turn.status === 'pending';
  return <section className="space-y-3 rounded-lg border bg-muted/20 p-3">
    <p className="font-semibold break-all" dir="auto">{preview.filename}</p>
    {turn.purchase_result && <p role="status">Received {turn.purchase_result.purchase_number} · {turn.purchase_result.total.toFixed(2)}</p>}
    <dl className="grid grid-cols-2 gap-2">
      {Object.entries(RECEIPT_FIELDS).map(([field, label]) => {
        const key = field as keyof typeof RECEIPT_FIELDS;
        return draft ? <label key={key} className="grid gap-1">{label}<input className="min-w-0 rounded-md border bg-background p-2" value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>
          : <div key={key}><dt className="text-xs text-muted-foreground">{label}</dt><dd dir="auto">{receipt[key] || 'Missing'}</dd></div>;
      })}
    </dl>
    <p>Calculated total {preview.calculated.toFixed(2)}</p>
    {preview.issues.map((issue) => <p key={issue} className="text-destructive">{issue}</p>)}
    <div className="max-h-72 space-y-2 overflow-auto">
      {receipt.lines.map((line, index) => <div key={index} className="space-y-2 rounded-md border p-2">
        <p className="font-medium" dir="auto">{line.product || 'Unknown product'} · {line.source || `Line ${index + 1}`}</p>
        {!draft && <p>{line.quantity || 'Missing quantity'} {line.unit} · Unit cost {line.cost || 'missing'} · Tax {line.tax || 'missing'}% · Discount {line.discount || 'missing'} · Expiry {line.expiry || '—'}</p>}
        {preview.rows[index].before !== null && <p>Stock {preview.rows[index].before} → {preview.rows[index].after ?? '—'}</p>}
        {preview.rows[index].issues.map((issue) => <p key={issue} className="text-xs text-destructive">{issue}</p>)}
        {draft && <div className="grid gap-2 sm:grid-cols-2">{Object.entries(RECEIPT_LINE_FIELDS).map(([field, label]) => {
          const key = field as keyof typeof RECEIPT_LINE_FIELDS;
          return <label key={field} className="grid gap-1 text-xs">{label}<input className="min-w-0 rounded-md border bg-background p-2" value={line[key]}
            onChange={(event) => setDraft({ ...draft, lines: draft.lines.map((entry, position) => position === index ? { ...entry, [key]: event.target.value } : entry) })} /></label>;
        })}</div>}
      </div>)}
    </div>
    {editable && <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Confirmation receives stock, updates recorded cost, and records an unpaid purchase.</p>
      <div className="flex flex-wrap gap-2">
        {draft ? <>
          <Button type="button" size="sm" disabled={busy} onClick={() => void onSave(draft).then(() => setDraft(null), () => undefined)}>Save review</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDraft(null)}>Discard edits</Button>
        </> : <>
          <Button type="button" size="sm" disabled={busy || !preview.ready} onClick={onConfirm}>Confirm receipt</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDraft(receipt)}>Edit review</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel receipt</Button>
        </>}
      </div>
    </div>}
  </section>;
}
