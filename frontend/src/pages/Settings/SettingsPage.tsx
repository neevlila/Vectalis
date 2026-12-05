import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Database,
  ExternalLink,
  Eye,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/services/apiClient';
import type { DatasetDependentsResponse, DatasetMetadata } from '@/types/api';
import { Badge, Button, Card, EmptyState, Input, Modal } from '@/components/ui/Primitives';

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsPage() {
  const { user, theme, setTheme, refreshUser, logout } = useAuth();
  const queryClient = useQueryClient();

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  // Dataset deletion permission confirmation state
  const [permModalOpen, setPermModalOpen] = useState(false);
  const [pendingAllowDeletion, setPendingAllowDeletion] = useState<boolean>(true);
  const [permBusy, setPermBusy] = useState(false);
  const [permMessage, setPermMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  // Dataset preview & delete modal state
  const [previewDataset, setPreviewDataset] = useState<DatasetMetadata | null>(null);
  const [previewPage, setPreviewPage] = useState(1);

  const [deleteTarget, setDeleteTarget] = useState<DatasetMetadata | null>(null);
  const [dependents, setDependents] = useState<DatasetDependentsResponse | null>(null);
  const [loadingDependents, setLoadingDependents] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [datasetNotice, setDatasetNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const allowDeletion = user?.allow_dataset_deletion ?? true;

  const datasetsQ = useQuery({
    queryKey: ['datasets', '', 'newest'],
    queryFn: () => api.listDatasets(),
  });
  const dashboardsQ = useQuery({
    queryKey: ['dashboards', ''],
    queryFn: () => api.listDashboards(),
  });

  const previewQ = useQuery({
    queryKey: ['settings-dataset-preview', previewDataset?.id, previewPage],
    queryFn: () => api.previewDataset(previewDataset!.id, previewPage, 10),
    enabled: Boolean(previewDataset?.id),
  });

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      await api.updateMe({ full_name: fullName });
      await refreshUser();
      setProfileMsg('Profile updated');
    } finally {
      setSavingProfile(false);
    }
  };

  const requestPermissionChange = (nextVal: boolean) => {
    setPendingAllowDeletion(nextVal);
    setPermModalOpen(true);
  };

  const confirmPermissionChange = async () => {
    setPermBusy(true);
    setPermMessage(null);
    try {
      await api.updateMe({ allow_dataset_deletion: pendingAllowDeletion });
      await refreshUser();
      setPermModalOpen(false);
      setPermMessage({
        tone: 'success',
        text: pendingAllowDeletion
          ? 'Dataset deletion permission enabled.'
          : 'Dataset deletion disabled. Your datasets are now protected from deletion.',
      });
    } catch (err) {
      setPermMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to update dataset deletion permission.',
      });
    } finally {
      setPermBusy(false);
    }
  };

  const openDeleteConfirmation = async (ds: DatasetMetadata) => {
    if (!allowDeletion) return;
    setDeleteTarget(ds);
    setDependents(null);
    setLoadingDependents(true);
    setDatasetNotice(null);
    try {
      const deps = await api.getDatasetDependents(ds.id);
      setDependents(deps);
    } catch {
      setDependents({
        dataset_id: ds.id,
        dataset_name: ds.name,
        dependent_dashboards: [],
        dependent_reports: [],
      });
    } finally {
      setLoadingDependents(false);
    }
  };

  const confirmDeleteDataset = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDatasetNotice(null);
    try {
      const deletedName = deleteTarget.name;
      await api.deleteDataset(deleteTarget.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['datasets'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboards'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
      setDeleteTarget(null);
      setDependents(null);
      setDatasetNotice({
        tone: 'success',
        text: `Deleted dataset "${deletedName}" and its dependent records.`,
      });
    } catch (err) {
      setDeleteTarget(null);
      setDatasetNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete dataset.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleRefreshDatasets = async () => {
    setDatasetNotice(null);
    await Promise.all([datasetsQ.refetch(), dashboardsQ.refetch()]);
  };

  const datasets = datasetsQ.data || [];
  const dashboards = dashboardsQ.data || [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Manage your profile, visual theme, dataset deletion permissions, and stored datasets.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Profile */}
        <Card className="p-5">
          <h2 className="text-base font-semibold">Profile</h2>
          <form onSubmit={handleSaveProfile} className="mt-4 space-y-4">
            <Input label="Email" value={user?.email || ''} disabled />
            <Input label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            {profileMsg && <p className="text-xs text-[var(--status-positive)]">{profileMsg}</p>}
            <Button type="submit" disabled={savingProfile}>
              Save Changes
            </Button>
          </form>
        </Card>

        {/* Appearance & Dataset Management Permissions */}
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="text-base font-semibold">Appearance</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Choose between Midnight Navy dark mode and Cloud White light mode.
            </p>
            <div className="mt-4 flex gap-3">
              <Button
                variant={theme === 'dark' ? 'primary' : 'outline'}
                onClick={() => void setTheme('dark')}
              >
                <Moon className="h-4 w-4" />
                Dark Theme
              </Button>
              <Button
                variant={theme === 'light' ? 'primary' : 'outline'}
                onClick={() => void setTheme('light')}
              >
                <Sun className="h-4 w-4" />
                Light Theme
              </Button>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Dataset Management Permissions</h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Control whether datasets can be deleted from your account. Disabling this prevents
                  accidental deletion of datasets and their dependent dashboards or reports.
                </p>
              </div>
              <Badge tone={allowDeletion ? 'warning' : 'positive'}>
                {allowDeletion ? (
                  <>
                    <ShieldCheck className="h-3 w-3" />
                    Enabled
                  </>
                ) : (
                  <>
                    <Lock className="h-3 w-3" />
                    Protected
                  </>
                )}
              </Badge>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">Allow dataset deletion</p>
                <p className="text-xs text-[var(--text-muted)]">
                  Current state: {allowDeletion ? 'Permitted (enforced on server)' : 'Blocked (enforced on server)'}
                </p>
              </div>
              <Button
                size="sm"
                variant={allowDeletion ? 'outline' : 'primary'}
                onClick={() => requestPermissionChange(!allowDeletion)}
              >
                {allowDeletion ? 'Disable Deletion' : 'Enable Deletion'}
              </Button>
            </div>

            {permMessage && (
              <p
                role={permMessage.tone === 'error' ? 'alert' : 'status'}
                className={`mt-3 text-xs font-medium ${
                  permMessage.tone === 'error' ? 'text-[var(--status-negative)]' : 'text-[var(--status-positive)]'
                }`}
              >
                {permMessage.text}
              </p>
            )}
          </Card>
        </div>
      </div>

      {/* My Datasets */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <h2 className="text-base font-semibold">My Datasets</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Datasets uploaded by your authenticated account, including metadata, linked dashboards, and previews.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleRefreshDatasets()}
              disabled={datasetsQ.isFetching}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${datasetsQ.isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Link to="/upload">
              <Button size="sm">
                <Upload className="h-3.5 w-3.5" />
                Data Hub
              </Button>
            </Link>
          </div>
        </div>

        {datasetNotice && (
          <div
            role={datasetNotice.tone === 'error' ? 'alert' : 'status'}
            className={`mt-4 rounded-lg border px-4 py-2.5 text-xs font-medium ${
              datasetNotice.tone === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-[var(--status-negative)]'
                : 'border-emerald-500/30 bg-emerald-500/10 text-[var(--status-positive)]'
            }`}
          >
            {datasetNotice.text}
          </div>
        )}

        <div className="mt-4">
          {datasetsQ.isLoading ? (
            <div className="flex items-center justify-center py-10 text-sm text-[var(--text-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading your datasets...
            </div>
          ) : datasetsQ.isError ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-[var(--status-negative)]">
              <span>
                {datasetsQ.error instanceof Error
                  ? datasetsQ.error.message
                  : 'Failed to retrieve your datasets.'}
              </span>
              <Button size="sm" variant="outline" onClick={() => void handleRefreshDatasets()}>
                Retry
              </Button>
            </div>
          ) : datasets.length === 0 ? (
            <EmptyState
              icon={Database}
              title="No datasets uploaded yet"
              description="Upload a CSV, Excel (.xlsx), or JSON dataset in Data Hub to see it listed here."
              action={
                <Link to="/upload">
                  <Button size="sm">Open Data Hub</Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-3">
              {datasets.map((ds) => {
                const linkedDashboards = dashboards.filter((d) => d.dataset_id === ds.id);
                return (
                  <div
                    key={ds.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 p-4 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {ds.name}
                          </h3>
                          <Badge tone="primary">{ds.file_format.toUpperCase()}</Badge>
                          <Badge tone="positive">{ds.quality.completeness_score}% complete</Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums text-xs text-[var(--text-muted)]">
                          <span>{ds.row_count.toLocaleString()} rows</span>
                          <span>{ds.column_count} columns</span>
                          <span>{formatBytes(ds.file_size_bytes)}</span>
                          <span>Uploaded {new Date(ds.created_at).toLocaleDateString()}</span>
                        </div>

                        {linkedDashboards.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <span className="text-[11px] text-[var(--text-muted)]">Dashboards:</span>
                            {linkedDashboards.map((dash) => (
                              <Link
                                key={dash.id}
                                to={`/studio/${dash.id}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
                              >
                                <LayoutDashboard className="h-3 w-3" />
                                {dash.title}
                              </Link>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setPreviewDataset(ds);
                            setPreviewPage(1);
                          }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Preview
                        </Button>
                        <Link to={`/upload?datasetId=${ds.id}`}>
                          <Button size="sm" variant="outline">
                            <ExternalLink className="h-3.5 w-3.5" />
                            Details
                          </Button>
                        </Link>
                        {allowDeletion ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete dataset ${ds.name}`}
                            onClick={() => void openDeleteConfirmation(ds)}
                          >
                            <Trash2 className="h-4 w-4 text-[var(--status-negative)]" />
                          </Button>
                        ) : (
                          <span
                            title="Dataset deletion is disabled in Dataset Management Permissions"
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]"
                          >
                            <Lock className="h-3 w-3" />
                            Locked
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      <div className="flex justify-end">
        <Button variant="danger" onClick={() => void logout()}>
          <LogOut className="h-4 w-4" />
          Log Out Securely
        </Button>
      </div>

      {/* Permission Change Confirmation Modal */}
      <Modal
        open={permModalOpen}
        onClose={() => setPermModalOpen(false)}
        title={pendingAllowDeletion ? 'Enable Dataset Deletion?' : 'Disable Dataset Deletion?'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {pendingAllowDeletion
              ? 'Enabling dataset deletion allows you to permanently remove uploaded datasets along with any dependent dashboards and reports.'
              : 'Disabling dataset deletion blocks all delete actions across the UI and backend API until you explicitly re-enable this permission.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPermModalOpen(false)} disabled={permBusy}>
              Cancel
            </Button>
            <Button onClick={() => void confirmPermissionChange()} disabled={permBusy}>
              {permBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              Confirm Change
            </Button>
          </div>
        </div>
      </Modal>

      {/* Dataset Deletion Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Confirm Dataset Deletion"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-negative)]" />
              <div className="space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">
                  Delete “{deleteTarget.name}” ({deleteTarget.file_format.toUpperCase()},{' '}
                  {deleteTarget.row_count.toLocaleString()} rows)?
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  This action permanently deletes the stored dataset file and cannot be undone.
                </p>
              </div>
            </div>

            {loadingDependents ? (
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Checking dependent dashboards and reports...
              </div>
            ) : (
              dependents && (
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-secondary)] space-y-1.5">
                  <p className="font-semibold text-[var(--text-primary)]">Dependent records affected:</p>
                  <p>
                    • {dependents.dependent_dashboards.length} dashboard(s)
                    {dependents.dependent_dashboards.length > 0
                      ? `: ${dependents.dependent_dashboards.map((d) => d.title).join(', ')}`
                      : ''}
                  </p>
                  <p>
                    • {dependents.dependent_reports.length} exported report(s)
                    {dependents.dependent_reports.length > 0
                      ? `: ${dependents.dependent_reports.map((r) => `${r.title} (${r.export_format.toUpperCase()})`).join(', ')}`
                      : ''}
                  </p>
                </div>
              )
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => void confirmDeleteDataset()} disabled={deleting}>
                {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                Delete Dataset Permanently
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Inline Dataset Preview Modal */}
      <Modal
        open={Boolean(previewDataset)}
        onClose={() => setPreviewDataset(null)}
        title={previewDataset ? `Preview: ${previewDataset.name}` : 'Dataset Preview'}
      >
        {previewDataset && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span>
                {previewDataset.row_count.toLocaleString()} rows • {previewDataset.column_count} columns •{' '}
                {previewDataset.file_format.toUpperCase()}
              </span>
              <Link
                to={`/upload?datasetId=${previewDataset.id}`}
                className="font-medium text-[var(--accent-primary)] hover:underline"
              >
                Open in Data Hub
              </Link>
            </div>

            {previewQ.isLoading ? (
              <div className="flex items-center justify-center py-8 text-xs text-[var(--text-muted)]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading records...
              </div>
            ) : previewQ.isError ? (
              <p role="alert" className="text-xs text-[var(--status-negative)]">
                Unable to load dataset preview.
              </p>
            ) : previewQ.data ? (
              <>
                <div className="max-h-72 overflow-auto rounded-lg border border-[var(--border-subtle)]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]">
                      <tr>
                        {previewQ.data.columns.map((c) => (
                          <th key={c} className="whitespace-nowrap px-3 py-2 font-semibold">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {previewQ.data.rows.map((row, idx) => (
                        <tr key={idx}>
                          {previewQ.data!.columns.map((c) => (
                            <td key={c} className="whitespace-nowrap px-3 py-1.5 tabular-nums">
                              {row[c] === null || row[c] === undefined ? '—' : String(row[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="tabular-nums text-[var(--text-muted)]">
                    Page {previewQ.data.page} of {previewQ.data.total_pages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={previewPage <= 1}
                      onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={previewPage >= previewQ.data.total_pages}
                      onClick={() => setPreviewPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}
      </Modal>
    </div>
  );
}
