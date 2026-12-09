import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ModulePage } from '@/components/layout/ModulePage';
import { TablePagination } from '@/components/shared/TablePagination';
import { ExportDropdown, type ExportFormat } from '@/components/shared/ExportDropdown';
import { ApiError } from '@/lib/api-client';
import { downloadBlob } from '@/lib/download-blob';
import * as inventoryApi from '@/features/inventory/api';
import { InventoryFilters, type StockStatusFilter } from '@/features/inventory/components/InventoryFilters';
import { useFeatureFlag } from '@/features/settings/hooks/useFeatureFlags';
import { InventoryTable } from '@/features/inventory/components/InventoryTable';
import { usePaginatedInventory } from '@/features/inventory/hooks/usePaginatedInventory';
import type { InventorySortField } from '@/features/inventory/api';

const PAGE_SIZE = 20;

const EXPORT_FILENAMES: Record<ExportFormat, string> = {
  excel: 'inventory.xlsx',
  pdf: 'inventory.pdf',
  csv: 'inventory.csv',
};

const LINKABLE_STATUSES: StockStatusFilter[] = ['low', 'out', 'expiring', 'expired'];

export function InventoryListPage() {
  const [searchParams] = useSearchParams();
  const showExpiry = useFeatureFlag('batch_expiry');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState('');
  // ?stock_status=expiring — where an expiry alert in the notification bell lands.
  const linkedStatus = searchParams.get('stock_status') as StockStatusFilter | null;
  const [stockStatus, setStockStatus] = useState<StockStatusFilter>(
    linkedStatus && LINKABLE_STATUSES.includes(linkedStatus) ? linkedStatus : 'all',
  );
  // Following another alert while already on this page changes only the query string.
  const [seenLinkedStatus, setSeenLinkedStatus] = useState(linkedStatus);
  if (linkedStatus !== seenLinkedStatus) {
    setSeenLinkedStatus(linkedStatus);
    if (linkedStatus && LINKABLE_STATUSES.includes(linkedStatus)) setStockStatus(linkedStatus);
  }
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<InventorySortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(qInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [qInput]);

  useEffect(() => {
    setPage(1);
  }, [categoryId, stockStatus]);

  const handleSort = useCallback(
    (field: InventorySortField) => {
      if (field === sortBy) {
        setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortBy(field);
        setSortDir('asc');
      }
    },
    [sortBy],
  );

  const { data, isLoading, error } = usePaginatedInventory({
    q: q || undefined,
    category_id: categoryId || undefined,
    stock_status: stockStatus === 'all' ? undefined : stockStatus,
    page,
    page_size: PAGE_SIZE,
    sort_by: sortBy,
    sort_dir: sortDir,
  });

  async function handleExport(format: ExportFormat) {
    try {
      const blob = await inventoryApi.exportInventory(format, {
        q: q || undefined,
        category_id: categoryId || undefined,
        stock_status: stockStatus === 'all' ? undefined : stockStatus,
      });
      downloadBlob(blob, EXPORT_FILENAMES[format]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not export inventory');
    }
  }

  return (
    <ModulePage
      header={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Inventory</h1>
            <p className="text-sm text-muted-foreground">Stock levels and pricing for every product.</p>
          </div>
          <ExportDropdown onExport={handleExport} />
        </div>
      }
      filters={
        <InventoryFilters
          q={qInput}
          onQChange={setQInput}
          categoryId={categoryId}
          onCategoryIdChange={setCategoryId}
          stockStatus={stockStatus}
          onStockStatusChange={setStockStatus}
          showExpiry={showExpiry}
        />
      }
      footer={
        <TablePagination total={data?.total ?? 0} page={page} pageSize={PAGE_SIZE} onPageChange={setPage} itemLabel="product" />
      }
    >
      <InventoryTable data={data} isLoading={isLoading} error={error} sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
    </ModulePage>
  );
}
