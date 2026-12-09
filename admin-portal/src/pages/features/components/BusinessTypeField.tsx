import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { listBusinessTypes, updateBusinessType, type BusinessKind } from '@/services/featuresApi';

/** What the field needs from a customer — both the Feature Management and the Customers lists
 * carry these. */
export interface BusinessTypeCustomer {
  tenant_id: string;
  company_name: string;
  industry: string | null;
  industry_label?: string | null;
  business_kind?: BusinessKind;
}

/** The customer's business type, with a Change button. A Restaurant / Café can have the restaurant
 * modules (tables, kitchen tickets, parcel charges); a Retail shop can't, and the apps call its
 * products "Products" rather than "Menu". */
export function BusinessTypeField({ customer }: { customer: BusinessTypeCustomer }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const { data: types } = useQuery({ queryKey: ['admin-business-types'], queryFn: listBusinessTypes, staleTime: Infinity });
  const current = customer.industry_label ?? customer.industry ?? '—';
  const picked = types?.find((t) => t.value === choice);
  const leavingFood = customer.business_kind === 'food' && picked?.kind === 'retail';

  const mutation = useMutation({
    mutationFn: () => updateBusinessType(customer.tenant_id, choice!, reason.trim() || undefined),
    onSuccess: () => {
      toast.success(`${customer.company_name} is now set up as ${picked?.label ?? choice}`);
      queryClient.invalidateQueries({ queryKey: ['admin-features', customer.tenant_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-feature-tenant-summary', customer.tenant_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-feature-customers'] });
      queryClient.invalidateQueries({ queryKey: ['admin-customer', customer.tenant_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-customers'] });
      setOpen(false);
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not change the business type'),
  });

  function start() {
    setChoice(customer.industry);
    setReason('');
    setOpen(true);
  }

  return (
    <div>
      <p className="text-xs text-muted-foreground">Business type</p>
      <div className="flex items-center gap-1">
        <p className="text-sm font-medium">{current}</p>
        <Button variant="ghost" size="icon-xs" aria-label="Change business type" onClick={start}>
          <Pencil className="size-3" />
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change business type</DialogTitle>
            <DialogDescription>
              A Restaurant / Café can have tables, kitchen tickets and parcel charges, and its products are called
              the Menu. A Retail shop bills from a plain product list.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="business-type-choice" className="text-xs">
                Business type
              </Label>
              <Select value={choice} onValueChange={(v) => setChoice(v)}>
                <SelectTrigger id="business-type-choice" className="w-full" aria-label="Business type">
                  <SelectValue>{(v: string | null) => types?.find((t) => t.value === v)?.label ?? 'Choose one'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(types ?? []).map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {leavingFood && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                Tables, kitchen tickets and parcel charges stop showing for this customer straight away. Their tables and
                past orders are kept; switching back brings them back.
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="business-type-reason" className="text-xs">
                Reason (optional)
              </Label>
              <Input
                id="business-type-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Signed up as a restaurant by mistake"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!choice || choice === customer.industry || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
