import { Card } from '@/components/ui/Primitives';

export function DashboardSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading dashboard visualizations">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <Card key={idx} className="p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="h-3.5 w-24 rounded bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
              <div className="h-4 w-10 rounded bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
            </div>
            <div className="mt-4 h-7 w-28 rounded bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
            <div className="mt-3 h-3 w-36 rounded bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
          </Card>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {[0, 1].map((idx) => (
          <Card key={idx} className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <div className="space-y-2">
                <div className="h-4 w-40 rounded bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
                <div className="h-3 w-28 rounded bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
              </div>
              <div className="h-8 w-24 rounded-lg bg-[var(--bg-surface-elevated)] motion-safe:animate-pulse" />
            </div>
            <div className="h-[290px] w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 motion-safe:animate-pulse" />
          </Card>
        ))}
      </div>
    </div>
  );
}
