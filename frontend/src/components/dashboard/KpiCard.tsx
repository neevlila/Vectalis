import React from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { Card } from '@/components/ui/Primitives';
import type { ComputedKpi } from '@/types/api';

export const KpiCard = React.memo(function KpiCard({ kpi }: { kpi: ComputedKpi }) {
  const hasDelta = kpi.delta_pct !== null && kpi.delta_pct !== undefined;
  const isPositive = (kpi.delta_pct ?? 0) >= 0;

  return (
    <Card className="min-w-0 p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 break-words text-sm font-medium leading-snug text-[var(--text-secondary)]">
          {kpi.title}
        </p>
        <span className="shrink-0 rounded bg-[var(--bg-surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
          {kpi.aggregation}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="min-w-0 break-words tabular-nums text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          {kpi.formatted_value}
        </p>
        {hasDelta && (
          <div
            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium tabular-nums ${
              isPositive
                ? 'bg-emerald-500/10 text-[var(--status-positive)]'
                : 'bg-rose-500/10 text-[var(--status-negative)]'
            }`}
          >
            {isPositive ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
            {isPositive ? '+' : ''}
            {kpi.delta_pct?.toFixed(1)}%
          </div>
        )}
      </div>
      <p className="mt-1.5 break-words text-xs text-[var(--text-muted)]">
        Source: {kpi.column}
        {kpi.delta_label ? ` • ${kpi.delta_label}` : ''}
      </p>
    </Card>
  );
});
