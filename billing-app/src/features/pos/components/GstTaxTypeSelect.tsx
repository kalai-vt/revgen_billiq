import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { SupplyType } from '@/features/pos/api';

const SUPPLY_LABELS: Record<SupplyType, string> = {
  intra: 'CGST + SGST',
  inter: 'IGST',
};

interface GstTaxTypeSelectProps {
  /** What the shop's and the buyer's states decide on their own. */
  autoSupplyType: SupplyType;
  /** The cashier's choice for this bill, or null to follow autoSupplyType. */
  override: SupplyType | null;
  onChange: (override: SupplyType | null) => void;
}

/** Multiple GST billing's stand-in for the Tax % field: each product already carries its own GST
 * rate, so the only tax choice left at the till is CGST + SGST (buyer in the shop's state) or
 * IGST (buyer in another state). Normally automatic; the cashier can override it for one bill. */
export function GstTaxTypeSelect({ autoSupplyType, override, onChange }: GstTaxTypeSelectProps) {
  return (
    <>
      <Label
        htmlFor="gst-tax-type"
        className="h-8 w-full justify-start rounded-lg border border-input bg-transparent px-2.5 text-xs font-normal text-muted-foreground"
      >
        Tax type
      </Label>
      <Select
        value={override ?? 'auto'}
        onValueChange={(value) => onChange(value === 'auto' ? null : (value as SupplyType))}
      >
        <SelectTrigger id="gst-tax-type" className="w-full text-xs" aria-label="Tax type">
          <SelectValue>
            {(value: string | null) =>
              value === 'intra' || value === 'inter' ? SUPPLY_LABELS[value] : `${SUPPLY_LABELS[autoSupplyType]} (auto)`
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">Auto · {SUPPLY_LABELS[autoSupplyType]}</SelectItem>
          <SelectItem value="intra">CGST + SGST (same state)</SelectItem>
          <SelectItem value="inter">IGST (other state)</SelectItem>
        </SelectContent>
      </Select>
    </>
  );
}
