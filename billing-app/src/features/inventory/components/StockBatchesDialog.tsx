import { useState, type ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as inventoryApi from '@/features/inventory/api';
import type { BatchStatus, InventoryItem } from '@/features/inventory/api';
import { describeDaysLeft, formatExpiryDate } from '@/features/inventory/lib/expiry';
import { formatQuantityWithUnit } from '@/lib/units';
import { apiErrorMessage } from '@/lib/query-error';

function StatusBadge({ status }: { status: BatchStatus }) {
  if (status === 'expired') return <Badge variant="destructive">Expired</Badge>;
  if (status === 'expiring')
    return (
      <Badge variant="outline" className="border-amber-500 text-amber-600 dark:text-amber-500">
        Expiring soon
      </Badge>
    );
  if (status === 'no_expiry') return <Badge variant="outline">No date</Badge>;
  return <Badge variant="secondary">OK</Badge>;
}

interface StockBatchesDialogProps {
  item: InventoryItem;
  trigger: ReactElement;
}

/** A product's stock split by expiry date, in the order it is sold (earliest expiry first). */
export function StockBatchesDialog({ item, trigger }: StockBatchesDialogProps) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['stock-batches', item.product_id],
    queryFn: () => inventoryApi.getBatches(item.product_id),
    enabled: open,
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Batches — {item.product_name}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          In stock: <span className="font-medium text-foreground">{formatQuantityWithUnit(item.quantity, item.unit)}</span>.
          Sales take the earliest expiry first.
        </p>
        {isLoading && <Skeleton className="h-24 w-full" />}
        {!isLoading && !!error && (
          <EmptyState
            icon={CalendarClock}
            title="Couldn't load batches"
            description={apiErrorMessage(error, 'Something went wrong loading batches.')}
          />
        )}
        {!isLoading && !error && data?.length === 0 && (
          <EmptyState icon={CalendarClock} title="No stock in batches" description="Stock added with an expiry date shows up here." />
        )}
        {!isLoading && !error && !!data?.length && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Expiry</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((batch) => (
                <TableRow key={batch.id}>
                  <TableCell>
                    <span className="font-medium">{formatExpiryDate(batch.expiry_date)}</span>
                    {batch.days_left !== null && (
                      <span className="ml-1.5 text-xs text-muted-foreground">{describeDaysLeft(batch.days_left)}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{formatQuantityWithUnit(batch.quantity, item.unit)}</TableCell>
                  <TableCell>
                    <StatusBadge status={batch.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}
