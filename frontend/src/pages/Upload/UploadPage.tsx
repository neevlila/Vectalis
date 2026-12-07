import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useJobPolling } from '@/hooks/useJobPolling';
import { api } from '@/services/apiClient';
import type { DatasetInsightsResponse, DatasetMetadata } from '@/types/api';
import {
  AIDashboardLoader,
  DatasetProcessingLoader,
  DatasetUploadLoader,
} from '@/components/loading';
import { Badge, Button, Card } from '@/components/ui/Primitives';
import { Select } from '@/components/ui/Select';

export function UploadPage() {
  const { capabilities } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<string>(searchParams.get('datasetId') || '');
  const [dragActive, setDragActive] = useState(false);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'completed' | 'failed'>('idle');
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [nlPrompt, setNlPrompt] = useState(
    'Create a professional dashboard showing key KPIs, trends over time, and top categories'
  );
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [cleaningBusy, setCleaningBusy] = useState(false);

  const uploadJob = useJobPolling();
  const genJob = useJobPolling();

  const datasetsQ = useQuery({
    queryKey: ['datasets', '', 'newest'],
    queryFn: ({ signal }) => api.listDatasets('', 'newest', signal),
  });

  const activeId = selectedId || datasetsQ.data?.[0]?.id || '';

  useEffect(() => {
    const paramId = searchParams.get('datasetId');
    if (paramId) setSelectedId(paramId);
  }, [searchParams]);

  const datasetQ = useQuery({
    queryKey: ['dataset', activeId],
    queryFn: ({ signal }) => api.getDataset(activeId, signal),
    enabled: Boolean(activeId),
  });

  const previewQ = useQuery({
    queryKey: ['dataset-preview', activeId, page],
    queryFn: ({ signal }) => api.previewDataset(activeId, page, 15, signal),
    enabled: Boolean(activeId),
  });

  const insightsQ = useQuery<DatasetInsightsResponse>({
    queryKey: ['dataset-insights', activeId],
    queryFn: () => api.getDatasetInsights(activeId),
    enabled: Boolean(activeId),
  });

  const handleFile = async (file: File) => {
    setLastFile(file);
    setUploadError(null);
    uploadJob.reset();
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (!ext || !['csv', 'xlsx', 'json'].includes(ext)) {
      setUploadStatus('failed');
      setProgress(null);
      setUploadError('Unsupported file format. Please upload a .csv, .xlsx, or .json file.');
      return;
    }
    setUploadStatus('uploading');
    setProgress(0);
    setUploadStage('Reading uploaded file into browser worker');
    try {
      let createdId: string | null = null;
      if (capabilities?.worker_enabled) {
        const queued = await api.startUploadJob(file, undefined, setProgress);
        setUploadStatus('completed');
        setProgress(100);
        const doneJob = await uploadJob.pollUntilDone(queued);
        createdId = doneJob.related_dataset_id || null;
      } else {
        const created: DatasetMetadata = await api.uploadDataset(file, undefined, setProgress, setUploadStage);
        setUploadStatus('completed');
        setProgress(100);
        setUploadStage('Dataset ready');
        createdId = created.id;
      }
      await queryClient.invalidateQueries({ queryKey: ['datasets'] });
      if (createdId) {
        setSelectedId(createdId);
        setSearchParams({ datasetId: createdId });
        setPage(1);
      }
    } catch (err) {
      setUploadStatus('failed');
      setUploadError(err instanceof Error ? err.message : 'Failed to upload dataset');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const handleClean = async (action: string, column?: string | null) => {
    if (!activeId) return;
    setCleaningBusy(true);
    try {
      await api.cleanDataset(activeId, action, column);
      await queryClient.invalidateQueries({ queryKey: ['dataset', activeId] });
      await queryClient.invalidateQueries({ queryKey: ['dataset-preview', activeId] });
      await queryClient.invalidateQueries({ queryKey: ['dataset-insights', activeId] });
    } finally {
      setCleaningBusy(false);
    }
  };

  const handleGenerateDashboard = async () => {
    if (!activeId || !nlPrompt.trim()) return;
    setGenerating(true);
    setGenError(null);
    genJob.reset();
    try {
      if (capabilities?.worker_enabled) {
        const queued = await api.startGenerateDashboardJob(activeId, nlPrompt.trim());
        const finished = await genJob.pollUntilDone(queued);
        if (!finished.related_dashboard_id) {
          throw new Error('Dashboard generation finished without a dashboard ID');
        }
        navigate(`/studio/${finished.related_dashboard_id}`);
        return;
      }
      const res = await api.generateDashboard(activeId, nlPrompt.trim());
      navigate(`/studio/${res.dashboard.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Dashboard generation failed';
      setGenError(msg);
      setUploadError(msg);
    } finally {
      setGenerating(false);
    }
  };

  const ds = datasetQ.data;
  const preview = previewQ.data;
  const insights = insightsQ.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Data Hub & Quality Inspector</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Upload CSV, Excel (.xlsx), or JSON files. Inspect data quality and launch AI dashboards.
          </p>
        </div>
        {datasetsQ.data && datasetsQ.data.length > 0 && (
          <Select
            aria-label="Select uploaded dataset"
            value={activeId}
            onChange={(val) => {
              setSelectedId(val);
              setSearchParams({ datasetId: val });
              setPage(1);
            }}
            options={datasetsQ.data.map((item) => ({
              value: item.id,
              label: item.name,
              description: `${item.row_count.toLocaleString()} rows • ${item.file_format.toUpperCase()}`,
            }))}
            className="w-full sm:w-auto sm:min-w-[220px] sm:max-w-[360px]"
          />
        )}
      </div>

      {/* Upload Dropzone */}
      <Card
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`border-2 border-dashed p-5 text-center transition-colors sm:p-8 ${
          dragActive ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/5' : 'border-[var(--border-strong)]'
        }`}
      >
        <UploadCloud className="mx-auto h-8 w-8 text-[var(--accent-primary)]" />
        <h2 className="mt-3 text-base font-semibold">Drag and drop your dataset here</h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Supported formats: .csv, .xlsx, .json (up to 10 MB / 100,000 rows)
        </p>

        <div className="mt-4 flex justify-center">
          <label className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-primary-hover)]">
            Browse Files
            <input
              type="file"
              accept=".csv,.xlsx,.json"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {lastFile && uploadStatus !== 'idle' && (
          <DatasetUploadLoader
            fileName={lastFile.name}
            fileSizeBytes={lastFile.size}
            progress={progress}
            status={uploadStatus}
            stageLabel={uploadStage}
            error={uploadError}
            onRetry={() => void handleFile(lastFile)}
          />
        )}

        {!lastFile && uploadError && (
          <p role="alert" className="mt-3 text-sm text-[var(--status-negative)]">
            {uploadError}
          </p>
        )}
      </Card>

      {uploadJob.job && (
        <DatasetProcessingLoader
          datasetName={lastFile?.name}
          status={uploadJob.job.status as 'queued' | 'processing' | 'completed' | 'failed'}
          progress={uploadJob.job.progress}
          stageId={uploadJob.job.stage_id}
          stageLabel={uploadJob.job.stage_label}
          error={uploadJob.error}
          onRetry={lastFile ? () => void handleFile(lastFile) : undefined}
        />
      )}

      {/* Dataset Inspection & Preview */}
      {ds && (
        <div className="space-y-6">
          {/* Launch Dashboard */}
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent-ai)]" />
                <h2 className="text-base font-semibold">Generate Dashboard from “{ds.name}”</h2>
              </div>
              <Badge tone="primary">{ds.file_format.toUpperCase()}</Badge>
            </div>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                aria-label="Dashboard generation prompt"
                value={nlPrompt}
                onChange={(e) => setNlPrompt(e.target.value)}
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <Button onClick={() => void handleGenerateDashboard()} disabled={generating || !nlPrompt.trim()}>
                {generating && <Loader2 className="h-4 w-4 animate-spin" />}
                Generate Dashboard
              </Button>
            </div>
            {(generating || genError || genJob.job) && (
              <div className="mt-4">
                <AIDashboardLoader
                  status={
                    genError
                      ? 'failed'
                      : genJob.job
                        ? (genJob.job.status as 'queued' | 'processing' | 'completed' | 'failed')
                        : generating
                          ? 'processing'
                          : 'idle'
                  }
                  progress={genJob.job?.progress ?? null}
                  stageId={genJob.job?.stage_id ?? null}
                  stageLabel={genJob.job?.stage_label ?? null}
                  error={genError}
                  onRetry={() => void handleGenerateDashboard()}
                />
              </div>
            )}
          </Card>

          {/* Quality Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-xs text-[var(--text-muted)]">Rows / Columns</p>
              <p className="mt-1 tabular-nums text-xl font-bold">
                {ds.row_count.toLocaleString()} × {ds.column_count}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-[var(--text-muted)]">Completeness</p>
              <p className="mt-1 tabular-nums text-xl font-bold text-[var(--status-positive)]">
                {ds.quality.completeness_score}%
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-[var(--text-muted)]">Missing Cells</p>
              <p className="mt-1 tabular-nums text-xl font-bold">{ds.quality.total_missing_cells}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-[var(--text-muted)]">Duplicate Rows</p>
              <p className="mt-1 tabular-nums text-xl font-bold">{ds.quality.duplicate_rows}</p>
            </Card>
          </div>

          {/* Cleaning Suggestions & History */}
          {(ds.quality.suggestions.length > 0 || ds.cleaning_history.length > 0) && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold">Data Quality Actions</h2>
                {ds.cleaning_history.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={cleaningBusy}
                    onClick={() => void handleClean('revert_to_raw')}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Revert to Raw Dataset
                  </Button>
                )}
              </div>
              <div className="space-y-2.5">
                {ds.quality.suggestions.map((sug) => (
                  <div
                    key={sug.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                      <p className="text-sm text-[var(--text-secondary)]">{sug.description}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={cleaningBusy}
                      onClick={() => void handleClean(sug.action, sug.column)}
                    >
                      Apply Fix
                    </Button>
                  </div>
                ))}
                {ds.quality.suggestions.length === 0 && (
                  <p className="flex items-center gap-2 text-sm text-[var(--status-positive)]">
                    <CheckCircle2 className="h-4 w-4" />
                    No missing values or duplicate rows detected.
                  </p>
                )}
              </div>
            </Card>
          )}

          {/* Column Schema */}
          <Card className="overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-5 py-3.5">
              <h2 className="text-base font-semibold">Column Profiles</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5">Column</th>
                    <th className="px-4 py-2.5">Semantic Type</th>
                    <th className="px-4 py-2.5">Missing</th>
                    <th className="px-4 py-2.5">Unique</th>
                    <th className="px-4 py-2.5">Min / Mean / Max</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {ds.columns.map((col) => (
                    <tr key={col.name}>
                      <td className="px-4 py-2.5 font-medium">{col.name}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={col.semantic_type === 'numeric' ? 'primary' : 'neutral'}>
                          {col.semantic_type}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {col.null_count} ({col.null_percentage}%)
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{col.unique_count}</td>
                      <td className="px-4 py-2.5 tabular-nums text-[var(--text-muted)]">
                        {col.semantic_type === 'numeric'
                          ? `${col.min_value ?? '—'} / ${col.mean_value ?? '—'} / ${col.max_value ?? '—'}`
                          : col.sample_values.slice(0, 2).join(', ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Statistical Insights */}
          {insights && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold">Deterministic Statistical Insights</h2>
                {insights.reranked_by_nvidia && <Badge tone="ai">NVIDIA Reranked</Badge>}
              </div>
              <ul className="space-y-2 text-sm text-[var(--text-secondary)]">
                {insights.key_findings.map((finding, idx) => (
                  <li key={idx} className="rounded-lg bg-[var(--bg-canvas)] px-3.5 py-2">
                    {finding}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Paginated Preview */}
          {preview && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5 sm:px-5">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-[var(--accent-primary)]" />
                  <h2 className="text-base font-semibold">Data Preview</h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="tabular-nums text-[var(--text-muted)]">
                    Page {preview.page} of {preview.total_pages}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={preview.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={preview.page >= preview.total_pages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]">
                    <tr>
                      {preview.columns.map((c) => (
                        <th key={c} className="whitespace-nowrap px-4 py-2.5">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {preview.rows.map((row, idx) => (
                      <tr key={idx}>
                        {preview.columns.map((c) => (
                          <td key={c} className="whitespace-nowrap px-4 py-2 tabular-nums">
                            {row[c] === null || row[c] === undefined ? '—' : String(row[c])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
