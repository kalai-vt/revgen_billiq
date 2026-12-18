import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Pencil } from 'lucide-react';
import { Button } from '@shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@shared/components/ui/dialog';
import { Input } from '@shared/components/ui/input';
import { Label } from '@shared/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@shared/components/ui/select';
import { ApiError } from '@/lib/api-client';
import { updateBillingLayout, type BillingLayout } from '@/services/featuresApi';

export const BILLING_LAYOUT_LABELS: Record<BillingLayout, string> = {
  simple: 'Simple Billing',
  multi_gst: 'Multiple GST Billing',
};

/** What the field needs from a customer — the Feature Management and Customers lists both carry
 * these. */
export interface BillingLayoutCustomer {
  tenant_id: string;
  company_name: string;
  billing_layout?: BillingLayout;
}

const DESCRIPTIONS: Record<BillingLayout, string> = {
  simple: 'One bill-level tax %, as BillIQ has always billed. Suits restaurants and shops with one tax rate.',
  multi_gst:
    'Each product taxed at its own GST rate (5%, 12%, 18%… on one bill), grouped by rate, with CGST + SGST or IGST. Suits retail shops.',
};

/** The customer's billing screen, with a Change button. Only RevGenIQ staff can change it; the
 * shop's tills pick the new screen up the next time billing opens. Past bills are untouched. */
export function BillingLayoutField({ customer }: { customer: BillingLayoutCustomer }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const current: BillingLayout = customer.billing_layout ?? 'simple';
  const [choice, setChoice] = useState<BillingLayout>(current);
  const [reason, setReason] = useState('');

  const mutation = useMutation({
    mutationFn: () => updateBillingLayout(customer.tenant_id, choice, reason.trim() || undefined),
    onSuccess: () => {
      toast.success(`${customer.company_name} now bills with ${BILLING_LAYOUT_LABELS[choice]}`);
      queryClient.invalidateQueries({ queryKey: ['admin-features', customer.tenant_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-feature-tenant-summary', customer.tenant_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-feature-customers'] });
      queryClient.invalidateQueries({ queryKey: ['admin-customer', customer.tenant_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-customers'] });
      setOpen(false);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not change the billing screen'),
  });

  function start() {
    setChoice(current);
    setReason('');
    setOpen(true);
  }

  return (
    <div>
      <p className="text-xs text-muted-foreground">Billing screen</p>
      <div className="flex items-center gap-1">
        <p className="text-sm font-medium">{BILLING_LAYOUT_LABELS[current]}</p>
        <Button variant="ghost" size="icon-xs" aria-label="Change billing screen" onClick={start}>
          <Pencil className="size-3" />
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change billing screen</DialogTitle>
            <DialogDescription>
              Which billing screen {customer.company_name}'s tills show. They switch the next time billing opens; bills
              already made keep the tax they were made with.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="billing-layout-choice" className="text-xs">
                Billing screen
              </Label>
              <Select value={choice} onValueChange={(v) => setChoice(v as BillingLayout)}>
                <SelectTrigger id="billing-layout-choice" className="w-full" aria-label="Billing screen">
                  <SelectValue>{(v: string | null) => (v ? BILLING_LAYOUT_LABELS[v as BillingLayout] : 'Choose one')}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(BILLING_LAYOUT_LABELS) as BillingLayout[]).map((layout) => (
                    <SelectItem key={layout} value={layout}>
                      {BILLING_LAYOUT_LABELS[layout]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{DESCRIPTIONS[choice]}</p>
            </div>
            {choice === 'multi_gst' && current !== 'multi_gst' && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                Check every product has its GST rate set first: a product with no rate is billed at 0% GST.
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="billing-layout-reason" className="text-xs">
                Reason (optional)
              </Label>
              <Input
                id="billing-layout-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Shop sells items at 5%, 12% and 18% GST"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={choice === current || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
