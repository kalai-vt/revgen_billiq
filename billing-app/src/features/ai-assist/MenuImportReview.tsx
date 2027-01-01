import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { MENU_FIELDS, type AssistTurn, type MenuRow } from './api';

export function MenuImportReview({ turn, busy, onEdit, onConfirm, onCancel, onDownload }: {
  turn: AssistTurn; busy: boolean; onEdit: (row: MenuRow) => Promise<unknown>; onConfirm: () => void;
  onCancel: () => void; onDownload: () => void;
}) {
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<MenuRow | null>(null);
  const preview = turn.import;
  if (!preview) return null;
  const editable = turn.status === 'pending';
  const size = 6;
  const pages = Math.ceil(preview.rows.length / size);
  const start = Math.min(page, pages - 1) * size;
  const outcomes = new Map(turn.import_result?.rows?.map(({ row, outcome }) => [row, outcome]));
  return <section className="space-y-3 rounded-lg border bg-muted/20 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold break-all" dir="auto">{preview.filename}</p>
      <Button type="button" size="sm" variant="outline" onClick={onDownload}>Download template</Button>
    </div>
    <p>{preview.ready} ready · {preview.blocked} included rows need review</p>
    {turn.import_result && <p role="status">{turn.import_result.created} created · {turn.import_result.updated} updated</p>}
    {preview.rows.slice(start, start + size).map((row) => <div key={row.row} className="space-y-2 rounded-md border p-2">
      <div className="flex flex-wrap justify-between gap-2">
        <p className="font-medium" dir="auto">{row.values.name || 'Unnamed product'} · {row.source}</p>
        {editable && <Button type="button" size="sm" variant="outline" disabled={busy || edit !== null} onClick={() => setEdit(row)}>Review row</Button>}
      </div>
      <p className="text-muted-foreground">{row.values.identifier_value || 'Missing identifier'} · {row.values.selling_price || 'Missing price'} · {outcomes.get(row.row) ?? (row.include ? row.action : 'Skipped')}</p>
      {!!row.missing_fields?.length && <p className="text-xs text-destructive">
        Missing fields · {row.missing_fields.map((field) => MENU_FIELDS[field]).join(', ')}
      </p>}
      {row.messages.map((message) => <p key={message} className="text-xs text-muted-foreground" dir="auto">{message}</p>)}
      {row.previous && <dl className="flex flex-wrap gap-x-3 text-xs">
        {Object.entries(row.previous).map(([key, value]) => <div key={key}><dt className="inline">Current {key.toLowerCase()} </dt><dd className="inline" dir="auto">{value}</dd></div>)}
      </dl>}
      {editable && edit?.row === row.row && <div className="grid gap-2 sm:grid-cols-2">
        {Object.entries(MENU_FIELDS).filter(([field]) => !preview.price_only || field === 'selling_price').map(([field, label]) => {
          const key = field as keyof typeof MENU_FIELDS;
          return <label key={field} className="grid gap-1 text-xs">{label}<input value={edit.values[key]} dir="auto"
            onChange={(event) => setEdit({ ...edit, values: { ...edit.values, [key]: event.target.value } })}
            className="min-w-0 rounded-md border bg-background p-2 text-sm" /></label>;
        })}
        <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={edit.include}
          onChange={(event) => setEdit({ ...edit, include: event.target.checked })} />{row.action === 'update' ? 'Update this product' : 'Include this product'}</label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="button" size="sm" disabled={busy} onClick={() => void onEdit(edit).then(() => setEdit(null), () => undefined)}>Save review</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEdit(null)}>Discard edits</Button>
        </div>
      </div>}
    </div>)}
    {pages > 1 && <div className="flex items-center justify-between gap-2">
      <Button type="button" size="sm" variant="outline" disabled={page === 0 || !!edit} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page + 1} of {pages}</span>
      <Button type="button" size="sm" variant="outline" disabled={page + 1 >= pages || !!edit} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    {editable && <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={busy || !!edit || preview.blocked > 0 || !preview.ready} onClick={onConfirm}>{preview.price_only ? 'Confirm price changes' : 'Confirm import'}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel review</Button>
    </div>}
  </section>;
}
