import { BaseEChart } from '@/lib/echarts/BaseEChart';
import type { EChartsOption } from '@/lib/echarts/echarts-core';
import { CHART_SERIES, modeFor } from '@/lib/echarts/theme';
import { useEChartsTheme } from '@/lib/echarts/useEChartsTheme';
import type { AssistChart } from './api';

function chartOptions({ type = 'bar', points }: AssistChart): EChartsOption {
  const circular = type === 'pie' || type === 'donut';
  return {
    animation: false,
    tooltip: { trigger: circular ? 'item' : 'axis', renderMode: 'richText', confine: true },
    ...(circular ? {
      series: [{
        type: 'pie',
        radius: type === 'donut' ? ['44%', '72%'] : '70%',
        label: { show: false },
        data: points.map(({ label, value }) => ({ name: label, value })),
      }],
    } : {
      grid: { top: 12, right: 12, bottom: 14, left: 12, containLabel: true },
      xAxis: {
        type: 'category',
        data: points.map(({ label }) => label),
        axisLabel: { width: 72, overflow: 'truncate', hideOverlap: true },
      },
      yAxis: { type: 'value' },
      series: [{
        type: type === 'line' ? 'line' : 'bar',
        data: points.map(({ value }) => value),
      }],
    }),
  };
}

export function AiAssistChart({ chart }: { chart: AssistChart }) {
  const colors = CHART_SERIES[modeFor(useEChartsTheme())];
  if (!chart.points.length || chart.points.length > 62 ||
    chart.points.some(({ label, value }) => typeof label !== 'string' || !Number.isFinite(value))) return null;
  const circular = chart.type === 'pie' || chart.type === 'donut';
  if (circular && (chart.points.some(({ value }) => value < 0) || chart.points.every(({ value }) => value === 0))) return null;

  return <figure className="min-w-0 space-y-2 rounded-xl border bg-background/60 p-3">
    <figcaption className="text-sm font-semibold" dir="auto">{chart.label}</figcaption>
    <div className="h-[180px]" aria-hidden="true">
      <BaseEChart option={chartOptions(chart)} />
    </div>
    {circular && <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {chart.points.map(({ label, value }, index) => <li key={index} className="flex max-w-full items-center gap-1.5">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
        <span className="wrap-anywhere" dir="auto">{label} · {value.toLocaleString()}</span>
      </li>)}
    </ul>}
    {!circular && <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">Chart values</summary>
      <dl className="mt-1 space-y-1">
        {chart.points.map(({ label, value }, index) => <div key={index} className="flex justify-between gap-2">
          <dt dir="auto">{label}</dt><dd>{value.toLocaleString()}</dd>
        </div>)}
      </dl>
    </details>}
  </figure>;
}
