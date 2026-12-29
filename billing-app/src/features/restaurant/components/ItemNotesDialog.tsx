import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiErrorMessage } from '@/lib/query-error';
import { updateItemNotes, type OrderItem, type RestaurantOrder } from '../api';
import { useKotNoteDraft } from '../lib/useKotNotes';

export function KitchenNoteFields({ form }: { form: ReturnType<typeof useKotNoteDraft> }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="space-y-3">
    {form.enabled && <div className="space-y-2">
      <Button type="button" variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        Quick Instructions{form.ids.length ? ` (${form.ids.length} selected)` : ''}
      </Button>
      {expanded && <div className="max-h-48 space-y-2 overflow-auto rounded-md border p-3">
        {!form.choices.length && !form.retained.length && <p className="text-sm text-muted-foreground">No quick instructions configured.</p>}
        {[...form.choices, ...form.retained].map((choice) => {
          const checked = form.ids.includes(choice.id);
          return <label key={choice.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={checked} disabled={!checked && form.ids.length >= 20} onChange={() => form.toggle(choice.id)} />
            {choice.label}
          </label>;
        })}
      </div>}
    </div>}
    <label className="grid gap-1 text-sm">
      {form.enabled ? 'Custom Note' : 'Kitchen note'}
      <textarea className="min-h-20 rounded-md border bg-background px-3 py-2" value={form.note} maxLength={500} onChange={(event) => form.setNote(event.target.value)} />
    </label>
  </div>;
}

export function ItemNotesDialog({ item, orderId, onClose, onSaved }: {
  item: OrderItem; orderId: string; onClose: () => void; onSaved: (order: RestaurantOrder) => void;
}) {
  const form = useKotNoteDraft(item);
  const save = useMutation({
    mutationFn: () => updateItemNotes(orderId, [item.id], form.payload),
    onSuccess: onSaved,
  });
  return <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent className="max-h-[85vh] overflow-auto">
      <DialogHeader>
        <DialogTitle>Notes for {item.product_name}</DialogTitle>
        <DialogDescription>These notes appear below the item on the next kitchen ticket.</DialogDescription>
      </DialogHeader>
      <KitchenNoteFields form={form} />
      {save.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(save.error, 'Could not save kitchen notes.')}</p>}
      <DialogFooter>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>Save notes</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
