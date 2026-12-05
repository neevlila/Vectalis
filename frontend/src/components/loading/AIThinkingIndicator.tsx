import { AlertCircle, RotateCcw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Primitives';

export function AIThinkingIndicator({
  loading,
  stageText = 'Analyzing metrics and schema...',
  error,
  onRetry,
}: {
  loading: boolean;
  stageText?: string;
  error?: string | null;
  onRetry?: () => void;
}) {
  if (!loading && !error) return null;

  if (error) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-[var(--status-negative)]"
      >
        <div className="flex items-center gap-2">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
        {onRetry && (
          <Button size="sm" variant="secondary" onClick={onRetry}>
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Retry
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-2 rounded-xl border border-[var(--accent-ai)]/30 bg-[var(--accent-ai)]/10 px-3 py-2 text-xs text-[var(--text-secondary)]"
    >
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ai)] motion-safe:animate-pulse" aria-hidden="true" />
      <span>{stageText}</span>
    </div>
  );
}
