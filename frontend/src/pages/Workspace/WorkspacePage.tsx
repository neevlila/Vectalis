import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useJobPolling } from '@/hooks/useJobPolling';
import { api } from '@/services/apiClient';
import { AIDashboardLoader } from '@/components/loading';
import { Badge, Button, Card, EmptyState } from '@/components/ui/Primitives';
import { Select } from '@/components/ui/Select';

export function WorkspacePage() {
  const { user, capabilities } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 250);
  const [sortBy, setSortBy] = useState<'newest' | 'name'>('newest');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [prompt, setPrompt] = useState(
    'Create an executive dashboard with key KPIs, monthly trends, and top category breakdown'
  );
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const genJob = useJobPolling();

  const datasetsQ = useQuery({
    queryKey: ['datasets', debouncedSearch, sortBy],
    queryFn: ({ signal }) => api.listDatasets(debouncedSearch, sortBy, signal),
  });

  const dashboardsQ = useQuery({
    queryKey: ['dashboards', debouncedSearch],
    queryFn: ({ signal }) => api.listDashboards(debouncedSearch, signal),
  });

  const reportsQ = useQuery({
    queryKey: ['reports'],
    queryFn: ({ signal }) => api.listReports(signal),
  });

  const datasets = datasetsQ.data || [];
  const dashboards = dashboardsQ.data || [];
  const reports = reportsQ.data || [];
  const activeDatasetId = selectedDatasetId || datasets[0]?.id || '';

  const runGenerate = async () => {
    if (!activeDatasetId || !prompt.trim()) return;
    setGenerating(true);
    setGenError(null);
    genJob.reset();
    try {
      if (capabilities?.worker_enabled) {
        const queued = await api.startGenerateDashboardJob(activeDatasetId, prompt.trim());
        const finished = await genJob.pollUntilDone(queued);
        const dashId = finished.related_dashboard_id;
        if (!dashId) throw new Error('Dashboard job finished without a dashboard ID');
        navigate(`/studio/${dashId}`);
        return;
      }
      const created = await api.generateDashboard(activeDatasetId, prompt.trim());
      navigate(`/studio/${created.dashboard.id}`);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Failed to generate dashboard');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGenerate();
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Welcome back{user?.full_name ? `, ${user.full_name}` : ''}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage datasets, generate AI-planned dashboards, and review analytical reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/upload">
            <Button variant="secondary">
              <Upload className="h-4 w-4" />
              Upload Dataset
            </Button>
          </Link>
          <Link to={dashboards[0] ? `/studio/${dashboards[0].id}` : '/studio'}>
            <Button>
              <Plus className="h-4 w-4" />
              Open Studio
            </Button>
          </Link>
        </div>
      </div>

          {/* Activity Overview */}
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-3">
        <Card className="p-5">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="text-xs font-medium">Uploaded Datasets</span>
            <Database className="h-4 w-4" />
          </div>
          <p className="mt-2 tabular-nums text-2xl font-bold">{datasets.length}</p>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="text-xs font-medium">Saved Dashboards</span>
            <LayoutDashboard className="h-4 w-4" />
          </div>
          <p className="mt-2 tabular-nums text-2xl font-bold">{dashboards.length}</p>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span className="text-xs font-medium">Exported Reports</span>
            <FileSpreadsheet className="h-4 w-4" />
          </div>
          <p className="mt-2 tabular-nums text-2xl font-bold">{reports.length}</p>
        </Card>
      </div>

      {/* AI Quick Generator */}
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[var(--accent-ai)]" />
          <h2 className="text-base font-semibold">Generate a Dashboard with AI</h2>
        </div>
        {datasets.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            Upload a CSV, Excel, or JSON dataset first to generate an intelligent dashboard.
          </p>
        ) : (
          <form onSubmit={handleGenerate} className="grid gap-3 md:grid-cols-12">
            <div className="md:col-span-3">
              <label htmlFor="workspace-ds-select" className="sr-only">
                Select dataset
              </label>
              <Select
                id="workspace-ds-select"
                aria-label="Select dataset"
                value={activeDatasetId}
                onChange={setSelectedDatasetId}
                options={datasets.map((ds) => ({
                  value: ds.id,
                  label: ds.name,
                  description: `${ds.row_count.toLocaleString()} rows • ${ds.column_count} columns`,
                }))}
                className="w-full bg-[var(--bg-canvas)]"
              />
            </div>
            <div className="md:col-span-7">
              <label htmlFor="workspace-nl-prompt" className="sr-only">
                Describe what you want to analyze
              </label>
              <input
                id="workspace-nl-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe KPIs, trends, and dimensions you want to analyze..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>
            <div className="md:col-span-2">
              <Button type="submit" className="w-full" disabled={generating || !prompt.trim()}>
                {generating && <Loader2 className="h-4 w-4 animate-spin" />}
                Generate
              </Button>
            </div>
          </form>
        )}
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
              onRetry={() => void runGenerate()}
            />
          </div>
        )}
      </Card>

      {/* Search and Sort */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <input
            aria-label="Search dashboards and datasets"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search dashboards or datasets..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pl-9 pr-3 text-base text-[var(--text-primary)] sm:text-sm"
          />
        </div>
        <Select
          aria-label="Sort datasets"
          value={sortBy}
          onChange={(val) => setSortBy(val as 'newest' | 'name')}
          options={[
            { value: 'newest', label: 'Sort: Newest' },
            { value: 'name', label: 'Sort: Name' },
          ]}
          className="w-full sm:w-auto sm:min-w-[148px]"
        />
      </div>

      {/* Recent Dashboards */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Recent Dashboards</h2>
        {dashboardsQ.isLoading ? (
          <p className="text-sm text-[var(--text-muted)]">Loading dashboards...</p>
        ) : dashboards.length === 0 ? (
          <EmptyState
            icon={LayoutDashboard}
            title="No dashboards yet"
            description="Upload a dataset and describe what you want to see—VECTALIS will build an interactive dashboard in seconds."
            action={
              <Link to="/upload">
                <Button>Upload Your First Dataset</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {dashboards.map((dash) => (
              <Card key={dash.id} className="flex flex-col justify-between p-5">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="min-w-0 flex-1 break-words font-semibold text-[var(--text-primary)]">{dash.title}</h3>
                    <Badge className="shrink-0">v{dash.current_version}</Badge>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs text-[var(--text-secondary)]">
                    {dash.description || 'Interactive BI dashboard'}
                  </p>
                  <p className="mt-3 text-xs text-[var(--text-muted)]">
                    {dash.spec.kpis.length} KPIs • {dash.spec.charts.length} visualizations
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Updated {new Date(dash.updated_at).toLocaleDateString()}
                  </span>
                  <Link to={`/studio/${dash.id}`}>
                    <Button size="sm" variant="secondary">
                      Open Studio
                    </Button>
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Recent Datasets */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Datasets</h2>
        {datasetsQ.isLoading ? (
          <p className="text-sm text-[var(--text-muted)]">Loading datasets...</p>
        ) : datasets.length === 0 ? (
          <EmptyState
            icon={Database}
            title="No datasets uploaded"
            description="Import a CSV, Excel (.xlsx), or JSON file to inspect column types, data quality, and statistical anomalies."
            action={
              <Link to="/upload">
                <Button variant="secondary">Import Dataset</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {datasets.map((ds) => (
              <Card key={ds.id} className="flex flex-col gap-3 p-4 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-semibold">{ds.name}</h3>
                    <Badge tone="primary" className="shrink-0">{ds.file_format.toUpperCase()}</Badge>
                  </div>
                  <p className="mt-1 tabular-nums text-xs text-[var(--text-muted)]">
                    {ds.row_count.toLocaleString()} rows • {ds.column_count} cols • Completeness{' '}
                    {ds.quality.completeness_score}%
                  </p>
                </div>
                <Link to={`/upload?datasetId=${ds.id}`} className="shrink-0">
                  <Button size="sm" variant="outline">
                    Inspect
                  </Button>
                </Link>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
