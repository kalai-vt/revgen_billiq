import { useParams } from 'react-router-dom';
import PrintPreview from '@/features/pos/components/PrintPreview';

export function ReturnPrintPage() {
  const { id } = useParams<{ id: string }>();
  return id ? <PrintPreview request={{ kind: 'return', id }} /> : null;
}
