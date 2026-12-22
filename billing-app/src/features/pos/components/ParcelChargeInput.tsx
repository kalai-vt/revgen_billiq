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

export function ParcelChargeInput({ count, perParcel, onChange }: ParcelChargeInputProps) {
  return (
    <div className="flex items-center flex-wrap justify-between gap-2 rounded-lg border bg-muted/20 p-1.5 text-xs">
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={count > 0}
          onChange={(event) => onChange(event.target.checked ? 1 : 0)}
        />
        Add Parcel Charges
      </label>
      {count > 0 && (
        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-1 text-[11px] text-muted-foreground">₹{perParcel.toFixed(2)} each</span>
          <IconButton
            tooltip="One parcel less"
            variant="outline"
            size="icon"
            className="size-6 rounded-full"
            aria-label="Decrease parcels"
            disabled={count <= 1}
            onClick={() => onChange(Math.max(1, count - 1))}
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
      )}
    </div>
  );
}
