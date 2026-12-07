import { AlertCircle, CheckCircle2, FileSpreadsheet, RotateCcw, UploadCloud } from 'lucide-react';
import { Button, cn } from '@/components/ui/Primitives';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DatasetUploadLoader({
  fileName,
  fileSizeBytes,
  progress,
  status,
  stageLabel,
  error,
  onRetry,
}: {
  fileName: string;
  fileSizeBytes: number;
  progress: number | null;
  status: 'idle' | 'uploading' | 'completed' | 'failed';
  stageLabel?: string | null;
  error?: string | null;
  onRetry?: () => void;
}) {
  if (status === 'idle') return null;
  const pct = typeof progress === 'number' ? Math.max(0, Math.min(100, Math.round(progress))) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'liquid-glass mx-auto mt-4 max-w-lg rounded-xl p-4 text-left',
        status === 'failed' && 'border-rose-500/40',
        status === 'completed' && 'border-emerald-500/35'
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--accent-primary)]">
            {status === 'failed' ? (
              <AlertCircle className="h-4 w-4 text-[var(--status-negative)]" aria-hidden="true" />
            ) : status === 'completed' ? (
              <CheckCircle2 className="h-4 w-4 text-[var(--status-positive)]" aria-hidden="true" />
            ) : (
              <UploadCloud className="h-4 w-4 motion-safe:animate-pulse" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="truncate text-sm font-medium text-[var(--text-primary)]">{fileName}</p>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {formatBytes(fileSizeBytes)} •{' '}
              {status === 'failed'
                ? error || 'Upload failed'
                : status === 'completed'
                  ? 'Upload complete'
                  : stageLabel
                    ? `${stageLabel}${pct !== null ? ` (${pct}%)` : ''}`
                    : pct !== null
                      ? `Uploading file... ${pct}%`
                      : 'Uploading file...'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {pct !== null && status === 'uploading' && (
            <span className="tabular-nums text-xs font-semibold text-[var(--accent-cyan)]">{pct}%</span>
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
              'h-full rounded-full transition-[width] duration-200',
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
    </div>
  );
}
