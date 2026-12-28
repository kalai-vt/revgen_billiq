import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Plus, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModulePage } from '@/components/layout/ModulePage';
import { TablePagination } from '@/components/shared/TablePagination';
import { ExportDropdown, type ExportFormat } from '@/components/shared/ExportDropdown';
import { ApiError } from '@/lib/api-client';
import { downloadBlob } from '@/lib/download-blob';
import { useAuth } from '@/features/auth/hooks/useAuth';
import * as productsApi from '@/features/products/api';
import { ProductFormDialog } from '@/features/products/components/ProductFormDialog';
import { ProductSearchBar } from '@/features/products/components/ProductSearchBar';
import { ProductTable } from '@/features/products/components/ProductTable';
import { usePaginatedProducts } from '@/features/products/hooks/usePaginatedProducts';
import type { ProductSortField } from '@/features/products/api';
import { useModifierCatalogAccess } from '@/features/restaurant/lib/useModifierCatalog';

const EXPORT_FILENAMES: Record<ExportFormat, string> = {
  excel: 'products.xlsx',
  pdf: 'products.pdf',
  csv: 'products.csv',
};

const PAGE_SIZE = 20;

export function ProductsPage() {
  const { user } = useAuth();
  const canCreate = user?.role === 'owner' || user?.role === 'manager';
  const options = useModifierCatalogAccess();

  const [searchParams] = useSearchParams();
  const initialQ = searchParams.get('q') ?? '';
  const [qInput, setQInput] = useState(initialQ);
  const [q, setQ] = useState(initialQ);
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<ProductSortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [qInput]);

  useEffect(() => {
    setPage(1);
  }, [categoryId]);

  const handleSort = useCallback(
    (field: ProductSortField) => {
      if (field === sortBy) {
        setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortBy(field);
        setSortDir('asc');
      }
    },
    [sortBy],
  );

  const { data, isLoading, error } = usePaginatedProducts({
    q: q || undefined,
    shortcuts: true,
    category_id: categoryId || undefined,
    page,
    page_size: PAGE_SIZE,
    sort_by: sortBy,
    sort_dir: sortDir,
  });

  async function handleExport(format: ExportFormat) {
    try {
      const blob = await productsApi.exportProducts(format, { q: q || undefined, category_id: categoryId || undefined, shortcuts: true });
      downloadBlob(blob, EXPORT_FILENAMES[format]);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not export products');
    }
  }

  return (
    <ModulePage
      header={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Products</h1>
            <p className="text-sm text-muted-foreground">Manage your product catalog.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ExportDropdown onExport={handleExport} />
            {canCreate && (options.addons || options.instructions) && (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/restaurant/menu-options" />}>Menu options</Button>
            )}
            {canCreate && (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/products/import" />}>
                <Upload className="size-4" />
                Import
              </Button>
            )}
            {canCreate && (
              <ProductFormDialog
                trigger={
                  <Button size="sm">
                    <Plus className="size-4" />
                    New product
                  </Button>
                }
              />
            )}
          </div>
        </div>
      }
      filters={
        <ProductSearchBar q={qInput} onQChange={setQInput} categoryId={categoryId} onCategoryIdChange={setCategoryId} />
      }
      footer={
        <TablePagination total={data?.total ?? 0} page={page} pageSize={PAGE_SIZE} onPageChange={setPage} itemLabel="product" />
      }
    >
      <ProductTable data={data} isLoading={isLoading} error={error} sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
    </ModulePage>
  );
}
