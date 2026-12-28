import { useCallback, useState } from 'react';
import type { CheckoutPaymentLeg, PaymentMethod } from '@/features/pos/api';
import type { CheckoutDraftLeg } from '../api';

export const PAYMENT_LABELS: Record<PaymentMethod, string> = { cash: 'Cash', card: 'Card', upi: 'UPI' };

function minorUnits(text: string) {
  if (!/^\d{1,12}(\.\d{0,2})?$/.test(text.trim())) return 0;
  const [whole, cents = ''] = text.trim().split('.');
  return Number(whole) * 100 + Number(cents.padEnd(2, '0'));
}

export function useSplitPayment(total: number, methods: PaymentMethod[], partial: boolean, initial?: { split_active: boolean; split_rows: CheckoutDraftLeg[] } | null) {
  const [active, setActive] = useState(initial?.split_active ?? false);
  const [rows, setRows] = useState<CheckoutDraftLeg[]>(initial?.split_rows ?? []);
  const draft = (method: PaymentMethod): CheckoutDraftLeg => ({ method, amount: '', reference: '' });
  const restore = useCallback((enabled: boolean, entries: CheckoutDraftLeg[]) => {
    setActive(enabled);
    setRows(entries);
  }, []);
  function toggle() {
    if (!active && !rows.length && methods.length > 1) setRows([draft(methods[0]), draft(methods[1])]);
    setActive(!active);
  }
  const paid = rows.reduce((sum, row) => sum + minorUnits(row.amount), 0);
  const remaining = Math.round(total * 100) - paid;
  const valid = rows.length >= 2 && rows.every((row) => minorUnits(row.amount) > 0 && methods.includes(row.method))
    && (partial ? remaining > 0 : remaining === 0);
  const legs: CheckoutPaymentLeg[] = rows.map((row) => ({
    payment_method: row.method, amount: minorUnits(row.amount) / 100, payment_reference: row.reference.trim() || null,
  }));
  return {
    active, toggle, rows, valid, legs, restore, entered: paid / 100, remaining: remaining / 100,
    edit: (index: number, patch: Partial<CheckoutDraftLeg>) => setRows((previous) => previous.map((row, i) => i === index ? { ...row, ...patch } : row)),
    remove: (index: number) => setRows((previous) => previous.filter((_, i) => i !== index)),
    add: () => setRows((previous) => previous.length >= 10 ? previous : [...previous, draft(methods[0] ?? 'cash')]),
  };
}
