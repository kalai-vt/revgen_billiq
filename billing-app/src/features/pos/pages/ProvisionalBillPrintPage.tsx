import { useState } from 'react';
import PrintPreview from '@/features/pos/components/PrintPreview';
import { consumeProvisionalBillSnapshot } from '@/features/pos/lib/provisionalBill';

// Support drafts handed off by older open tabs. New print requests pass the snapshot in memory.
export function ProvisionalBillPrintPage() {
  const [snapshot] = useState(consumeProvisionalBillSnapshot);
  if (!snapshot) return <p className="p-8 text-sm text-muted-foreground">Select Print Order Bill from Billing to preview this bill.</p>;
  return <PrintPreview request={{ kind: 'bill', snapshot }} />;
}
