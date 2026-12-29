import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useTakeawayBills } from '@/features/restaurant/lib/useTakeawayBills';
import { apiErrorMessage } from '@/lib/query-error';

export function TakeawayPage() {
  const navigate = useNavigate();
  const { bills, choose, input, setInput, page, setPage, hasNextPage } = useTakeawayBills((id) => navigate(`/restaurant/orders/${id}`));
  const error = choose.error ?? bills.error;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 overflow-auto pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold">Open takeaway bills {!!bills.data?.open_count && <Badge variant="secondary">{bills.data.open_count}</Badge>}</h1>
        <Button disabled={choose.isPending} onClick={() => choose.mutate(null)}>New takeaway order</Button>
      </div>
      <Input aria-label="Search takeaway bills" placeholder="Search by order number or customer" value={input} onChange={(e) => setInput(e.target.value)} />
      {error && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(error, 'Could not load takeaway bills.')}</p>}
      {bills.isPending && <p role="status">Loading takeaway bills…</p>}
      {bills.data?.items.length === 0 && <p className="py-6 text-sm text-muted-foreground">No takeaway bills found.</p>}
      {bills.data?.items.map((bill) => (
        <Card key={bill.id} className="flex flex-row flex-wrap items-center justify-between gap-3 p-4">
          <div className="space-y-1">
            <p className="flex items-center gap-2 font-medium">{bill.order_number} <Badge variant="outline">{bill.held ? 'Held' : 'Open'}</Badge></p>
            <p className="text-sm text-muted-foreground">{bill.item_count} items · {bill.total.toFixed(2)}{bill.customer_name ? ` · ${bill.customer_name}` : ''}</p>
            <p className="text-xs text-muted-foreground">Updated {new Date(bill.updated_at).toLocaleString()}</p>
          </div>
          <Button variant="outline" disabled={choose.isPending} onClick={() => choose.mutate(bill.id)}>Resume bill</Button>
        </Card>
      ))}
      {(page > 0 || hasNextPage) && <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={!page || bills.isFetching} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="outline" disabled={!hasNextPage || bills.isFetching} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}
    </div>
  );
}
