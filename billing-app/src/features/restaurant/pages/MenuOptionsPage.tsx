import { Link } from 'react-router-dom';
import { ModulePage } from '@/components/layout/ModulePage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiErrorMessage } from '@/lib/query-error';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useModifierCatalog } from '../lib/useModifierCatalog';

export function MenuOptionsPage() {
  const { user } = useAuth();
  const form = useModifierCatalog(user?.role === 'owner' || user?.role === 'manager');
  const draft = form.draft;
  const products = form.products.data;
  return <ModulePage header={<div className="flex items-center justify-between gap-3">
    <h1 className="text-2xl font-semibold">Menu options</h1>
    <Link to="/products" className="text-sm text-primary hover:underline">Back to products</Link>
  </div>}>
    {!form.enabled ? <p className="text-sm text-muted-foreground">Menu options are unavailable.</p> : <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {form.addons && <Button onClick={() => form.edit('addon')}>New add-on</Button>}
        {form.instructions && <Button onClick={() => form.edit('instruction')}>New instruction group</Button>}
      </div>
      {form.catalog.isLoading && <p>Loading options…</p>}
      {form.catalog.error && <p role="alert">{apiErrorMessage(form.catalog.error, 'Could not load options.')}</p>}
      {form.catalog.data?.length === 0 && <p className="text-sm text-muted-foreground">No menu options yet.</p>}
      {form.catalog.data?.map((option) => <div key={option.id} className="flex items-center justify-between gap-2 rounded-lg border p-3">
        <div>
          <p className="font-medium">{option.name}</p>
          <p className="text-sm text-muted-foreground">{option.kind === 'addon' ? `Add-on · ₹${Number(option.rate).toFixed(2)}` : 'Preparation instructions'} · {option.active ? 'Active' : 'Inactive'}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => form.edit(option)}>Edit</Button>
      </div>)}
    </div>}
    {draft && <Dialog open onOpenChange={(open) => { if (!open && !form.save.isPending) form.close(); }}>
      <DialogContent className="max-h-[85vh] overflow-auto">
        <DialogHeader><DialogTitle>{draft.kind === 'addon' ? 'Add-on' : 'Preparation instruction group'}</DialogTitle><DialogDescription>Choose the categories or products where this option appears.</DialogDescription></DialogHeader>
        <label className="grid gap-1 text-sm">Name <Input value={draft.name} maxLength={120} onChange={(event) => form.update({ name: event.target.value })} /></label>
        {draft.kind === 'addon' ? <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-sm">Price per add-on (₹)<Input type="number" min={0} step="0.01" value={draft.rate} onChange={(event) => form.update({ rate: event.target.value })} /></label>
          <label className="grid gap-1 text-sm">Maximum quantity<Input type="number" min={1} max={99} value={draft.max_quantity} onChange={(event) => form.update({ max_quantity: Number(event.target.value) })} /></label>
        </div> : <>
          <label className="grid gap-1 text-sm">Choices (one per line)<textarea className="rounded border bg-background p-2" rows={3} value={form.choices} onChange={(event) => form.setChoices(event.target.value)} /></label>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={draft.required} onChange={(event) => form.update({ required: event.target.checked })} /> Require a choice</label>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={draft.allow_multiple} onChange={(event) => form.update({ allow_multiple: event.target.checked })} /> Allow multiple choices</label>
        </>}
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={draft.active} onChange={(event) => form.update({ active: event.target.checked })} /> Active</label>
        <fieldset className="grid max-h-36 gap-1 overflow-auto rounded border p-2 text-sm">
          <legend>Categories ({draft.category_ids.length} selected)</legend>
          {form.categories.data?.map((category) => <label key={category.id} className="flex gap-2"><input type="checkbox" checked={draft.category_ids.includes(category.id)} onChange={() => form.toggleMapping('category_ids', category.id)} />{category.name}</label>)}
        </fieldset>
        <fieldset className="grid gap-2 rounded border p-2 text-sm">
          <legend>Products ({draft.product_ids.length} selected)</legend>
          <Input aria-label="Search products" placeholder="Search products" value={form.search} onChange={(event) => form.setSearch(event.target.value)} />
          <div className="grid max-h-32 gap-1 overflow-auto">
            {products?.items.map((product) => <label key={product.id} className="flex gap-2"><input type="checkbox" checked={draft.product_ids.includes(product.id)} onChange={() => form.toggleMapping('product_ids', product.id)} />{product.name}</label>)}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={form.page === 1} onClick={() => form.setPage(form.page - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={!products || products.page * products.page_size >= products.total} onClick={() => form.setPage(form.page + 1)}>Next</Button>
          </div>
        </fieldset>
        {(form.save.error || form.products.error || form.categories.error) && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(form.save.error ?? form.products.error ?? form.categories.error, 'Could not load or save this option.')}</p>}
        <DialogFooter><Button disabled={!form.valid || form.save.isPending} onClick={() => form.save.mutate()}>Save option</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </ModulePage>;
}
