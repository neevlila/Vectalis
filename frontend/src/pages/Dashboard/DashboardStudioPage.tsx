import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  Download,
  Filter,
  History,
  LayoutDashboard,
  Loader2,
  Pencil,
  Plus,
  Save,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useJobPolling } from '@/hooks/useJobPolling';
import { api } from '@/services/apiClient';
import type {
  AIMessageRecord,
  ChartSpec,
  ChartType,
  ComputedDashboardPayload,
  DashboardFilterSpec,
  DashboardSpec,
  DashboardWithDataResponse,
} from '@/types/api';
import { AIAnalystPanel } from '@/components/ai-assistant/AIAnalystPanel';
import { ChartWidget } from '@/components/dashboard/ChartWidget';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { AIDashboardLoader, DashboardSkeleton, ReportGenerationLoader } from '@/components/loading';
import { Badge, Button, Card, EmptyState, Modal } from '@/components/ui/Primitives';
import { Select } from '@/components/ui/Select';

export function DashboardStudioPage() {
  const { dashboardId } = useParams<{ dashboardId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { theme, capabilities } = useAuth();

  const dashboardsQ = useQuery({
    queryKey: ['dashboards', ''],
    queryFn: ({ signal }) => api.listDashboards('', signal),
  });
  const datasetsQ = useQuery({
    queryKey: ['datasets', '', 'newest'],
    queryFn: ({ signal }) => api.listDatasets('', 'newest', signal),
  });

  const activeDashId = dashboardId || dashboardsQ.data?.[0]?.id || '';

  const [spec, setSpec] = useState<DashboardSpec | null>(null);
  const [data, setData] = useState<ComputedDashboardPayload | null>(null);
  const [aiMode, setAiMode] = useState<string>('deterministic_fallback');
  const [messages, setMessages] = useState<AIMessageRecord[]>([]);
  const [loadingDash, setLoadingDash] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const titleDraftBeforeEditRef = React.useRef<string>('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastAiQuestion, setLastAiQuestion] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const genJob = useJobPolling();
  const exportJob = useJobPolling();
  const loadAbortRef = React.useRef<AbortController | null>(null);
  const filterAbortRef = React.useRef<AbortController | null>(null);
  const saveSeqRef = React.useRef(0);

  // Filters
  const [selectedFilters, setSelectedFilters] = useState<Record<string, string>>({});
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Quick Generate from Studio
  const [genDatasetId, setGenDatasetId] = useState('');
  const [genPrompt, setGenPrompt] = useState(
    'Build a complete business dashboard with KPIs, trend lines, and category rankings'
  );
  const [generating, setGenerating] = useState(false);

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [newChartTitle, setNewChartTitle] = useState('');
  const [newChartType, setNewChartType] = useState<ChartType>('bar');
  const [newXCol, setNewXCol] = useState('');
  const [newYCol, setNewYCol] = useState('');

  const [exportOpen, setExportOpen] = useState(false);
  const [exportFmt, setExportFmt] = useState<'pdf' | 'xlsx' | 'csv'>('pdf');
  const [exportBusy, setExportBusy] = useState(false);

  const [versionsOpen, setVersionsOpen] = useState(false);

  const loadDashboard = async (id: string) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoadingDash(true);
    setErrorMsg(null);
    try {
      const [res, conv] = await Promise.all([
        api.getDashboard(id, controller.signal),
        api.getConversation(id),
      ]);
      setSpec(res.dashboard.spec);
      setData(res.data);
      setAiMode(res.ai_mode);
      setMessages(conv);
      const initFilters: Record<string, string> = {};
      res.dashboard.spec.active_filters.forEach((f) => {
        if (f.values.length > 0) initFilters[f.column] = String(f.values[0]);
      });
      setSelectedFilters(initFilters);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load dashboard');
    } finally {
      if (loadAbortRef.current === controller) {
        setLoadingDash(false);
      }
    }
  };

  useEffect(() => {
    if (activeDashId) {
      void loadDashboard(activeDashId);
    }
    return () => {
      loadAbortRef.current?.abort();
      filterAbortRef.current?.abort();
    };
  }, [activeDashId]);

  const activeDashboardMeta = dashboardsQ.data?.find((d) => d.id === activeDashId);
  const activeDataset = datasetsQ.data?.find((ds) => ds.id === activeDashboardMeta?.dataset_id);

  const versionsQ = useQuery({
    queryKey: ['dashboard-versions', activeDashId],
    queryFn: () => api.listDashboardVersions(activeDashId),
    enabled: Boolean(activeDashId && versionsOpen),
  });

  const applyLiveFilters = async (
    nextFilterMap: Record<string, string>,
    nextFrom = dateFrom,
    nextTo = dateTo
  ) => {
    if (!activeDashId) return;
    filterAbortRef.current?.abort();
    const controller = new AbortController();
    filterAbortRef.current = controller;
    const filters: DashboardFilterSpec[] = Object.entries(nextFilterMap)
      .filter(([, val]) => val !== '')
      .map(([column, val]) => ({ column, operator: 'in', values: [val] }));
    try {
      const res = await api.queryDashboard(
        activeDashId,
        filters,
        nextFrom || null,
        nextTo || null,
        controller.signal
      );
      setData(res.data);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to filter dashboard');
    }
  };

  const persistSpec = async (
    nextSpec: DashboardSpec,
    summary: string,
    optimisticData?: ComputedDashboardPayload | null
  ) => {
    if (!activeDashId) return;
    const seq = ++saveSeqRef.current;
    const prevSpec = spec;
    const prevData = data;
    if (optimisticData !== undefined) {
      setSpec(nextSpec);
      if (optimisticData) {
        setData(optimisticData);
      }
    }
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res: DashboardWithDataResponse = await api.updateDashboard(activeDashId, {
        title: nextSpec.title,
        description: nextSpec.description,
        spec: nextSpec,
        change_summary: summary,
      });
      if (saveSeqRef.current === seq) {
        setSpec(res.dashboard.spec);
        setData(res.data);
        setNotice('Dashboard saved');
      }
      void queryClient.invalidateQueries({ queryKey: ['dashboards'] });
    } catch (err) {
      if (saveSeqRef.current === seq) {
        if (optimisticData !== undefined) {
          setSpec(prevSpec);
          setData(prevData);
        }
        setErrorMsg(err instanceof Error ? err.message : 'Save failed');
      }
    } finally {
      if (saveSeqRef.current === seq) {
        setSaving(false);
      }
    }
  };

  const handleChangeChartType = (chartId: string, nextType: ChartType) => {
    if (!spec) return;
    const numCols = (activeDataset?.columns || []).filter((c) => c.semantic_type === 'numeric');
    const STANDARD_TYPES = new Set<ChartType>(['bar', 'line', 'area', 'pie', 'donut', 'table']);
    let canOptimisticRender = false;
    let resolvedX = '';
    let resolvedY: string | null | undefined = undefined;

    const nextSpec: DashboardSpec = {
      ...spec,
      charts: spec.charts.map((c) => {
        if (c.id !== chartId) return c;
        let nextX = c.x_column;
        let nextY = c.y_column;
        const isNum = (col?: string | null) =>
          Boolean(col && numCols.some((nc) => nc.name === col));

        if (nextType === 'scatter') {
          if (!isNum(nextX) && numCols.length > 0) {
            nextX = numCols[0].name;
          }
          if (!isNum(nextY) || nextY === nextX) {
            const other = numCols.find((nc) => nc.name !== nextX);
            nextY = other ? other.name : numCols[0]?.name || nextY;
          }
        } else if (nextType === 'histogram') {
          if (!isNum(nextX)) {
            nextX = isNum(nextY) ? (nextY as string) : (numCols[0]?.name || nextX);
          }
        } else if (!nextY && numCols.length > 0) {
          nextY = numCols[0].name;
        }

        canOptimisticRender =
          STANDARD_TYPES.has(c.chart_type) &&
          STANDARD_TYPES.has(nextType) &&
          nextX === c.x_column &&
          (nextY ?? null) === (c.y_column ?? null);
        resolvedX = nextX;
        resolvedY = nextY;

        return { ...c, chart_type: nextType, x_column: nextX, y_column: nextY };
      }),
    };

    const optimisticData: ComputedDashboardPayload | undefined =
      canOptimisticRender && data
        ? {
            ...data,
            charts: data.charts.map((ch) =>
              ch.id === chartId
                ? { ...ch, chart_type: nextType, x_column: resolvedX, y_column: resolvedY }
                : ch
            ),
          }
        : undefined;

    void persistSpec(nextSpec, `Changed chart type to ${nextType}`, optimisticData);
  };

  const handleUpdateChartConfig = (
    chartId: string,
    patch: { x_column?: string; y_column?: string | null; bins?: number }
  ) => {
    if (!spec) return;
    const nextSpec: DashboardSpec = {
      ...spec,
      charts: spec.charts.map((c) => (c.id === chartId ? { ...c, ...patch } : c)),
    };
    void persistSpec(nextSpec, 'Updated chart configuration');
  };

  const handleToggleWidth = (chartId: string) => {
    if (!spec) return;
    const nextSpec: DashboardSpec = {
      ...spec,
      charts: spec.charts.map((c) => (c.id === chartId ? { ...c, width: c.width === 2 ? 1 : 2 } : c)),
    };
    const optimisticData: ComputedDashboardPayload | undefined = data
      ? {
          ...data,
          charts: data.charts.map((c) => (c.id === chartId ? { ...c, width: c.width === 2 ? 1 : 2 } : c)),
        }
      : undefined;
    void persistSpec(nextSpec, 'Toggled chart width', optimisticData);
  };

  const handleMoveChart = (index: number, direction: -1 | 1) => {
    if (!spec) return;
    const target = index + direction;
    if (target < 0 || target >= spec.charts.length) return;
    const copy = [...spec.charts];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    let optimisticData: ComputedDashboardPayload | undefined = undefined;
    if (data && data.charts.length === spec.charts.length) {
      const dataCopy = [...data.charts];
      const [movedData] = dataCopy.splice(index, 1);
      dataCopy.splice(target, 0, movedData);
      optimisticData = { ...data, charts: dataCopy };
    }
    void persistSpec({ ...spec, charts: copy }, 'Reordered charts', optimisticData);
  };

  const handleRemoveChart = (chartId: string) => {
    if (!spec) return;
    const nextSpec: DashboardSpec = {
      ...spec,
      charts: spec.charts.filter((c) => c.id !== chartId),
    };
    const optimisticData: ComputedDashboardPayload | undefined = data
      ? {
          ...data,
          charts: data.charts.filter((c) => c.id !== chartId),
        }
      : undefined;
    void persistSpec(nextSpec, 'Removed chart', optimisticData);
  };

  const handleAddChart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!spec || !activeDataset) return;
    const numericCols = activeDataset.columns.filter((c) => c.semantic_type === 'numeric');
    let xCol = newXCol || activeDataset.columns[0]?.name;
    let yCol: string | null = newYCol || numericCols[0]?.name || null;

    if (newChartType === 'scatter') {
      if (numericCols.length < 2) {
        setErrorMsg('Scatter plot requires at least 2 numerical columns in this dataset.');
        return;
      }
      if (!numericCols.some((c) => c.name === xCol)) {
        xCol = numericCols[0].name;
      }
      if (!yCol || !numericCols.some((c) => c.name === yCol) || yCol === xCol) {
        yCol = numericCols.find((c) => c.name !== xCol)?.name || numericCols[0].name;
      }
    } else if (newChartType === 'histogram') {
      if (numericCols.length === 0) {
        setErrorMsg('Histogram requires at least 1 numerical column in this dataset.');
        return;
      }
      if (!numericCols.some((c) => c.name === xCol)) {
        xCol = numericCols[0].name;
      }
      yCol = null;
    }

    if (!xCol) return;

    const newChart: ChartSpec = {
      id: `chart_${Date.now().toString(36)}`,
      title: newChartTitle.trim() || (newChartType === 'histogram' ? `${xCol} Distribution` : `${yCol || 'Count'} by ${xCol}`),
      chart_type: newChartType,
      x_column: xCol,
      y_column: yCol,
      aggregation: yCol ? 'sum' : 'count',
      sort_by: 'value',
      sort_order: 'desc',
      limit: 12,
      bins: 10,
      width: newChartType === 'table' || newChartType === 'line' ? 2 : 1,
    };
    setAddOpen(false);
    setNewChartTitle('');
    void persistSpec({ ...spec, charts: [...spec.charts, newChart] }, `Added ${newChart.title}`);
  };

  const handleDuplicate = async () => {
    if (!activeDashId) return;
    try {
      const res = await api.duplicateDashboard(activeDashId);
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] });
      navigate(`/studio/${res.dashboard.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Duplication failed');
    }
  };

  const handleAskAI = async (question: string) => {
    if (!activeDashId) return;
    setLastAiQuestion(question);
    setAiError(null);
    setAiBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.askAI(activeDashId, question);
      setMessages(res.messages);
      setAiMode(res.ai_provider);
      if (res.dashboard_updated && res.updated_spec && res.updated_data) {
        setSpec(res.updated_spec);
        setData(res.updated_data);
        await queryClient.invalidateQueries({ queryKey: ['dashboards'] });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI request failed';
      setAiError(msg);
      setErrorMsg(msg);
    } finally {
      setAiBusy(false);
    }
  };

  const handleExport = async () => {
    if (!activeDashId || !spec) return;
    setExportBusy(true);
    setErrorMsg(null);
    exportJob.reset();
    try {
      if (capabilities?.worker_enabled) {
        const queued = await api.startExportReportJob(activeDashId, exportFmt, spec.title);
        const done = await exportJob.pollUntilDone(queued);
        if (done.related_report_id) {
          await api.downloadReportBlob(done.related_report_id, `${spec.title}.${exportFmt}`);
        }
        await queryClient.invalidateQueries({ queryKey: ['reports'] });
        setExportOpen(false);
        setNotice(`Exported ${exportFmt.toUpperCase()} report`);
        return;
      }
      const rec = await api.exportReport(activeDashId, exportFmt, spec.title);
      await api.downloadReportBlob(rec.id, `${rec.title}.${rec.export_format}`);
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
      setExportOpen(false);
      setNotice(`Exported ${exportFmt.toUpperCase()} report`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExportBusy(false);
    }
  };

  const runQuickGenerate = async () => {
    const dsId = genDatasetId || datasetsQ.data?.[0]?.id;
    if (!dsId || !genPrompt.trim()) return;
    setGenerating(true);
    setErrorMsg(null);
    genJob.reset();
    try {
      if (capabilities?.worker_enabled) {
        const queued = await api.startGenerateDashboardJob(dsId, genPrompt.trim());
        const done = await genJob.pollUntilDone(queued);
        await queryClient.invalidateQueries({ queryKey: ['dashboards'] });
        if (done.related_dashboard_id) {
          navigate(`/studio/${done.related_dashboard_id}`);
        }
        return;
      }
      const res = await api.generateDashboard(dsId, genPrompt.trim());
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] });
      navigate(`/studio/${res.dashboard.id}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Generation failed');
    } finally {
      setGenerating(false);
    }
  };

  const handleQuickGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runQuickGenerate();
  };

  if (!dashboardsQ.isLoading && (!dashboardsQ.data || dashboardsQ.data.length === 0)) {
    const datasets = datasetsQ.data || [];
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard Studio</h1>
        {datasets.length === 0 ? (
          <EmptyState
            icon={LayoutDashboard}
            title="No dashboards or datasets available"
            description="Upload a CSV, Excel, or JSON dataset first, then generate your first interactive BI dashboard."
            action={
              <Link to="/upload">
                <Button>Upload Dataset</Button>
              </Link>
            }
          />
        ) : (
          <Card className="p-6">
            <h2 className="text-base font-semibold">Generate a Dashboard from Your Dataset</h2>
            <form onSubmit={handleQuickGenerate} className="mt-4 flex flex-col gap-3 sm:flex-row">
              <Select
                aria-label="Dataset"
                value={genDatasetId || datasets[0].id}
                onChange={setGenDatasetId}
                options={datasets.map((d) => ({
                  value: d.id,
                  label: d.name,
                  description: `${d.row_count.toLocaleString()} rows`,
                }))}
                className="min-w-[200px] bg-[var(--bg-canvas)]"
              />
              <input
                aria-label="Dashboard prompt"
                value={genPrompt}
                onChange={(e) => setGenPrompt(e.target.value)}
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
              <Button type="submit" disabled={generating}>
                {generating && <Loader2 className="h-4 w-4 animate-spin" />}
                Generate
              </Button>
            </form>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Studio Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-[min(100%,280px)] flex-1 flex-col gap-2">
          {spec ? (
            editingTitle ? (
              <div className="flex max-w-xl items-center gap-2">
                <input
                  aria-label="Dashboard title"
                  autoFocus
                  value={spec.title}
                  onChange={(e) => setSpec({ ...spec, title: e.target.value })}
                  onBlur={() => setEditingTitle(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      setEditingTitle(false);
                    } else if (e.key === 'Escape') {
                      setSpec({ ...spec, title: titleDraftBeforeEditRef.current });
                      setEditingTitle(false);
                    }
                  }}
                  className="w-full min-w-0 rounded-lg border border-[var(--accent-primary)] bg-[var(--bg-surface)] px-2.5 py-1 text-lg font-bold text-[var(--text-primary)] focus:outline-none sm:text-xl"
                />
              </div>
            ) : (
              <div className="flex min-w-0 items-start gap-2">
                <h1
                  title={spec.title}
                  onClick={() => {
                    titleDraftBeforeEditRef.current = spec.title;
                    setEditingTitle(true);
                  }}
                  className="min-w-0 break-words text-lg font-bold leading-snug text-[var(--text-primary)] sm:text-xl cursor-text"
                >
                  {spec.title || 'Untitled Dashboard'}
                </h1>
                <button
                  type="button"
                  aria-label="Edit dashboard title"
                  title="Rename dashboard"
                  onClick={() => {
                    titleDraftBeforeEditRef.current = spec.title;
                    setEditingTitle(true);
                  }}
                  className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          ) : (
            <h1 className="text-xl font-bold">Dashboard Studio</h1>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {dashboardsQ.data && dashboardsQ.data.length > 1 && (
              <Select
                size="sm"
                aria-label="Switch dashboard"
                value={activeDashId}
                onChange={(val) => navigate(`/studio/${val}`)}
                options={dashboardsQ.data.map((d) => ({
                  value: d.id,
                  label: d.title,
                  description: `v${d.current_version} • ${d.spec.charts.length} charts`,
                }))}
                className="w-full sm:w-auto sm:min-w-[200px] sm:max-w-[320px]"
              />
            )}

            {activeDataset && (
              <Badge tone="primary" className="max-w-full whitespace-normal break-words text-left">
                {activeDataset.name}
              </Badge>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setAddOpen(true)} disabled={!spec}>
            <Plus className="h-3.5 w-3.5" />
            Add Chart
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!spec || saving}
            onClick={() => spec && void persistSpec(spec, 'Manual save')}
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </Button>
          <Button size="sm" variant="outline" onClick={() => void handleDuplicate()} disabled={!activeDashId}>
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </Button>
          <Button size="sm" variant="outline" onClick={() => setVersionsOpen(true)} disabled={!activeDashId}>
            <History className="h-3.5 w-3.5" />
            Versions
          </Button>
          <Button size="sm" onClick={() => setExportOpen(true)} disabled={!activeDashId}>
            <Download className="h-3.5 w-3.5" />
            Export
          </Button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-[var(--status-positive)]">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-[var(--status-negative)]">
          {errorMsg}
        </div>
      )}

      {/* Quick Regenerate Bar */}
      {datasetsQ.data && datasetsQ.data.length > 0 && (
        <div className="liquid-glass rounded-xl p-3 sm:p-3.5">
          <form onSubmit={handleQuickGenerate} className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:max-w-[320px]">
              <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent-ai)]" />
              <Select
                size="sm"
                aria-label="Dataset for new dashboard"
                value={genDatasetId || activeDashboardMeta?.dataset_id || datasetsQ.data[0].id}
                onChange={setGenDatasetId}
                options={datasetsQ.data.map((d) => ({
                  value: d.id,
                  label: d.name,
                  description: `${d.row_count.toLocaleString()} rows`,
                }))}
                className="min-w-0 flex-1 bg-[var(--bg-canvas)] sm:min-w-[200px]"
              />
            </div>
            <input
              aria-label="Generate new dashboard prompt"
              value={genPrompt}
              onChange={(e) => setGenPrompt(e.target.value)}
              placeholder="Generate a new dashboard from natural language..."
              className="min-w-0 w-full flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm sm:text-xs"
            />
            <Button type="submit" size="sm" variant="secondary" disabled={generating} className="w-full sm:w-auto">
              {generating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              New AI Dashboard
            </Button>
          </form>
        </div>
      )}

      {/* Main Studio Grid + AI Analyst */}
      {(generating || genJob.job) && (
        <AIDashboardLoader
          status={
            genJob.job
              ? (genJob.job.status as 'queued' | 'processing' | 'completed' | 'failed')
              : generating
                ? 'processing'
                : 'idle'
          }
          progress={genJob.job?.progress ?? null}
          stageId={genJob.job?.stage_id ?? null}
          stageLabel={genJob.job?.stage_label ?? null}
          error={genJob.error}
          onRetry={() => void runQuickGenerate()}
        />
      )}

      {loadingDash || !spec || !data ? (
        <DashboardSkeleton />
      ) : (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="min-w-0 space-y-5 xl:col-span-8">
            {/* Global & Date Filters */}
            <div className="liquid-glass flex flex-wrap items-center gap-3 rounded-xl p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                <Filter className="h-3.5 w-3.5" />
                Filters
              </div>

              {data.filter_options
                .filter((opt) => opt.values.length > 0)
                .map((opt) => (
                  <Select
                    key={opt.column}
                    size="sm"
                    aria-label={`Filter by ${opt.column}`}
                    value={selectedFilters[opt.column] || ''}
                    onChange={(val) => {
                      const next = { ...selectedFilters, [opt.column]: val };
                      setSelectedFilters(next);
                      void applyLiveFilters(next);
                    }}
                    options={[
                      { value: '', label: `All ${opt.column}` },
                      ...opt.values.map((v) => ({ value: String(v), label: String(v) })),
                    ]}
                    className="w-full min-w-[140px] flex-1 bg-[var(--bg-canvas)] sm:w-auto sm:flex-initial"
                  />
                ))}

              {spec.date_column && (
                <>
                  <input
                    type="date"
                    aria-label="Date from"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      void applyLiveFilters(selectedFilters, e.target.value, dateTo);
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="date"
                    aria-label="Date to"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      void applyLiveFilters(selectedFilters, dateFrom, e.target.value);
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs"
                  />
                </>
              )}

              <span className="ml-auto tabular-nums text-xs text-[var(--text-muted)]">
                {data.filtered_row_count.toLocaleString()} / {data.total_row_count.toLocaleString()} rows
              </span>
            </div>

            {/* KPI Strip */}
            {data.kpis.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.kpis.map((kpi) => (
                  <KpiCard key={kpi.id} kpi={kpi} />
                ))}
              </div>
            )}

            {/* Charts Grid */}
            <div className="grid gap-5 lg:grid-cols-2">
              {data.charts.map((chart, idx) => (
                <ChartWidget
                  key={chart.id}
                  chart={chart}
                  theme={theme}
                  index={idx}
                  total={data.charts.length}
                  columns={activeDataset?.columns || []}
                  onChangeType={handleChangeChartType}
                  onUpdateChartConfig={handleUpdateChartConfig}
                  onToggleWidth={handleToggleWidth}
                  onMove={handleMoveChart}
                  onRemove={handleRemoveChart}
                />
              ))}
            </div>
          </div>

          {/* AI Analyst Sidebar */}
          <div className="min-w-0 xl:col-span-4">
            <div className="xl:sticky xl:top-6">
              <AIAnalystPanel
                messages={messages}
                loading={aiBusy}
                aiMode={aiMode}
                error={aiError}
                onRetry={lastAiQuestion ? () => void handleAskAI(lastAiQuestion) : undefined}
                onSend={handleAskAI}
              />
            </div>
          </div>
        </div>
      )}

      {/* Add Chart Modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add Visualization">
        <form onSubmit={handleAddChart} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Title</label>
            <input
              value={newChartTitle}
              onChange={(e) => setNewChartTitle(e.target.value)}
              placeholder="e.g., Revenue by Product"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Chart Type</label>
            <Select
              aria-label="Chart Type"
              value={newChartType}
              onChange={(val) => setNewChartType(val as ChartType)}
              options={(['bar', 'line', 'area', 'donut', 'pie', 'scatter', 'histogram', 'table'] as ChartType[]).map(
                (t) => ({
                  value: t,
                  label: t.charAt(0).toUpperCase() + t.slice(1),
                })
              )}
              className="w-full bg-[var(--bg-canvas)]"
            />
          </div>
          {activeDataset && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Dimension (X)</label>
                <Select
                  aria-label="Dimension (X)"
                  value={newXCol || activeDataset.columns[0]?.name || ''}
                  onChange={setNewXCol}
                  options={activeDataset.columns.map((c) => ({
                    value: c.name,
                    label: c.name,
                    description: c.semantic_type,
                  }))}
                  className="w-full bg-[var(--bg-canvas)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Metric (Y)</label>
                <Select
                  aria-label="Metric (Y)"
                  value={newYCol || activeDataset.columns.find((c) => c.semantic_type === 'numeric')?.name || ''}
                  onChange={setNewYCol}
                  options={[
                    { value: '', label: 'Row Count' },
                    ...activeDataset.columns
                      .filter((c) => c.semantic_type === 'numeric')
                      .map((c) => ({ value: c.name, label: c.name, description: c.semantic_type })),
                  ]}
                  className="w-full bg-[var(--bg-canvas)]"
                />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add to Dashboard</Button>
          </div>
        </form>
      </Modal>

      {/* Export Modal */}
      <Modal open={exportOpen} onClose={() => setExportOpen(false)} title="Export Dashboard Report">
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            Generate a downloadable report verified against the dashboard’s computed KPIs, tables, and insights.
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(['pdf', 'xlsx', 'csv'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setExportFmt(fmt)}
                className={`rounded-lg border px-3 py-2.5 text-sm font-semibold uppercase ${
                  exportFmt === fmt
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
          {(exportBusy || exportJob.job) && (
            <ReportGenerationLoader
              status={
                exportJob.job
                  ? (exportJob.job.status as 'queued' | 'processing' | 'completed' | 'failed')
                  : exportBusy
                    ? 'processing'
                    : 'idle'
              }
              progress={exportJob.job?.progress ?? null}
              stageId={exportJob.job?.stage_id ?? null}
              stageLabel={exportJob.job?.stage_label ?? null}
              error={exportJob.error}
              onRetry={() => void handleExport()}
            />
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setExportOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleExport()} disabled={exportBusy}>
              {exportBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              Generate & Download
            </Button>
          </div>
        </div>
      </Modal>

      {/* Version History Modal */}
      <Modal open={versionsOpen} onClose={() => setVersionsOpen(false)} title="Dashboard Version History">
        <div className="max-h-80 space-y-2.5 overflow-y-auto">
          {(versionsQ.data || []).map((v) => (
            <div
              key={v.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">
                  Version {v.version_number} — {v.change_summary}
                </p>
                <p className="text-[var(--text-muted)]">{new Date(v.created_at).toLocaleString()}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                onClick={() => {
                  setVersionsOpen(false);
                  void persistSpec(v.spec, `Restored v${v.version_number}`);
                }}
              >
                Restore
              </Button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
