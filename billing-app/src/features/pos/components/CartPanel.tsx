import { useState } from 'react';
import { ShoppingCart, Trash2 } from 'lucide-react';
import { ConfirmationDialog } from '@/components/shared/ConfirmationDialog';
import { CartLineItem, GST_CART_COLUMNS } from '@/features/pos/components/CartLineItem';
import { GstBreakdownTable } from '@/features/pos/components/GstBreakdownTable';
import type { CartLine } from '@/features/pos/hooks/useCart';
import type { GstBill } from '@/features/pos/lib/gstCalc';
import type { OrderItem } from '@/features/restaurant/api';
import { lineDetails } from '@/features/restaurant/lib/lineDetails';
import { cn } from '@/lib/utils';

interface CartPanelProps {
  lines: CartLine[];
  onQuantityChange: (productId: string, quantity: number) => void;
  onPriceChange: (productId: string, price: number | null) => void;
  onRemove: (productId: string) => void;
  onClear: () => void;
  canOverridePrice: boolean;
  onEditOrderItem?: (item: OrderItem) => void;
  /** Multiple GST billing: the live GST bill for these lines (same order). Adds the GST columns
   * and the rate-wise GST summary. Left out on the Simple screen. */
  gstBill?: GstBill | null;
}

export function CartPanel({
  lines,
  onQuantityChange,
  onPriceChange,
  onRemove,
  onClear,
  canOverridePrice,
  onEditOrderItem,
  gstBill,
}: CartPanelProps) {
  const [clearCartOpen, setClearCartOpen] = useState(false);

  function handleClear() {
    if (lines.length === 0) return;
    setClearCartOpen(true);
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">
          Current Cart <span className="font-normal text-muted-foreground">({lines.length} item{lines.length === 1 ? '' : 's'})</span>
        </h2>
        <button
          type="button"
          onClick={handleClear}
          disabled={lines.length === 0}
          className="flex items-center gap-1 text-xs font-medium text-destructive hover:underline disabled:pointer-events-none disabled:opacity-40"
        >
          Clear Cart
          <Trash2 className="size-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border scrollbar-thin">
        {lines.length === 0 ? (
          <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <ShoppingCart className="size-8" />
            <p className="text-xs">Cart is empty. Search and add products.</p>
          </div>
        ) : (
          <div className="px-2">
            {gstBill && (
              <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background py-1.5 text-[11px] font-medium text-muted-foreground">
                <div className="min-w-0 flex-1 pl-11">Product</div>
                <div className={cn(GST_CART_COLUMNS.price, 'shrink-0 text-right')}>Unit price</div>
                <div className={cn(GST_CART_COLUMNS.qty, 'shrink-0 text-center')}>Qty</div>
                <div className={cn(GST_CART_COLUMNS.rate, 'shrink-0 text-right')}>GST %</div>
                <div className={cn(GST_CART_COLUMNS.tax, 'shrink-0 text-right')}>GST</div>
                <div className={cn(GST_CART_COLUMNS.total, 'shrink-0 text-right')}>Line total</div>
                <div className={cn(GST_CART_COLUMNS.remove, 'shrink-0')} />
              </div>
            )}
            {lines.map((line, index) => {
              const item = line.orderItem;
              const lineId = item?.id ?? line.product.id;
              const details = lineDetails(item?.fulfillment_mode, item?.modifier_snapshot, true);
              return <div key={item?.id ?? line.product.id} className="border-b last:border-0">
                <CartLineItem
                line={line}
                onQuantityChange={(qty) => onQuantityChange(lineId, qty)}
                onPriceChange={(price) => onPriceChange(lineId, price)}
                onRemove={() => onRemove(lineId)}
                canOverridePrice={canOverridePrice}
                gst={gstBill?.lines[index] ?? null}
                />
                {(details.length > 0 || (onEditOrderItem && item && item.quantity > item.sent_quantity)) && (
                  <div className="space-y-1 pb-2 pl-11 text-xs text-muted-foreground">
                    {details.map((detail) => <p key={detail}>{detail}</p>)}
                    {onEditOrderItem && item && item.quantity > item.sent_quantity && (
                      <button className="font-medium text-primary hover:underline" type="button" onClick={() => onEditOrderItem(item)}>Edit options</button>
                    )}
                  </div>
                )}
              </div>;
            })}
          </div>
        )}
      </div>

      {gstBill && lines.length > 0 && (
        <div className="shrink-0 space-y-1">
          <GstBreakdownTable rows={gstBill.breakdown} supplyType={gstBill.supplyType} />
          {gstBill.pricesIncludeTax && (
            <p className="text-[11px] text-muted-foreground">Prices include GST — the GST shown is already inside them.</p>
          )}
        </div>
      )}

      <ConfirmationDialog
        open={clearCartOpen}
        onOpenChange={setClearCartOpen}
        title="Clear Cart?"
        description="Are you sure you want to remove all items from the current cart? This action cannot be undone."
        confirmLabel="Clear Cart"
        destructive
        onConfirm={() => {
          onClear();
          setClearCartOpen(false);
        }}
      />
    </div>
  );
}
