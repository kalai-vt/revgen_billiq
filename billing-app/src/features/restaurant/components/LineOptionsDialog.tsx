import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiErrorMessage } from '@/lib/query-error';
import { KitchenNoteFields } from './ItemNotesDialog';
import { useLineOptions, type LineOptionsTarget } from '../lib/useLineOptions';

export function LineOptionsDialog({ onClose, ...target }: LineOptionsTarget & { onClose: () => void }) {
  const orderLine = 'orderId' in target;
  const name = orderLine ? target.item.product_name : target.productName;
  const form = useLineOptions(target);
  return <Dialog open onOpenChange={(open) => { if (!open && !form.save.isPending) onClose(); }}>
    <DialogContent className="max-h-[85vh] overflow-auto">
      <DialogHeader><DialogTitle>{name}</DialogTitle><DialogDescription>{orderLine ? 'Choose options for the unsent quantity.' : 'Choose add-ons and preparation instructions.'}</DialogDescription></DialogHeader>
      {orderLine && <>
      <label className="grid gap-1 text-sm">Quantity to edit <Input inputMode="decimal" value={form.quantity} onChange={(e) => form.setQuantity(e.target.value)} /></label>
      <fieldset className="flex gap-2 rounded border p-2 text-sm">
        <legend>Fulfillment</legend>
        <Button type="button" size="sm" aria-pressed={form.mode === 'dine_in'} variant={form.mode === 'dine_in' ? 'default' : 'outline'} onClick={() => form.setMode('dine_in')}>Dine-in</Button>
        <Button type="button" size="sm" aria-pressed={form.mode === 'parcel'} variant={form.mode === 'parcel' ? 'default' : 'outline'} onClick={() => form.setMode('parcel')}>Parcel</Button>
      </fieldset>
      </>}
      {form.options.data?.filter((option) => option.kind === 'addon').map((option) => (
        <label key={option.id} className="flex items-center justify-between gap-2 text-sm">
          {option.name} · {Number(option.rate).toFixed(2)}
          <Input className="w-20" type="number" min={0} max={option.max_quantity} step={1} value={form.addons[option.id] ?? 0} onChange={(e) => form.setAddon(option.id, Number(e.target.value))} />
        </label>
      ))}
      {form.options.data?.filter((option) => option.kind === 'instruction').map((option) => (
        <fieldset key={option.id} className="grid gap-1 rounded border p-2 text-sm">
          <legend>{option.name}{option.required ? ' (required)' : ''}</legend>
          {option.choices.map((choice) => <label key={choice} className="flex gap-2">
            <input type={option.allow_multiple ? 'checkbox' : 'radio'} name={option.id} checked={form.instructions[option.id]?.includes(choice) ?? false} onChange={() => form.setInstruction(option.id, choice, option.allow_multiple)} />{choice}
          </label>)}
          {!option.required && !option.allow_multiple && <button type="button" className="w-fit text-primary hover:underline" onClick={() => form.clearInstruction(option.id)}>Clear selection</button>}
        </fieldset>
      ))}
      {orderLine && <KitchenNoteFields form={form.kitchenNote} />}
      {form.options.data?.length === 0 && <p className="text-sm text-muted-foreground">No add-ons or instructions assigned to this product.</p>}
      {form.options.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(form.options.error, 'Could not load menu options.')}</p>}
      {form.save.error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(form.save.error, 'Could not save these options.')}</p>}
      <DialogFooter>
        <Button disabled={form.save.isPending || !form.valid} onClick={() => form.save.mutate()}>Save options</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
