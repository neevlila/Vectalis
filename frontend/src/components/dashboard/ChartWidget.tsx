import React from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Columns2, Maximize2, Trash2 } from 'lucide-react';
import { EChartCanvas } from '@/components/charts/EChartCanvas';
import { Card } from '@/components/ui/Primitives';
import { Select } from '@/components/ui/Select';
import type { ChartType, ColumnProfile, ComputedChart } from '@/types/api';

const CHART_TYPES: { value: ChartType; label: string }[] = [
  { value: 'bar', label: 'Bar' },
  { value: 'line', label: 'Line' },
  { value: 'area', label: 'Area' },
  { value: 'donut', label: 'Donut' },
  { value: 'pie', label: 'Pie' },
  { value: 'scatter', label: 'Scatter' },
  { value: 'histogram', label: 'Histogram' },
  { value: 'table', label: 'Table' },
];

const BIN_OPTIONS = [
  { value: '6', label: '6 bins' },
  { value: '10', label: '10 bins' },
  { value: '15', label: '15 bins' },
  { value: '20', label: '20 bins' },
];

export const ChartWidget = React.memo(function ChartWidget({
  chart,
  theme,
  index,
  total,
  columns = [],
  onChangeType,
  onUpdateChartConfig,
  onToggleWidth,
  onMove,
  onRemove,
}: {
  chart: ComputedChart;
  theme: 'dark' | 'light';
  index: number;
  total: number;
  columns?: ColumnProfile[];
  onChangeType: (chartId: string, nextType: ChartType) => void;
  onUpdateChartConfig?: (
    chartId: string,
    patch: { x_column?: string; y_column?: string | null; bins?: number }
  ) => void;
  onToggleWidth: (chartId: string) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (chartId: string) => void;
}) {
  const [tablePage, setTablePage] = React.useState(1);
  const TABLE_PAGE_SIZE = 10;

  React.useEffect(() => {
    setTablePage(1);
  }, [chart.id, chart.rows.length]);

  const totalTablePages = Math.max(1, Math.ceil(chart.rows.length / TABLE_PAGE_SIZE));
  const safeTablePage = Math.min(tablePage, totalTablePages);
  const visibleRows = chart.rows.slice(
    (safeTablePage - 1) * TABLE_PAGE_SIZE,
    safeTablePage * TABLE_PAGE_SIZE
  );

  const hasData =
    chart.chart_type === 'table'
      ? chart.rows.length > 0
      : chart.series.some((s) => Array.isArray(s.data) && s.data.length > 0);

  const numericCols = columns.filter((c) => c.semantic_type === 'numeric');

  return (
    <Card className={`flex min-w-0 flex-col overflow-hidden p-4 sm:p-5 ${chart.width === 2 ? 'lg:col-span-2' : ''}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
        <div className="min-w-[min(100%,240px)] flex-1">
          <h3
            title={chart.title}
            className="break-words text-base font-semibold leading-snug text-[var(--text-primary)]"
          >
            {chart.title}
          </h3>
          <p className="mt-0.5 break-words text-xs leading-snug text-[var(--text-muted)]">
            {chart.chart_type === 'scatter'
              ? `${chart.x_column} vs ${chart.y_column || '—'}`
              : chart.chart_type === 'histogram'
                ? `Distribution of ${chart.x_column} (${chart.bins || 10} bins)`
                : `${chart.aggregation}(${chart.y_column || chart.x_column}) by ${chart.x_column}`}
          </p>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          <label htmlFor={`chart-type-${chart.id}`} className="sr-only">
            Chart type for {chart.title}
          </label>
          <Select
            id={`chart-type-${chart.id}`}
            size="sm"
            aria-label={`Chart type for ${chart.title}`}
            value={chart.chart_type}
            onChange={(val) => onChangeType(chart.id, val as ChartType)}
            options={CHART_TYPES}
            className="min-w-[104px] flex-1 bg-[var(--bg-canvas)] sm:flex-initial"
          />

          <button
            type="button"
            onClick={() => onToggleWidth(chart.id)}
            title={chart.width === 2 ? 'Half width' : 'Full width'}
            aria-label={chart.width === 2 ? `Set ${chart.title} to half width` : `Set ${chart.title} to full width`}
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
          >
            {chart.width === 2 ? <Columns2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(index, -1)}
            aria-label={`Move ${chart.title} earlier`}
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-35"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove(index, 1)}
            aria-label={`Move ${chart.title} later`}
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-35"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onRemove(chart.id)}
            aria-label={`Remove ${chart.title}`}
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--text-muted)] hover:border-rose-500/40 hover:text-[var(--status-negative)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline axis & bin controls for Scatter Plot and Histogram */}
      {onUpdateChartConfig && numericCols.length > 0 && (chart.chart_type === 'scatter' || chart.chart_type === 'histogram') && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-2.5 py-2 text-xs">
          {chart.chart_type === 'scatter' && (
            <>
              <span className="font-medium text-[var(--text-muted)]">X:</span>
              <Select
                size="sm"
                aria-label={`X axis for ${chart.title}`}
                value={chart.x_column}
                onChange={(val) => onUpdateChartConfig(chart.id, { x_column: val })}
                options={numericCols.map((c) => ({ value: c.name, label: c.name }))}
                className="min-w-[110px]"
              />
              <span className="font-medium text-[var(--text-muted)]">Y:</span>
              <Select
                size="sm"
                aria-label={`Y axis for ${chart.title}`}
                value={chart.y_column || ''}
                onChange={(val) => onUpdateChartConfig(chart.id, { y_column: val })}
                options={numericCols.map((c) => ({ value: c.name, label: c.name }))}
                className="min-w-[110px]"
              />
            </>
          )}

          {chart.chart_type === 'histogram' && (
            <>
              <span className="font-medium text-[var(--text-muted)]">Column:</span>
              <Select
                size="sm"
                aria-label={`Column for ${chart.title}`}
                value={chart.x_column}
                onChange={(val) => onUpdateChartConfig(chart.id, { x_column: val })}
                options={numericCols.map((c) => ({ value: c.name, label: c.name }))}
                className="min-w-[120px]"
              />
              <span className="font-medium text-[var(--text-muted)]">Bins:</span>
              <Select
                size="sm"
                aria-label={`Bins for ${chart.title}`}
                value={String(chart.bins || 10)}
                onChange={(val) => onUpdateChartConfig(chart.id, { bins: Number(val) })}
                options={BIN_OPTIONS}
                className="min-w-[92px]"
              />
            </>
          )}
        </div>
      )}

      {chart.validation_error ? (
        <div
          role="alert"
          className="flex h-[260px] flex-col items-center justify-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/8 px-4 text-center"
        >
          <AlertCircle className="h-5 w-5 text-[var(--status-warning)]" />
          <p className="max-w-sm text-sm font-medium text-[var(--text-primary)]">
            {chart.validation_error}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Choose a compatible chart type or select valid numerical columns above.
          </p>
        </div>
      ) : !hasData ? (
        <div className="flex h-[280px] items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          No matching records for the active filters.
        </div>
      ) : chart.chart_type === 'table' ? (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]">
                <tr>
                  {chart.columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-3 py-2.5 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {visibleRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[var(--bg-surface-elevated)]/50">
                    {chart.columns.map((col) => (
                      <td key={col} className="whitespace-nowrap px-3 py-2 tabular-nums text-[var(--text-primary)]">
                        {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalTablePages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span className="tabular-nums">
                Page {safeTablePage} of {totalTablePages} ({chart.rows.length} rows)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeTablePage <= 1}
                  onClick={() => setTablePage((p) => Math.max(1, p - 1))}
                  className="min-h-[32px] rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safeTablePage >= totalTablePages}
                  onClick={() => setTablePage((p) => Math.min(totalTablePages, p + 1))}
                  className="min-h-[32px] rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <EChartCanvas chart={chart} theme={theme} />
      )}
    </Card>
  );
});
