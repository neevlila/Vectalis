import { OperationStatusIndicator, type OperationLifecycle, type PipelineStage } from './OperationStatusIndicator';

const AI_DASHBOARD_STAGES: PipelineStage[] = [
  { id: 'understanding_request', label: '1. Understanding your request', minProgress: 10 },
  { id: 'inspecting_columns', label: '2. Inspecting dataset columns', minProgress: 25 },
  { id: 'identifying_metrics', label: '3. Identifying relevant metrics', minProgress: 45 },
  { id: 'planning_visuals', label: '4. Planning KPIs & charts', minProgress: 65 },
  { id: 'generating_config', label: '5. Generating configuration', minProgress: 82 },
  { id: 'rendering_dashboard', label: '6. Rendering dashboard', minProgress: 94 },
];

export function AIDashboardLoader({
  status,
  progress,
  stageId,
  stageLabel,
  error,
  onRetry,
}: {
  status: OperationLifecycle;
  progress?: number | null;
  stageId?: string | null;
  stageLabel?: string | null;
  error?: string | null;
  onRetry?: () => void;
}) {
  return (
    <OperationStatusIndicator
      title="VECTALIS Dashboard Intelligence"
      subtitle="Designing KPI cards, visualizations, and initial DuckDB queries"
      status={status}
      progress={progress}
      currentStageId={stageId}
      currentStageLabel={stageLabel}
      stages={AI_DASHBOARD_STAGES}
      error={error}
      onRetry={onRetry}
    />
  );
}
