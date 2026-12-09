import { Minus, Plus } from 'lucide-react';
import { IconButton } from '@/components/ui/icon-button';

/** Most parcels one bill can carry — the server refuses more (InvoiceCreate.parcel_count). */
export const MAX_PARCELS = 99;

interface ParcelChargeInputProps {
  count: number;
  /** The shop's per-parcel charge (Settings > Other settings). */
  perParcel: number;
  onChange: (count: number) => void;
}

/** − / count / + for the number of parcels on a bill. The charge is count × the shop's default
 * amount, added after tax. Going down to 0 takes the charge off this bill (a dine-in table). */
export function ParcelChargeInput({ count, perParcel, onChange }: ParcelChargeInputProps) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 p-1.5 text-xs">
      <div className="min-w-0">
        <p className="text-muted-foreground">Parcel charges</p>
        <p className="text-[11px] text-muted-foreground/80">₹{perParcel.toFixed(2)} each</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <IconButton
          tooltip="One parcel less"
          variant="outline"
          size="icon"
          className="size-6 rounded-full"
          aria-label="Decrease parcels"
          disabled={count <= 0}
          onClick={() => onChange(Math.max(0, count - 1))}
        >
          <Minus className="size-3" />
        </IconButton>
        <span className="w-6 text-center font-semibold tabular-nums" aria-label="Parcels" aria-live="polite">
          {count}
        </span>
        <IconButton
          tooltip="One parcel more"
          variant="outline"
          size="icon"
          className="size-6 rounded-full"
          aria-label="Increase parcels"
          disabled={count >= MAX_PARCELS}
          onClick={() => onChange(Math.min(MAX_PARCELS, count + 1))}
        >
          <Plus className="size-3" />
        </IconButton>
      </div>
    </div>
  );
}
