import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAssistPage } from './AiAssistPage';
import { askAssistant, confirmAssistChange, downloadAssistResult, getAssistConfig, getAssistHistory, uploadAssistDocument, type AssistTurn } from './api';

vi.mock('@/lib/download-blob', () => ({ downloadBlob: vi.fn() }));
vi.mock('@/lib/echarts/BaseEChart', () => ({
  BaseEChart: ({ option }: { option: { series: { type: string; radius?: string[] }[] } }) =>
    <div data-testid="chart" data-series={option.series[0]?.type} data-radius={option.series[0]?.radius?.join(',')} />,
}));
vi.mock('@/lib/echarts/theme', () => ({ CHART_SERIES: { light: ['#6c47f5'] }, modeFor: () => 'light' }));
vi.mock('@/lib/echarts/useEChartsTheme', () => ({ useEChartsTheme: () => 'billiq-light' }));

vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'owner-1' } }) }));
vi.mock('./api', async (load) => ({
  ...await load<typeof import('./api')>(),
  askAssistant: vi.fn(), confirmAssistChange: vi.fn(), getAssistConfig: vi.fn(), getAssistHistory: vi.fn(),
  downloadAssistResult: vi.fn(), uploadAssistDocument: vi.fn(),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AiAssistPage /></QueryClientProvider>);
}

describe('BillIQ AI Assist chat', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getAssistConfig).mockResolvedValue({
      capabilities: { price: true, sales: false, search: false, parcel: false, voice: false },
      natural_language: false, speech: false,
    });
    vi.mocked(getAssistHistory).mockResolvedValue([]);
  });

  it('requires the review button to approve an exact proposal', async () => {
    const turn = {
      id: 'proposal-1', created_at: '2026-12-31T09:00:00Z', status: 'pending', message: 'Review the proposed change before confirming.',
      review: {
        account: 'Test Cafe', target: 'Coffee', field: 'Selling price', before: 100, after: 120,
        effect: 'Future orders', currency: 'INR', expires_at: '2026-12-31T09:10:00Z',
      },
    } as const;
    vi.mocked(askAssistant).mockResolvedValue(turn);
    vi.mocked(confirmAssistChange).mockResolvedValue({ ...turn, status: 'applied', message: 'Confirmed and saved.' });
    renderPage();
    const input = await screen.findByRole('textbox', { name: 'Ask BillIQ AI Assist' });
    fireEvent.change(input, { target: { value: 'Price Coffee to 120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const approve = await screen.findByRole('button', { name: 'Confirm changes' });
    expect(screen.getByText(/Test Cafe/)).toBeInTheDocument();
    const table = within(screen.getByRole('table'));
    expect(table.getByRole('columnheader', { name: 'Current' })).toBeInTheDocument();
    expect(table.getByRole('cell', { name: /100/ })).toBeInTheDocument();
    expect(table.getByRole('columnheader', { name: 'Proposed' })).toBeInTheDocument();
    expect(table.getByRole('cell', { name: /120/ })).toBeInTheDocument();
    expect(confirmAssistChange).not.toHaveBeenCalled();
    vi.mocked(getAssistHistory).mockResolvedValue([{ ...turn, status: 'applied', message: 'Confirmed and saved.' }]);
    fireEvent.click(approve);
    await waitFor(() => expect(confirmAssistChange).toHaveBeenCalledWith('proposal-1'));
    expect(await screen.findByText('Confirmed and saved.')).toBeInTheDocument();
  });

  it('shows user and assistant messages, timestamps and the new-chat history', async () => {
    const turn: AssistTurn = {
      id: 'turn-1', created_at: '2026-12-31T09:00:00Z', status: 'answered', message: 'Sales summary',
      question: 'What are my sales today?', question_at: '2026-12-31T08:59:00Z', conversation_id: '11111111-1111-4111-8111-111111111111',
    };
    vi.mocked(getAssistHistory).mockResolvedValue([turn]);
    renderPage();

    const log = screen.getByRole('log');
    expect(await within(log).findByText(turn.question!)).toBeInTheDocument();
    expect(within(log).getByRole('article', { name: 'AI reply' })).toHaveTextContent('Sales summary');
    expect(log.querySelector('time[datetime="2026-12-31T08:59:00Z"]')).toBeInTheDocument();
    expect(log.querySelector('time[datetime="2026-12-31T09:00:00Z"]')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(within(log).queryByText('Sales summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Conversation history' }));
    fireEvent.click(screen.getByRole('button', { name: /What are my sales today/ }));
    expect(await within(screen.getByRole('log')).findByText('Sales summary')).toBeInTheDocument();
  });

  it('shows progress for a pending reply and safely renders structured sales and reports', async () => {
    const turn: AssistTurn = {
      id: 'report-1', created_at: '2026-12-31T09:00:00Z', status: 'answered', message: '**Sales summary**\n\n- Recorded sales\n- Cleared orders',
      sales: { from: '2026-12-31', to: '2026-12-31', net_sales: 200, orders: 2, average_order: 100, currency: 'INR', as_of: '2026-12-31T09:00:00Z' },
      table: { headers: ['Category', 'Sales'], rows: [['Coffee', 200]], note: 'Net sales', as_of: '2026-12-31T09:00:00Z',
        chart: { type: 'donut', label: 'Sales by category', points: [{ label: 'Coffee', value: 200 }] } },
    };
    let finishReply: (turn: AssistTurn) => void = () => {};
    vi.mocked(askAssistant).mockImplementation(() => new Promise((resolve) => { finishReply = resolve; }));
    vi.mocked(downloadAssistResult).mockResolvedValue(new Blob(['report']));
    renderPage();

    const input = await screen.findByRole('textbox', { name: 'Ask BillIQ AI Assist' });
    fireEvent.change(input, { target: { value: 'Show a chart of sales' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('BillIQ AI Assist is replying…')).toBeInTheDocument();
    expect(within(screen.getByRole('log')).getByText('Show a chart of sales')).toBeInTheDocument();
    finishReply(turn);

    expect(await screen.findByText('Sales summary')).toBeInTheDocument();
    expect(screen.getByText('Recorded sales').tagName).toBe('LI');
    expect(screen.getByRole('region', { name: 'Sales metrics' })).toHaveTextContent('Average order');
    expect(screen.getByRole('cell', { name: 'Coffee' })).toBeInTheDocument();
    expect(await screen.findByTestId('chart', {}, { timeout: 5000 })).toHaveAttribute('data-radius', '44%,72%');
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    expect(downloadAssistResult).toHaveBeenCalledWith('report-1', 'pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));
    expect(downloadAssistResult).toHaveBeenCalledWith('report-1', 'xlsx');
  });

  it('uses the allowed attachment control and retains the upload preview', async () => {
    vi.mocked(getAssistConfig).mockResolvedValue({
      capabilities: { import_customers: true }, natural_language: false, speech: false,
    });
    vi.mocked(uploadAssistDocument).mockResolvedValue({
      id: 'upload-1', created_at: '2026-12-31T09:00:00Z', status: 'answered',
      message: 'Customer import preview', template_preview: 'customers',
      table: { headers: ['Name'], rows: [['Asha']], note: '1 row', as_of: '2026-12-31T09:00:00Z' },
    });
    const { container } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Attach a document' }));
    const attachmentTypes = within(screen.getByRole('group', { name: 'Attachment types' }));
    expect(attachmentTypes.queryByRole('button', { name: 'Inventory' })).not.toBeInTheDocument();
    fireEvent.click(attachmentTypes.getByRole('button', { name: 'Customers' }));
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(fileInput).toHaveAttribute('accept', '.xlsx,.csv');
    fireEvent.change(fileInput, { target: { files: [new File(['Name\nAsha'], 'customers.csv', { type: 'text/csv' })] } });

    expect(await screen.findByRole('cell', { name: 'Asha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export template' })).toBeInTheDocument();
    expect(await screen.findByText('Customer import preview')).toBeInTheDocument();
  });
});
