import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { TeamMemberFormDialog } from '@/features/auth/components/TeamMemberFormDialog';
import { TeamMemberTable } from '@/features/auth/components/TeamMemberTable';
import { apiErrorMessage } from '@/lib/query-error';
import * as api from './api';

export function WaiterReport({ personal = false, onPrint }: { personal?: boolean; onPrint?: (id: string) => void }) {
  const { user } = useAuth();
  const [period, setPeriod] = useState<api.Period>('today');
  const [selected, setSelected] = useState<string>();
  const report = useQuery({
    queryKey: ['waiter', user?.id, 'report', personal, period, selected],
    queryFn: () => personal ? api.overview(period) : api.performance('web', period, selected),
    refetchInterval: personal ? 12000 : false,
  });
  const data = report.isError ? undefined : report.data;
  const currency = data?.currency;
  const total = data?.waiters.reduce((sum, row) => sum + row.net_billed, 0) ?? 0;
  const count = data?.waiters.reduce((sum, row) => sum + row.bills_served, 0) ?? 0;
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{personal ? 'My Overview' : 'Team Performance'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{personal ? 'Your orders and bills' : 'Sales credited to each waiter'}</p>
        </div>
        <div className="flex items-center gap-2">
          {!personal && selected && <Button variant="outline" onClick={() => setSelected(undefined)}>All waiters</Button>}
          <select aria-label="Reporting period" className="rounded-md border bg-background px-3 py-2 text-sm" value={period}
            onChange={(e) => setPeriod(e.target.value as api.Period)}>
            {api.periods.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
          </select>
        </div>
      </div>
      {report.isPending && <p role="status">Loading report…</p>}
      {report.isError && <div role="alert" className="rounded-md border p-4">
        {apiErrorMessage(report.error, 'Could not load the report.')} <Button variant="ghost" onClick={() => void report.refetch()}>Retry</Button>
      </div>}
      {data && <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            ['Net billed', api.amount(total, currency)],
            ['Bills served', count],
            [personal ? 'Orders opened' : 'Active waiters', personal ? data.waiters[0]?.orders_opened ?? 0 : data.waiters.filter((x) => x.active).length],
          ].map(([label, value], index) => <Card className={`gap-1 p-4 ${index === 0 ? 'col-span-2 border-primary/30 bg-primary/5 sm:col-span-1' : ''}`} key={label}>
            <div className="text-sm text-muted-foreground">{label}</div><strong className="text-2xl tabular-nums">{value}</strong>
          </Card>)}
        </div>
        {!personal && <Card className="gap-0 overflow-x-auto p-0">
          <h2 className="border-b px-4 py-3 font-semibold">Waiter breakdown</h2>
          {data.waiters.length ? <table className="w-full min-w-[480px] text-left text-sm">
            <thead className="bg-muted/40 text-muted-foreground"><tr>
              {['Waiter', 'Orders opened', 'Bills served', 'Bills processed', 'Net billed'].map((name) => <th key={name} className="p-3">{name}</th>)}
            </tr></thead>
            <tbody>{data.waiters.map((r) => <tr key={r.id} className="border-t">
              <td className="p-3"><button className="font-medium text-primary underline" onClick={() => setSelected(r.id)}>{r.name}</button></td>
              <td className="p-3">{r.orders_opened}</td><td className="p-3">{r.bills_served}</td>
              <td className="p-3">{r.bills_processed}</td><td className="p-3">{api.amount(r.net_billed, currency)}</td>
            </tr>)}</tbody>
          </table> : <p className="p-4 text-sm text-muted-foreground">No waiter accounts yet.</p>}
        </Card>}
        {(personal || selected) && <Card className="gap-0 p-0">
          <h2 className="border-b px-4 py-3 font-semibold">{personal ? 'My recent bills' : 'Recent bills for this waiter'}</h2>
          {data.bills.length ? data.bills.map((bill) => <div key={bill.id} className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 last:border-0">
            <div><strong className="text-sm">{bill.invoice_number}</strong><p className="text-xs capitalize text-muted-foreground">
              {bill.status === 'refunded' ? 'Refunded' : bill.payment_status.replace(/_/g, ' ')} · {new Date(bill.created_at).toLocaleString('en-IN', { timeZone: data.timezone, dateStyle: 'medium', timeStyle: 'short' })}
            </p>
              {!personal && bill.billed_by && <p className="text-xs text-muted-foreground">Billed by {bill.billed_by}</p>}
            </div>
            <div className="flex items-center gap-3"><span className="font-semibold">{api.amount(bill.net_billed, currency)}</span>
              {onPrint && <Button size="sm" variant="outline" onClick={() => onPrint(bill.id)}>Print receipt</Button>}</div>
          </div>) : <p className="p-4 text-sm text-muted-foreground">No bills in this period.</p>}
        </Card>}
        <p className="text-xs text-muted-foreground">Net billed includes GST and deducts finalized refunds on these bills.</p>
      </>}
    </section>
  );
}

export function WaiterReportPage() {
  const { user } = useAuth();
  const client = useQueryClient();
  const config = useQuery({ queryKey: ['waiter-management', user?.id], queryFn: api.getManagement });
  const toggle = useMutation({
    mutationFn: api.allowCheckout,
    onSuccess: () => void client.invalidateQueries({ queryKey: ['waiter-management', user?.id] }),
  });
  const management = config.data;
  const available = management && (management.platforms.web || management.platforms.android);
  const openOrders = useQuery({
    queryKey: ['restaurant', 'open-waiter-orders', user?.id], queryFn: api.openWaiterOrders,
    enabled: !!available, refetchInterval: 12000,
  });
  const owner = user?.role === 'owner';
  if (config.isPending) return <p role="status" className="p-6">Loading waiter settings…</p>;
  if (config.isError) return <p role="alert" className="p-6">{apiErrorMessage(config.error, 'Could not load waiter settings.')}</p>;
  return <div className="mx-auto max-w-6xl space-y-5 p-4 md:p-6">
    {management?.platforms.web && management.can_view_reports ? <WaiterReport />
      : <Card className="p-4"><p>{management?.platforms.web ? 'Ask the owner for report access.' : 'Waiter reporting is disabled on web.'}</p></Card>}
    {available && <Card className="gap-2 p-4">
      <h2 className="font-semibold">Open waiter orders</h2>
      {openOrders.isPending && <p role="status" className="text-sm">Loading open orders…</p>}
      {openOrders.isError && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(openOrders.error, 'Could not load open orders.')}</p>}
      {openOrders.data?.length === 0 && <p className="text-sm text-muted-foreground">No open waiter orders.</p>}
      {openOrders.data?.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
        <span>{row.order_number} · {row.waiter_name} · {row.order_type === 'takeaway' ? 'Takeaway' : 'Table order'}</span>
        <Link className="font-medium text-primary underline" to={`/restaurant/orders/${row.id}`}>Open order</Link>
      </div>)}
    </Card>}
    {owner && available && <Card className="gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Waiter accounts</h2>
        <TeamMemberFormDialog waiterOnly allowWaiter />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={management.checkout_enabled}
          disabled={toggle.isPending} onChange={(e) => toggle.mutate(e.target.checked)} />
        Allow waiters to close and collect payment for their bills
      </label>
      {toggle.isError && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(toggle.error, 'Could not save checkout access.')}</p>}
      <TeamMemberTable waiterAccess />
    </Card>}
  </div>;
}
