import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Loader2, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useJobPolling } from '@/hooks/useJobPolling';
import { api } from '@/services/apiClient';
import { ReportGenerationLoader } from '@/components/loading';
import { Badge, Button, Card, EmptyState } from '@/components/ui/Primitives';
import { Select } from '@/components/ui/Select';

export function ReportsPage() {
  const { capabilities } = useAuth();
  const queryClient = useQueryClient();
  const [selectedDash, setSelectedDash] = useState('');
  const [format, setFormat] = useState<'pdf' | 'xlsx' | 'csv'>('pdf');
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [readyReport, setReadyReport] = useState<{ id: string; filename: string } | null>(null);
  const reportJob = useJobPolling();

  const reportsQ = useQuery({ queryKey: ['reports'], queryFn: ({ signal }) => api.listReports(signal) });
  const dashboardsQ = useQuery({
    queryKey: ['dashboards', ''],
    queryFn: ({ signal }) => api.listDashboards('', signal),
  });

  const dashboards = dashboardsQ.data || [];
  const reports = reportsQ.data || [];
  const activeDash = selectedDash || dashboards[0]?.id || '';

  const handleGenerate = async () => {
    if (!activeDash) return;
    setGenerating(true);
    setErrorMsg(null);
    setReadyReport(null);
    reportJob.reset();
    try {
      if (capabilities?.worker_enabled) {
        const queued = await api.startExportReportJob(activeDash, format);
        const done = await reportJob.pollUntilDone(queued);
        await queryClient.invalidateQueries({ queryKey: ['reports'] });
        if (done.related_report_id) {
          const title = String(done.result_metadata?.title || 'VECTALIS Report');
          setReadyReport({ id: done.related_report_id, filename: `${title}.${format}` });
        }
        return;
      }
      const created = await api.exportReport(activeDash, format);
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      setReadyReport({ id: created.id, filename: `${created.title}.${created.export_format}` });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate report');
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    await api.deleteReport(id);
    await queryClient.invalidateQueries({ queryKey: ['reports'] });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Reports & Exports</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Generate PDF executive summaries, multi-sheet Excel workbooks, and CSV summaries.
        </p>
      </div>

      <Card className="p-5">
        <h2 className="text-base font-semibold">Generate New Report</h2>
        {dashboards.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Create or save a dashboard first before exporting a report.
          </p>
        ) : (
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Select
              aria-label="Select dashboard to export"
              value={activeDash}
              onChange={setSelectedDash}
              options={dashboards.map((d) => ({
                value: d.id,
                label: d.title,
                description: `v${d.current_version} • ${d.spec.charts.length} charts`,
              }))}
              className="w-full bg-[var(--bg-canvas)] sm:min-w-[220px] sm:flex-1"
            />
            <Select
              aria-label="Export format"
              value={format}
              onChange={(val) => setFormat(val as 'pdf' | 'xlsx' | 'csv')}
              options={[
                { value: 'pdf', label: 'PDF Report' },
                { value: 'xlsx', label: 'Excel (.xlsx)' },
                { value: 'csv', label: 'CSV Summary' },
              ]}
              className="w-full bg-[var(--bg-canvas)] sm:w-auto sm:min-w-[160px]"
            />
            <Button onClick={() => void handleGenerate()} disabled={generating} className="w-full sm:w-auto">
              {generating && <Loader2 className="h-4 w-4 animate-spin" />}
              Generate Report
            </Button>
          </div>
        )}
        {(generating || errorMsg || reportJob.job || readyReport) && (
          <div className="mt-4">
            <ReportGenerationLoader
              status={
                errorMsg
                  ? 'failed'
                  : readyReport
                    ? 'completed'
                    : reportJob.job
                      ? (reportJob.job.status as 'queued' | 'processing' | 'completed' | 'failed')
                      : generating
                        ? 'processing'
                        : 'idle'
              }
              progress={reportJob.job?.progress ?? (readyReport ? 100 : null)}
              stageId={reportJob.job?.stage_id ?? (readyReport ? 'ready_download' : null)}
              stageLabel={reportJob.job?.stage_label ?? (readyReport ? 'Report ready for download' : null)}
              error={errorMsg}
              onRetry={() => void handleGenerate()}
              onDownload={
                readyReport
                  ? () => void api.downloadReportBlob(readyReport.id, readyReport.filename)
                  : undefined
              }
            />
          </div>
        )}
      </Card>

      {reports.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="No exported reports yet"
          description="Select a dashboard above and export a PDF, Excel, or CSV report to view your download history here."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
            <h2 className="text-base font-semibold">Download History</h2>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {reports.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:gap-4 sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-semibold">{r.title}</h3>
                    <Badge tone="primary">{r.export_format.toUpperCase()}</Badge>
                    <Badge tone="positive">{r.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    {(r.file_size_bytes / 1024).toFixed(1)} KB • {new Date(r.created_at).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void api.downloadReportBlob(r.id, `${r.title}.${r.export_format}`)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${r.title}`}
                    onClick={() => void handleDelete(r.id)}
                  >
                    <Trash2 className="h-4 w-4 text-[var(--status-negative)]" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
