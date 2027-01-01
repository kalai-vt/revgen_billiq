import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@shared/components/ui/badge';
import { Button } from '@shared/components/ui/button';
import { Card } from '@shared/components/ui/card';
import { getAiAssistUsage } from '@/services/featuresApi';

export function AiAssistUsageCard({ tenantId }: { tenantId: string }) {
  const [show, setShow] = useState(false);
  const usage = useQuery({ queryKey: ['admin-ai-usage', tenantId], queryFn: () => getAiAssistUsage(tenantId), enabled: show, retry: false });
  const providerUsage = usage.data?.provider_usage;
  const providerModels = Object.entries(providerUsage?.models ?? {});
  return <Card className="space-y-2 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">AI Assist usage</h3>
      <Button size="sm" variant="outline" onClick={() => setShow(!show)}>{show ? 'Hide usage' : 'View usage'}</Button>
    </div>
    {show && <>
      {usage.isFetching && <p className="text-sm text-muted-foreground">Loading usage…</p>}
      {usage.isError && <p role="alert" className="text-sm text-destructive">Usage is unavailable.</p>}
      {usage.data && <>
        <p className="text-sm">{usage.data.used} of {usage.data.limit} requests · {usage.data.month.slice(0, 7)} UTC</p>
        <ul className="flex flex-wrap gap-2 text-sm">{Object.entries(usage.data.capabilities).map(([key, count]) =>
          <li key={key}><Badge variant="outline">{key.replace(/_/g, ' ')} · {count}</Badge></li>)}</ul>
        {!!providerModels.length && <div className="space-y-2 text-sm">
          <h4 className="font-medium">Measured provider usage</h4>
          <dl className="divide-y">{providerModels.map(([model, metrics]) =>
            <div key={model} className="flex flex-wrap items-center justify-between gap-2 py-1">
              <dt className="break-all">{model}</dt>
              <dd>{metrics.input_tokens.toLocaleString()} input · {metrics.output_tokens.toLocaleString()} output tokens</dd>
            </div>)}</dl>
          {providerUsage?.estimated_cost_usd != null && <p>
            Estimated cost for {providerUsage.priced_calls.toLocaleString()} priced calls ·{' '}
            {providerUsage.estimated_cost_usd.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })}
          </p>}
        </div>}
        {!!usage.data.review_activity.length && <ul className="divide-y text-sm">
          {usage.data.review_activity.map((record) => <li key={record.id} className="flex flex-wrap justify-between gap-2 py-1">
            <span className="capitalize">{record.capability.replace(/_/g, ' ')} · {record.status}</span><span>{new Date(record.requested_at).toLocaleString()}</span>
          </li>)}
        </ul>}
      </>}
    </>}
  </Card>;
}
