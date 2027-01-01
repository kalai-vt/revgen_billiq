import { lazy, Suspense, type ReactNode } from 'react';
import { BarChart3, Download, Square, Volume2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, buttonVariants } from '@/components/ui/button';
import { assistMoney, assistReportPrompt, type AssistTurn, type ExportFormat } from './api';
import { assistTextBlocks, assistTextParts } from './formatText';

const AiAssistChart = lazy(() => import('./AiAssistChart').then(({ AiAssistChart }) => ({ default: AiAssistChart })));
const workflowLinks = {
  billing: { path: '/pos', label: 'Open Billing' },
  kitchen: { path: '/restaurant/kitchen', label: 'Open Kitchen' },
  products: { path: '/products', label: 'Open Products' },
  reports: { path: '/dashboard', label: 'Open Overview' },
} as const;

function inlineText(value: string) {
  return assistTextParts(value).map(({ text, bold }, index) =>
    bold ? <strong key={index}>{text}</strong> : text,
  );
}

function FormattedText({ value }: { value: string }) {
  const blocks = assistTextBlocks(value);
  return <div className="space-y-2 wrap-anywhere" dir="auto">
    {blocks.map(({ bullets, lines }, index) => {
      if (bullets) {
        return <ul key={index} className="list-disc space-y-0.5 ps-5">{lines.map((line, row) =>
          <li key={row}>{inlineText(line)}</li>)}</ul>;
      }
      return <p key={index} className="whitespace-pre-line">{inlineText(lines.join('\n'))}</p>;
    })}
  </div>;
}

function SalesCards({ sales }: { sales: NonNullable<AssistTurn['sales']> }) {
  const metrics = [
    { label: 'Net sales', value: assistMoney(sales.net_sales, sales.currency) },
    { label: 'Orders', value: sales.orders.toLocaleString() },
    { label: 'Average order', value: assistMoney(sales.average_order, sales.currency) },
  ];

  return <section className="space-y-2" aria-label="Sales metrics">
    <p className="flex items-center gap-2 text-xs text-muted-foreground"><BarChart3 size={15} aria-hidden="true" />{sales.from} to {sales.to}</p>
    <dl className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
      {metrics.map(({ label, value }) => <div key={label} className="min-w-0 rounded-lg border border-primary/10 bg-primary/5 p-2.5">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 font-semibold tabular-nums wrap-anywhere text-primary">{value}</dd>
      </div>)}
    </dl>
  </section>;
}

function ResultTable({ turn, onExport }: { turn: AssistTurn; onExport: (format: ExportFormat) => void }) {
  const table = turn.table;
  if (!table) return null;

  return <section className="min-w-0 space-y-2.5" aria-label={turn.template_preview ? 'File import preview' : 'Report'}>
    {table.from && <p className="text-xs text-muted-foreground">{table.from} to {table.to}</p>}
    {table.chart && <Suspense fallback={<p role="status" className="text-xs text-muted-foreground">Loading chart…</p>}>
      <AiAssistChart chart={table.chart} />
    </Suspense>}
    {/* Keep horizontally overflowing reports scrollable from the keyboard. */}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
    <div className="max-h-64 overflow-auto rounded-lg border focus-visible:outline-2 focus-visible:outline-ring" role="region" tabIndex={0} aria-label="Table rows">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-muted"><tr>{table.headers.map((header, index) => <th key={index} scope="col" className="px-3 py-2 font-semibold">{header}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, index) => <tr key={index} className="border-t">{row.map((cell, column) =>
          <td key={column} className="px-3 py-2" dir="auto">{typeof cell === 'number' ? cell.toLocaleString() : cell}</td>)}</tr>)}</tbody>
      </table>
      {!table.rows.length && <p className="p-3 text-xs text-muted-foreground">No matching records.</p>}
    </div>
    <p className="text-xs text-muted-foreground">{table.note} · {new Date(table.as_of).toLocaleString()}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => onExport('xlsx')}>
        <Download size={14} aria-hidden="true" />{turn.template_preview ? 'Export template' : 'Export Excel'}
      </Button>
      {!turn.template_preview && <Button type="button" size="sm" variant="outline" onClick={() => onExport('pdf')}>
        <Download size={14} aria-hidden="true" />Export PDF
      </Button>}
    </div>
  </section>;
}

function ChangeReview({ turn, busy, onReview }: { turn: AssistTurn; busy: boolean; onReview: (confirm: boolean) => void }) {
  const { review, setting } = turn;
  const change = review || setting;
  if (!change) return null;
  const before = review ? assistMoney(review.before, review.currency) : setting?.before;
  const after = review ? assistMoney(review.after, review.currency) : setting?.after;

  return <section className="space-y-2 rounded-xl border border-primary/15 bg-primary/5 p-3" aria-label="Change review">
    <p className="font-semibold" dir="auto">{change.target} · {change.field}</p>
    <p className="text-xs text-muted-foreground" dir="auto">{review && <>{review.account} · </>}{change.effect}</p>
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-muted-foreground"><tr><th className="w-1/2 py-1 font-medium" scope="col">Current</th><th className="py-1 font-medium" scope="col">Proposed</th></tr></thead>
      <tbody><tr><td className="pe-2 font-medium wrap-anywhere" dir="auto">{before}</td><td className="font-semibold wrap-anywhere text-primary" dir="auto">{after}</td></tr></tbody>
    </table>
    {turn.status === 'pending' ? <div className="flex flex-wrap gap-2 pt-1">
      <Button type="button" size="sm" disabled={busy} onClick={() => onReview(true)}>Confirm changes</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onReview(false)}>Cancel</Button>
    </div> : <p className="text-xs capitalize text-muted-foreground">{turn.status}</p>}
  </section>;
}

export function AiAssistResponse({ turn, busy, onReview, onSuggestion, onSpeak, playing, onExport, onNavigate, children }: {
  turn: AssistTurn;
  busy: boolean;
  onReview: (confirm: boolean) => void;
  onSuggestion: (text: string) => void;
  onSpeak?: () => void;
  playing: boolean;
  onExport: (format: ExportFormat) => void;
  onNavigate?: () => void;
  children?: ReactNode;
}) {
  const workflow = turn.workflow ? workflowLinks[turn.workflow] : undefined;
  return <>
    <FormattedText value={turn.message} />
    {turn.sales && <SalesCards sales={turn.sales} />}
    {turn.table && <ResultTable turn={turn} onExport={onExport} />}
    {turn.report_options && <Button type="button" size="sm" variant="outline" onClick={() => {
      if (turn.report_options) onSuggestion(assistReportPrompt(turn.report_options));
    }}>Edit report request</Button>}
    {!!turn.items?.length && <ul className="divide-y rounded-lg border px-3">{turn.items.map((item) =>
      <li key={item.code} className="flex justify-between gap-3 py-2">
        <span className="wrap-anywhere" dir="auto">{item.name} <span className="text-xs text-muted-foreground">{item.code}</span></span>
        <span className="shrink-0 font-medium tabular-nums">{assistMoney(item.price, turn.currency ?? 'INR')}</span>
      </li>)}</ul>}
    {!!turn.steps?.length && <ol className="list-decimal space-y-1 ps-5" dir="auto">{turn.steps.map((step, index) =>
      <li key={index}>{inlineText(step)}</li>)}</ol>}
    {workflow && <Link className={buttonVariants({ size: 'sm', variant: 'outline' })}
      to={workflow.path} onClick={onNavigate}>{workflow.label}</Link>}
    {turn.draft && <blockquote className="rounded-lg bg-muted p-3"><FormattedText value={turn.draft} /></blockquote>}
    <ChangeReview turn={turn} busy={busy} onReview={onReview} />
    {children}
    {!!turn.suggestions?.length && <div className="flex flex-wrap gap-2" aria-label="Suggested next actions">{turn.suggestions.map((text) =>
      <Button key={text} type="button" variant="outline" size="sm" onClick={() => onSuggestion(text)}>{text}</Button>)}</div>}
    {onSpeak && <Button type="button" size="sm" variant="outline" onClick={onSpeak}>
      {playing ? <Square size={15} /> : <Volume2 size={16} />}{playing ? 'Stop AI voice' : 'Play AI voice'}
    </Button>}
  </>;
}
