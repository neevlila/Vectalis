import { AlertCircle, CheckCircle2, Loader2, RotateCcw } from 'lucide-react';
import { Button, cn } from '@/components/ui/Primitives';

export interface PipelineStage {
  id: string;
  label: string;
  minProgress?: number;
}

export type OperationLifecycle = 'idle' | 'queued' | 'processing' | 'completed' | 'failed';

export function OperationStatusIndicator({
  title,
  subtitle,
  status,
  progress,
  currentStageId,
  currentStageLabel,
  stages,
  error,
  onRetry,
  className,
  children,
}: {
  title: string;
  subtitle?: string;
  status: OperationLifecycle;
  progress?: number | null;
  currentStageId?: string | null;
  currentStageLabel?: string | null;
  stages: PipelineStage[];
  error?: string | null;
  onRetry?: () => void;
  className?: string;
  children?: React.ReactNode;
}) {
  if (status === 'idle') return null;

  const pct = typeof progress === 'number' ? Math.max(0, Math.min(100, Math.round(progress))) : null;
  const activeIdxById = currentStageId ? stages.findIndex((s) => s.id === currentStageId) : -1;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'liquid-glass rounded-xl p-4 sm:p-5 transition-colors',
        status === 'failed' && 'border-rose-500/40',
        status === 'completed' && 'border-emerald-500/35',
        className
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
              status === 'failed'
                ? 'border-rose-500/30 bg-rose-500/12 text-[var(--status-negative)]'
                : status === 'completed'
                  ? 'border-emerald-500/30 bg-emerald-500/12 text-[var(--status-positive)]'
                  : 'border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/12 text-[var(--accent-cyan)]'
            )}
          >
            {status === 'failed' ? (
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
            ) : status === 'completed' ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {status === 'failed'
                ? error || 'The operation encountered an error.'
                : currentStageLabel || subtitle || (status === 'queued' ? 'Queued for background worker...' : 'Processing...')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {pct !== null && status !== 'failed' && (
            <span className="tabular-nums rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)]">
              {pct}%
            </span>
          )}
          {status === 'failed' && onRetry && (
            <Button size="sm" variant="secondary" onClick={onRetry}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      </div>

      {pct !== null && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-elevated)]">
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-300',
              status === 'failed'
                ? 'bg-[var(--status-negative)]'
                : status === 'completed'
                  ? 'bg-[var(--status-positive)]'
                  : 'bg-[var(--accent-primary)]'
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {stages.length > 0 && (
        <ol className="mt-3.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {stages.map((stage, idx) => {
            let state: 'done' | 'active' | 'pending' | 'failed' = 'pending';
            if (status === 'completed') {
              state = 'done';
            } else if (activeIdxById >= 0) {
              if (idx < activeIdxById) state = 'done';
              else if (idx === activeIdxById) state = status === 'failed' ? 'failed' : 'active';
            } else if (pct !== null && typeof stage.minProgress === 'number') {
              const nextThreshold = stages[idx + 1]?.minProgress ?? 100;
              if (pct >= nextThreshold) state = 'done';
              else if (pct >= stage.minProgress) state = status === 'failed' ? 'failed' : 'active';
            } else if (idx === 0 && (status === 'processing' || status === 'queued')) {
              state = 'active';
            }

            return (
              <li
                key={stage.id}
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                  state === 'done'
                    ? 'border-emerald-500/25 bg-emerald-500/8 text-[var(--status-positive)]'
                    : state === 'active'
                      ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--text-primary)] font-medium'
                      : state === 'failed'
                        ? 'border-rose-500/35 bg-rose-500/10 text-[var(--status-negative)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 text-[var(--text-muted)]'
                )}
              >
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    state === 'done'
                      ? 'bg-[var(--status-positive)]'
                      : state === 'active'
                        ? 'bg-[var(--accent-cyan)] motion-safe:animate-pulse'
                        : state === 'failed'
                          ? 'bg-[var(--status-negative)]'
                          : 'bg-[var(--border-strong)]'
                  )}
                  aria-hidden="true"
                />
                <span className="truncate">{stage.label}</span>
              </li>
            );
          })}
        </ol>
      )}

      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}
