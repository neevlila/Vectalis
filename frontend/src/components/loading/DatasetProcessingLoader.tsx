import { OperationStatusIndicator, type OperationLifecycle, type PipelineStage } from './OperationStatusIndicator';

const PROCESSING_STAGES: PipelineStage[] = [
  { id: 'reading_file', label: '1. Reading the uploaded file', minProgress: 10 },
  { id: 'detecting_types', label: '2. Detecting columns & types', minProgress: 28 },
  { id: 'analyzing_rows', label: '3. Analyzing rows', minProgress: 46 },
  { id: 'checking_missing', label: '4. Checking missing values', minProgress: 64 },
  { id: 'profiling_dataset', label: '5. Profiling the dataset', minProgress: 80 },
  { id: 'saving_results', label: '6. Saving processing results', minProgress: 92 },
];

export function DatasetProcessingLoader({
  datasetName,
  status,
  progress,
  stageId,
  stageLabel,
  error,
  onRetry,
}: {
  datasetName?: string;
  status: OperationLifecycle;
  progress?: number | null;
  stageId?: string | null;
  stageLabel?: string | null;
  error?: string | null;
  onRetry?: () => void;
}) {
  return (
    <OperationStatusIndicator
      title={datasetName ? `Processing “${datasetName}”` : 'Processing dataset'}
      subtitle="Validating schema, profiling metrics, and persisting dataset metadata"
      status={status}
      progress={progress}
      currentStageId={stageId}
      currentStageLabel={stageLabel}
      stages={PROCESSING_STAGES}
      error={error}
      onRetry={onRetry}
    />
  );
}
