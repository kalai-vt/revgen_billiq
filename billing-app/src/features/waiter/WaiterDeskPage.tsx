import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ChefHat, CircleUser, LayoutGrid, List, LogOut, Plus, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { updateProfile } from '@/features/auth/api';
import { ChangePasswordForm } from '@/features/settings/components/ChangePasswordForm';
import { printInPlace } from '@/lib/printing/printInPlace';
import { ApiError } from '@/lib/api-client';
import { apiErrorMessage } from '@/lib/query-error';
import { WaiterReport } from './WaiterReportPage';
import { amount } from './api';
import { useWaiterDesk } from './useWaiterDesk';

type View = 'Tables' | 'My Orders' | 'My Overview' | 'Profile';
const nav = [
  { label: 'Tables', Icon: LayoutGrid }, { label: 'My Orders', Icon: List },
  { label: 'My Overview', Icon: Receipt }, { label: 'Profile', Icon: CircleUser },
] as const;

function WaiterProfile() {
  const { user, setUser } = useAuth();
  const [firstName, setFirstName] = useState(user?.first_name ?? '');
  const [lastName, setLastName] = useState(user?.last_name ?? '');
  const [mobile, setMobile] = useState(user?.mobile ?? '');
  const save = useMutation({
    mutationFn: () => updateProfile({ first_name: firstName.trim(), last_name: lastName.trim(), mobile: mobile.trim() || null }),
    onSuccess: setUser,
  });
  function submit(event: FormEvent) { event.preventDefault(); save.mutate(); }
  return <div className="max-w-xl space-y-5">
    <h1 className="text-3xl font-semibold tracking-tight">My profile</h1>
    <Card className="p-4"><form className="space-y-3" onSubmit={submit}>
      <div><Label htmlFor="waiter-first">First name</Label><Input id="waiter-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} required maxLength={100} /></div>
      <div><Label htmlFor="waiter-last">Last name</Label><Input id="waiter-last" value={lastName} onChange={(e) => setLastName(e.target.value)} required maxLength={100} /></div>
      <div><Label htmlFor="waiter-mobile">Phone</Label><Input id="waiter-mobile" type="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} maxLength={50} /></div>
      <Button disabled={save.isPending || !firstName.trim() || !lastName.trim()}>Save profile</Button>
      {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">Profile saved.</p>}
      {save.isError && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(save.error, 'Could not save your profile.')}</p>}
    </form></Card>
    <Card className="p-4"><h2 className="font-semibold">Change password</h2><ChangePasswordForm /></Card>
  </div>;
}

export function WaiterDeskPage() {
  const { user, tenant, logout } = useAuth();
  const [view, setView] = useState<View>('Tables');
  const [payment, setPayment] = useState<'cash' | 'upi' | 'card'>('cash');
  const [confirm, setConfirm] = useState(false);
  const desk = useWaiterDesk(user?.id ?? '', !!user);
  const data = desk.workspace.isError ? undefined : desk.workspace.data;
  const locked = desk.workspace.error instanceof ApiError && [401, 403].includes(desk.workspace.error.status);
  const order = desk.order.isError ? undefined : desk.order.data;
  const currency = data?.currency;
  const total = (order?.totals?.total ?? 0) + (order?.parcel_charge ?? 0);
  const lines = order?.items.filter((item) => !item.is_cancelled) ?? [];
  const editable = order?.status === 'open';
  const print = (id: string) => void printInPlace({ kind: 'invoice', id });
  function go(next: View) { desk.select(null); setView(next); }
  function start(table: string | null) { setPayment('cash'); setView('My Orders'); desk.act({ kind: 'start', table }); }
  function open(id: string) { setPayment('cash'); desk.select(id); setView('My Orders'); }
  return <div className="min-h-screen bg-muted/40 md:grid md:grid-cols-[205px_1fr]">
    <aside className="flex flex-col gap-2 bg-sidebar p-3 text-sidebar-foreground md:min-h-screen">
      <div className="p-2 text-lg font-semibold">RevGen BillIQ</div>
      {!locked && <nav aria-label="Waiter" className="grid grid-cols-2 gap-1 sm:flex md:flex-col">{nav.map(({ label, Icon }) =>
        <button key={label} aria-current={view === label ? 'page' : undefined}
          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${view === label ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'hover:bg-sidebar-accent/70'}`}
          onClick={() => go(label)}><Icon size={17} /> {label}</button>)}</nav>}
      <Button variant="ghost" size="sm" className="mt-auto justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => void logout()}><LogOut size={16} /> Sign out</Button>
    </aside>
    <div>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-5 py-4 text-sm">
        <span className="text-muted-foreground">{tenant?.company_name ?? 'BillIQ'}</span>
        <strong>{user?.first_name} {user?.last_name}</strong>
      </header>
      <main className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
        {desk.workspace.isPending ? <p role="status">Loading your workspace…</p> : !data ? (
          <Card className="p-4" role="alert">
            <h1 className="text-lg font-semibold">{locked ? 'Waiter access unavailable' : 'Could not load the workspace'}</h1>
            <p className="text-sm text-muted-foreground">{apiErrorMessage(desk.workspace.error, 'Check your connection and try again.')}</p>
            <Button variant="outline" onClick={() => void desk.workspace.refetch()}>Retry</Button>
          </Card>
        ) : <>
          {desk.error && <p role="alert" className="rounded-md border border-destructive/40 bg-background p-3 text-sm text-destructive">{apiErrorMessage(desk.error, 'Could not update the order.')}</p>}
          {desk.message && <p role="status" className="rounded-md border bg-background p-3 text-sm">{desk.message}</p>}
          {view === 'Tables' && <>
            <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl font-semibold tracking-tight">Tables</h1>
              <Button disabled={desk.pending} onClick={() => start(null)}>New takeaway order</Button>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{data.tables.map((table) => (
              <button key={table.id} disabled={desk.pending || (!table.order_id && table.status !== 'available')}
                className="min-h-24 rounded-lg border bg-background p-3 text-left shadow-sm hover:border-primary disabled:opacity-65"
                onClick={() => table.order_id ? open(table.order_id) : start(table.id)}>
                <strong>{table.name}</strong><p className="mt-1 text-sm capitalize text-muted-foreground">{table.floor && `${table.floor} · `}{table.order_id ? 'Your order' : table.status}</p>
              </button>
            ))}</div>
            {data.tables.length === 0 && <p className="text-muted-foreground">No tables have been configured.</p>}
          </>}
          {view === 'My Orders' && !desk.selected && <>
            <h1 className="text-3xl font-semibold tracking-tight">My Orders</h1>
            {data.orders.length === 0 && <p className="text-muted-foreground">No open orders. Open a table or start a takeaway order.</p>}
            {data.orders.map((row) => <Card key={row.id} className="flex-row items-center justify-between gap-3 p-4">
              <div><strong>{row.order_number}</strong><p className="text-sm text-muted-foreground">{data.tables.find((t) => t.id === row.table_id)?.name ?? 'Takeaway'} · {amount(row.total, currency)}</p></div>
              <Button variant="outline" onClick={() => open(row.id)}>Resume order</Button>
            </Card>)}
          </>}
          {view === 'My Orders' && desk.selected && <>
            <Button variant="ghost" onClick={() => desk.select(null)}><ArrowLeft size={16} /> My Orders</Button>
            {desk.order.isPending && <p role="status">Loading order…</p>}
            {desk.order.isError && <p role="alert">{apiErrorMessage(desk.order.error, 'Could not open this order.')}</p>}
            {order && <>
              <h1 className="text-2xl font-semibold">{order.table_name ?? 'Takeaway'} <span className="text-muted-foreground">· {order.order_number}</span></h1>
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <Card className="gap-3 p-4">
                  <h2 className="font-semibold">Current order</h2>
                  {lines.length === 0 && <p className="text-sm text-muted-foreground">Add an item from the menu.</p>}
                  {lines.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                    <div><strong className="text-sm">{item.product_name}</strong><p className="text-xs text-muted-foreground">{amount(item.line_total, currency)} · {item.sent_quantity} sent</p></div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="icon-sm" aria-label={`Decrease ${item.product_name}`} disabled={!editable || desk.pending || item.quantity <= item.sent_quantity}
                        onClick={() => desk.act({kind:'quantity',id:order.id,item:item.id,quantity:Math.max(item.sent_quantity,item.quantity-1)})}>−</Button>
                      <span>{item.quantity}</span>
                      <Button variant="outline" size="icon-sm" aria-label={`Increase ${item.product_name}`} disabled={!editable || desk.pending}
                        onClick={() => desk.act({kind:'quantity',id:order.id,item:item.id,quantity:item.quantity+1})}>+</Button>
                    </div>
                  </div>)}
                  <div className="flex justify-between font-semibold"><span>Payable</span><span>{amount(total, currency)}</span></div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => desk.select(null)} disabled={desk.pending}>Hold order</Button>
                    {editable && data.kitchen_enabled && <Button variant="outline" disabled={desk.pending || !lines.some((x) => x.quantity > x.sent_quantity)}
                      onClick={() => desk.act({kind:'kitchen',id:order.id})}><ChefHat size={16} /> Send to kitchen</Button>}
                    {editable && data.checkout_enabled && <Button disabled={desk.pending || !lines.length} onClick={() => setConfirm(true)}>Checkout</Button>}
                    {order.invoice_id && <Button variant="outline" onClick={() => print(order.invoice_id!)}>Print receipt</Button>}
                  </div>
                  {editable && !data.checkout_enabled && <p className="text-xs text-muted-foreground">The cashier can close this bill.</p>}
                </Card>
                {editable && <Card className="gap-3 p-4">
                  <h2 className="font-semibold">Menu</h2>
                  <Input aria-label="Search menu" placeholder="Search menu" value={desk.search} onChange={(e) => desk.setSearch(e.target.value)} />
                  {desk.menu.isPending && <p role="status" className="text-sm">Loading menu…</p>}
                  {desk.menu.isError && <p role="alert" className="text-sm">{apiErrorMessage(desk.menu.error, 'Menu unavailable.')}</p>}
                  {desk.menu.data?.items.length === 0 && <p className="text-sm text-muted-foreground">No items found.</p>}
                  {desk.menu.data?.items.map((item) => <div key={item.id} className="flex items-center justify-between gap-2 border-b pb-2 text-sm">
                    <div><strong>{item.name}</strong><p className="text-xs text-muted-foreground">{amount(item.selling_price,currency)}</p></div>
                    <Button variant="outline" size="icon-sm" aria-label={`Add ${item.name}`} disabled={desk.pending} onClick={() => desk.act({kind:'add',id:order.id,product:item.id})}><Plus size={16} /></Button>
                  </div>)}
                  <div className="flex gap-2">
                    <Button variant="ghost" disabled={desk.page <= 1} onClick={() => desk.setPage(desk.page-1)}>Previous</Button>
                    <Button variant="ghost" disabled={!desk.menu.data?.has_more} onClick={() => desk.setPage(desk.page+1)}>Next</Button>
                  </div>
                </Card>}
              </div>
            </>}
          </>}
          {view === 'My Overview' && <WaiterReport personal onPrint={print} />}
          {view === 'Profile' && <WaiterProfile />}
        </>}
      </main>
    </div>
    {data && <Dialog open={confirm && !!order} onOpenChange={setConfirm}>
      <DialogContent>
        <DialogHeader><DialogTitle>Collect {amount(total, currency)}</DialogTitle></DialogHeader>
        <label className="block text-sm">Payment method
          <select className="mt-1 block w-full rounded-md border bg-background p-2" value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>
            <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option>
          </select>
        </label>
        <Button disabled={desk.pending} onClick={() => { if (order) { setConfirm(false); desk.act({kind:'bill', id:order.id, payment,total}); } }}>Confirm payment</Button>
      </DialogContent>
    </Dialog>}
    {data && <Dialog open={!!desk.billed} onOpenChange={(open) => {if (!open) desk.dismissBill();}}>
      <DialogContent><DialogHeader><DialogTitle>Bill {desk.billed?.number} completed</DialogTitle></DialogHeader>
        <Button onClick={() => desk.billed && print(desk.billed.id)}>Print receipt</Button>
        <Button variant="outline" onClick={desk.dismissBill}>Done</Button>
      </DialogContent>
    </Dialog>}
  </div>;
}
