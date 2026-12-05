import { Download } from 'lucide-react';
import { Button } from '@/components/ui/Primitives';
import { OperationStatusIndicator, type OperationLifecycle, type PipelineStage } from './OperationStatusIndicator';

const REPORT_STAGES: PipelineStage[] = [
  { id: 'preparing_report', label: '1. Preparing report', minProgress: 12 },
  { id: 'collecting_data', label: '2. Collecting dashboard data', minProgress: 32 },
  { id: 'generating_export', label: '3. Generating the export', minProgress: 60 },
  { id: 'saving_file', label: '4. Saving the file', minProgress: 84 },
  { id: 'ready_download', label: '5. Ready for download', minProgress: 100 },
];

export function ReportGenerationLoader({
  status,
  progress,
  stageId,
  stageLabel,
  error,
  onRetry,
  onDownload,
}: {
  status: OperationLifecycle;
  progress?: number | null;
  stageId?: string | null;
  stageLabel?: string | null;
  error?: string | null;
  onRetry?: () => void;
  onDownload?: () => void;
}) {
  return (
    <OperationStatusIndicator
      title="Report Export Pipeline"
      subtitle="Compiling KPIs, visual summaries, and analytical insights"
      status={status}
      progress={progress}
      currentStageId={stageId}
      currentStageLabel={stageLabel}
      stages={REPORT_STAGES}
      error={error}
      onRetry={onRetry}
    >
      {status === 'completed' && onDownload && (
        <Button size="sm" onClick={onDownload}>
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download Exported Report
        </Button>
      )}
    </OperationStatusIndicator>
  );
}
