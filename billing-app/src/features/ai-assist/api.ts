import { request, requestBlob } from '@/lib/api-client';

export type AiCapability = 'search' | 'sales' | 'price' | 'parcel' | 'voice' | 'guide' | 'daily' | 'inventory' |
  'outstanding' | 'quality' | 'report' | 'menu' | 'recommend' | 'import_products' | 'procurement' | 'schedule' |
  'import_customers' | 'import_inventory';

export interface AssistConfig {
  capabilities: Partial<Record<AiCapability, boolean>>;
  natural_language: boolean;
  speech: boolean;
}

export const MENU_FIELDS = {
  name: 'Product name', identifier_value: 'Identifier', category: 'Category', cost_price: 'Cost price',
  selling_price: 'Selling price', tax_rate_percent: 'Tax %', barcode: 'Barcode', unit: 'Unit', track_expiry: 'Track expiry',
} as const;
export type MenuValues = Record<keyof typeof MENU_FIELDS, string>;
export interface MenuRow {
  row: number;
  source: string;
  values: MenuValues;
  include: boolean;
  action: 'create' | 'update';
  valid: boolean;
  messages: string[];
  missing_fields?: (keyof typeof MENU_FIELDS)[];
  previous?: Record<string, string | number> | null;
}
export type ExportFormat = 'xlsx' | 'pdf' | 'template';

export const RECEIPT_FIELDS = { vendor: 'Supplier name', invoice: 'Invoice number', purchase_date: 'Invoice date (YYYY-MM-DD)', total: 'Invoice total' } as const;
export const RECEIPT_LINE_FIELDS = { product: 'Product code or name', quantity: 'Quantity', cost: 'Unit cost', tax: 'Tax %',
  discount: 'Discount amount', expiry: 'Expiry (YYYY-MM-DD)', unit: 'Unit' } as const;
export type ReceiptLine = Record<keyof typeof RECEIPT_LINE_FIELDS, string> & { source: string };
export type Receipt = Record<keyof typeof RECEIPT_FIELDS, string> & { lines: ReceiptLine[] };
export const ASSIST_DOCUMENTS = [
  { kind: 'menu', capability: 'import_products', label: 'Menu', tabular: false },
  { kind: 'purchase', capability: 'procurement', label: 'Purchase bill', tabular: false },
  { kind: 'customers', capability: 'import_customers', label: 'Customers', tabular: true },
  { kind: 'inventory', capability: 'import_inventory', label: 'Inventory', tabular: true },
] as const;
export type DocumentKind = typeof ASSIST_DOCUMENTS[number]['kind'];
export type AssistChart = { type?: 'line' | 'bar' | 'pie' | 'donut'; label: string; points: { label: string; value: number }[] };
type ReportOptions = {
  start: string;
  end: string;
  group: 'day' | 'category' | 'payment' | 'product' | 'overview';
  chart: AssistChart['type'] | null;
  payment: 'cash' | 'card' | 'upi' | 'bank_transfer' | 'other' | null;
};

export interface AssistTurn {
  id: string;
  status: 'answered' | 'pending' | 'applied' | 'expired' | 'cancelled';
  created_at: string;
  conversation_id?: string | null;
  question?: string | null;
  question_at?: string;
  answered_at?: string;
  message: string;
  currency?: string;
  items?: { name: string; code: string; price: number }[];
  suggestions?: string[];
  sales?: { from: string; to: string; net_sales: number; orders: number; average_order: number; currency: string; as_of: string };
  review?: { account: string; target: string; field: string; before: number; after: number; effect: string; currency: string; expires_at: string };
  setting?: { target: string; field: string; before: string; after: string; effect: string };
  table?: { headers: string[]; rows: (string | number)[][]; note: string; as_of: string; from?: string; to?: string;
            chart?: AssistChart };
  steps?: string[];
  workflow?: 'billing' | 'kitchen' | 'products' | 'reports';
  report_options?: ReportOptions;
  draft?: string;
  import?: { filename: string; revision: string; ready: number; blocked: number; rows: MenuRow[]; price_only?: boolean };
  import_result?: { created: number; updated: number; rows?: { row: number; code: string; outcome: 'created' | 'updated' }[] };
  purchase?: { filename: string; revision: string; receipt: Receipt; calculated: number; ready: boolean; issues: string[];
    rows: { issues: string[]; before: number | null; after: number | null; total: number | null }[] };
  purchase_result?: { purchase_number: string; total: number; status: string };
  template_preview?: 'customers' | 'inventory';
}

const base = '/api/ai-assist';

export function assistStartupIssue(error: Error | null | undefined) {
  if (!error) return null;
  const status = 'status' in error ? error.status : undefined;
  if (status === 404) return {
    title: 'AI Assist is unavailable on this server',
    detail: 'The connected BillIQ server needs the AI Assist backend update. You can close this panel and continue billing.',
    retry: false,
  };
  if (status === 403) return {
    title: 'AI Assist access is unavailable',
    detail: 'Check that AI Assist is enabled for this account and that your role has access.',
    retry: false,
  };
  if (status === 401) return {
    title: 'Sign in again to open AI Assist',
    detail: 'Your session expired.',
    retry: false,
  };
  return {
    title: 'Could not load AI Assist',
    detail: 'Check your connection and try again.',
    retry: true,
  };
}

export const getAssistConfig = () => request<AssistConfig>(`${base}/config`);
export const getAssistHistory = () => request<AssistTurn[]>(`${base}/turns`);
export const askAssistant = (message: string, conversationId?: string) => request<AssistTurn>(`${base}/turns`, {
  method: 'POST', body: JSON.stringify({ message, conversation_id: conversationId }),
});
export const confirmAssistChange = (id: string, revision?: string) => request<AssistTurn>(`${base}/turns/${encodeURIComponent(id)}/confirm`, {
  method: 'POST', body: JSON.stringify({ confirm: true, revision }),
});
export const cancelAssistChange = (id: string) => request<AssistTurn>(`${base}/turns/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
export const transcribeAssistAudio = (form: FormData) => request<{ text: string }>(`${base}/transcribe`, { method: 'POST', body: form });
export const getAssistSpeech = (id: string) => request<{ audio: string }>(`${base}/turns/${encodeURIComponent(id)}/speech`, { method: 'POST' });
export async function uploadAssistDocument({ kind, form, conversationId }: { kind: DocumentKind; form: FormData; conversationId?: string }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const section = ASSIST_DOCUMENTS.find((document) => document.kind === kind)?.tabular ? 'import-previews' : 'imports';
    const query = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : '';
    return await request<AssistTurn>(`${base}/${section}/${kind}${query}`, { method: 'POST', body: form, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}
export function editAssistMenu(id: string, revision: string, row: Pick<MenuRow, 'row' | 'values' | 'include'>) {
  return request<AssistTurn>(`${base}/imports/menu/${encodeURIComponent(id)}`, {
    method: 'PUT', body: JSON.stringify({ revision, rows: [row] }),
  });
}
export function editAssistPurchase(id: string, revision: string, receipt: Receipt) {
  return request<AssistTurn>(`${base}/imports/purchase/${encodeURIComponent(id)}`, {
    method: 'PUT', body: JSON.stringify({ revision, receipt }),
  });
}

function exportPath(id: string, format: ExportFormat) {
  const encoded = encodeURIComponent(id);
  return format === 'template' ? `${base}/imports/menu/${encoded}/template?` : `${base}/turns/${encoded}/export?format=${format}&`;
}
export const downloadAssistResult = (id: string, format: ExportFormat) => requestBlob(exportPath(id, format) + 'delivery=file');
export const getAssistExport = (id: string, format: ExportFormat) =>
  request<{ content: string; mime_type: string; name: string }>(exportPath(id, format) + 'delivery=json');

export function assistMoney(amount: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
}

export function assistReportPrompt(options: ReportOptions) {
  const payment = options.payment ? ` only ${options.payment.replace('_', ' ')}` : '';
  const chart = options.chart ? ` as a ${options.chart} chart` : '';
  return `Report by ${options.group} from ${options.start} to ${options.end}${payment}${chart}`;
}

export function assistExamples(config: AssistConfig | undefined, pathname?: string) {
  const labels = { search: 'Find coffee', sales: "Last month's sales", guide: 'BillIQ guide', daily: 'Daily summary',
    inventory: 'Inventory health', outstanding: 'Overdue invoices', quality: 'Check data quality',
    report: 'Report by category last month', menu: 'Menu performance', recommend: 'Recommend price for Coffee at 45%',
    price: 'Price Coffee to 120', parcel: 'Parcel charge to 10', schedule: 'Daily summary at 20:00' } as const;
  const preferred: (keyof typeof labels)[] = [];
  if (pathname && /^\/(products|menu)(\/|$)/.test(pathname)) preferred.push('search', 'quality', 'recommend');
  if (pathname && /^\/(analytics|dashboard|overview)(\/|$)/.test(pathname)) preferred.push('sales', 'report', 'daily');
  return [...new Set([...preferred, ...(Object.keys(labels) as (keyof typeof labels)[])])]
    .filter((key) => config?.capabilities[key]).map((key) => labels[key]);
}
