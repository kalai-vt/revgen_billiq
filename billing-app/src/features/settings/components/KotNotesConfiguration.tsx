import { useState } from 'react';
import { ConfirmationDialog } from '@/components/shared/ConfirmationDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { QuickInstruction } from '@/features/restaurant/api';
import { useEditKotNotesConfiguration } from '@/features/restaurant/lib/useKotNotes';
import { apiErrorMessage } from '@/lib/query-error';

export function KotNotesConfiguration() {
  const form = useEditKotNotesConfiguration();
  const [deleting, setDeleting] = useState<QuickInstruction | null>(null);
  const { draft, setDraft, save, remove } = form;
  if (!form.query.data?.enabled) return null;

  return <section aria-labelledby="kot-notes-heading" className="mt-4 space-y-3 border-t pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="kot-notes-heading" className="font-semibold">KOT Notes Configuration</h3>
      <Button type="button" size="sm" onClick={() => form.edit()}>Add quick instruction</Button>
    </div>
    {form.query.data.items.length === 0 && <p className="text-sm text-muted-foreground">No quick instructions configured.</p>}
    <ul className="divide-y rounded-md border">
      {form.query.data.items.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
        <div>
          <p className="text-sm font-medium">{item.label}</p>
          {!item.enabled && <p className="text-xs text-muted-foreground">Disabled</p>}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" aria-label={`Edit ${item.label}`} onClick={() => form.edit(item)}>Edit</Button>
          <Button size="sm" variant="ghost" aria-label={`Delete ${item.label}`} onClick={() => { remove.reset(); setDeleting(item); }}>Delete</Button>
        </div>
      </li>)}
    </ul>
    {draft && <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) setDraft(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{draft.id ? 'Edit quick instruction' : 'Add quick instruction'}</DialogTitle></DialogHeader>
        <label className="grid gap-1 text-sm">Instruction
          <Input value={draft.label} maxLength={80} onChange={(event) => setDraft({ ...draft, label: event.target.value })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
          Enabled
        </label>
        {save.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(save.error, 'Could not save the quick instruction.')}</p>}
        <DialogFooter><Button disabled={!draft.label.trim() || save.isPending} onClick={() => save.mutate()}>Save instruction</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
    {deleting && <ConfirmationDialog
      open onOpenChange={(open) => { if (!open && !remove.isPending) setDeleting(null); }}
      title={`Delete ${deleting.label}?`}
      description="Existing order items keep any notes already selected."
      confirmLabel="Delete instruction" destructive isConfirming={remove.isPending}
      onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
    >
      {remove.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(remove.error, 'Could not delete the quick instruction.')}</p>}
    </ConfirmationDialog>}
  </section>;
}
