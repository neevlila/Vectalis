import { isSupabaseConfigured } from '@/services/supabaseConfig';
import {
  getStoredRefreshToken,
  getStoredToken,
  setStoredRefreshToken,
  setStoredToken,
} from '@/services/tokenStorage';
import type {
  AskAIResponse,
  AuthResponse,
  ComputedDashboardPayload,
  DashboardFilterSpec,
  DashboardSpec,
  DashboardWithDataResponse,
  DatasetMetadata,
  JobRecord,
  SystemCapabilities,
  TelemetrySummary,
} from '@/types/api';

const rawEnvBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
const BASE_URL =
  rawEnvBase && !rawEnvBase.includes('onrender.com') && !rawEnvBase.includes('localhost:8000')
    ? rawEnvBase
    : '';

export { getStoredToken, setStoredRefreshToken, setStoredToken };

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function loadDataStore() {
  return import('@/services/dataStore');
}

const CAPABILITIES_CACHE_TTL_MS = 5 * 60 * 1000;
let capabilitiesCache: { value: SystemCapabilities; expiresAt: number } | null = null;
let capabilitiesInFlight: Promise<SystemCapabilities> | null = null;

function buildCapabilitiesFallback(): SystemCapabilities {
  return {
    ai_primary_provider: 'gemini',
    ai_fallback_provider: 'nvidia_bolt',
    ai_fallback_enabled: false,
    gemini_enabled: false,
    gemini_model: 'deterministic_fallback',
    nvidia_rerank_enabled: false,
    google_oauth_enabled: false,
    storage_mode: isSupabaseConfigured ? 'supabase' : 'local_browser_idb',
    worker_enabled: false,
    max_upload_size_mb: 10,
    max_dataset_rows: 100000,
  };
}

let pendingRefresh: Promise<string | null> | null = null;

async function tryRefreshSession(): Promise<string | null> {
  const refresh = getStoredRefreshToken();
  if (!refresh) return null;
  if (!pendingRefresh) {
    pendingRefresh = (async () => {
      try {
        const { dataStore } = await loadDataStore();
        const res = await dataStore.refreshSession(refresh);
        if (res.access_token) {
          setStoredToken(res.access_token);
          if (res.refresh_token) setStoredRefreshToken(res.refresh_token);
          return res.access_token;
        }
        return null;
      } catch {
        setStoredToken(null);
        setStoredRefreshToken(null);
        return null;
      } finally {
        pendingRefresh = null;
      }
    })();
  }
  return pendingRefresh;
}

async function withSession<T>(
  fn: (token: string, ds: Awaited<ReturnType<typeof loadDataStore>>['dataStore']) => Promise<T>
): Promise<T> {
  const token = getStoredToken();
  if (!token) {
    throw new ApiError(401, 'Authentication session required.');
  }
  const { dataStore, DataStoreError } = await loadDataStore();
  try {
    return await fn(token, dataStore);
  } catch (err) {
    if (err instanceof DataStoreError && err.status === 401) {
      const refreshed = await tryRefreshSession();
      if (refreshed) {
        return fn(refreshed, dataStore).catch((retryErr) => {
          if (retryErr instanceof DataStoreError) {
            throw new ApiError(retryErr.status, retryErr.message);
          }
          throw retryErr;
        });
      }
    }
    if (err instanceof DataStoreError) {
      throw new ApiError(err.status, err.message);
    }
    throw err;
  }
}

async function withDataStore<T>(
  fn: (ds: Awaited<ReturnType<typeof loadDataStore>>['dataStore']) => Promise<T>
): Promise<T> {
  const { dataStore, DataStoreError } = await loadDataStore();
  try {
    return await fn(dataStore);
  } catch (err) {
    if (err instanceof DataStoreError) {
      throw new ApiError(err.status, err.message);
    }
    throw err;
  }
}

async function serverlessRequest<T>(path: string, init: RequestInit = {}, allowRetry = true): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  if (res.status === 401 && allowRetry) {
    const newToken = await tryRefreshSession();
    if (newToken) {
      return serverlessRequest<T>(path, init, false);
    }
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    const retryAfter = res.headers.get('Retry-After');
    const detail =
      data && typeof data === 'object' && 'detail' in data
        ? String((data as { detail: unknown }).detail)
        : `Request failed (${res.status})`;
    const msg =
      res.status === 429 && retryAfter && !detail.includes(retryAfter)
        ? `${detail} (Retry in ${retryAfter}s)`
        : detail;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

function buildLocalFallbackSpec(
  prompt: string,
  ds: DatasetMetadata
): DashboardSpec {
  const numCols = ds.columns.filter((c) => c.semantic_type === 'numeric');
  const catCols = ds.columns.filter((c) => c.semantic_type === 'categorical');
  const dateCol = ds.columns.find((c) => c.semantic_type === 'datetime')?.name || null;
  const primaryNum = numCols[0]?.name || null;

  const kpis = numCols.slice(0, 4).map((c, idx) => ({
    id: `kpi_${idx + 1}`,
    title: `Total ${c.name.replace(/_/g, ' ')}`,
    column: c.name,
    aggregation: 'sum' as const,
    format: /(rev|sales|profit|cost|price|amount)/i.test(c.name)
      ? ('currency' as const)
      : ('number' as const),
    comparison_date_column: dateCol,
  }));

  const charts: DashboardSpec['charts'] = [];
  if (dateCol && primaryNum) {
    charts.push({
      id: 'chart_trend',
      title: `${primaryNum} Trend`,
      chart_type: 'line',
      x_column: dateCol,
      y_column: primaryNum,
      aggregation: 'sum',
      time_grain: 'month',
      sort_by: 'label',
      sort_order: 'asc',
      limit: 24,
      width: 2,
    });
  }
  if (catCols[0]) {
    charts.push({
      id: 'chart_cat',
      title: `${primaryNum || 'Count'} by ${catCols[0].name}`,
      chart_type: 'bar',
      x_column: catCols[0].name,
      y_column: primaryNum,
      aggregation: primaryNum ? 'sum' : 'count',
      sort_by: 'value',
      sort_order: 'desc',
      limit: 10,
      width: 1,
    });
  }
  charts.push({
    id: 'chart_table',
    title: 'Detailed Records',
    chart_type: 'table',
    x_column: catCols[0]?.name || ds.columns[0]?.name || 'record',
    y_column: primaryNum,
    aggregation: 'sum',
    sort_by: 'value',
    sort_order: 'desc',
    limit: 25,
    width: 2,
  });

  return {
    title: prompt.length > 60 ? 'Executive Overview' : prompt,
    description: 'Dashboard built from browser analytics computation.',
    date_column: dateCol,
    filter_columns: catCols.slice(0, 3).map((c) => c.name),
    kpis,
    charts,
    active_filters: [],
  };
}

export const api = {
  // System (Vercel serverless capabilities with deduplication, bounded TTL cache, and offline fallback)
  getCapabilities: async (): Promise<SystemCapabilities> => {
    const canUseCache = import.meta.env.MODE !== 'test';
    if (canUseCache && capabilitiesCache && Date.now() < capabilitiesCache.expiresAt) {
      return capabilitiesCache.value;
    }
    if (capabilitiesInFlight) {
      return capabilitiesInFlight;
    }
    capabilitiesInFlight = (async () => {
      try {
        const res = await serverlessRequest<SystemCapabilities>('/api/v1/system/capabilities');
        if (canUseCache) {
          capabilitiesCache = { value: res, expiresAt: Date.now() + CAPABILITIES_CACHE_TTL_MS };
        }
        return res;
      } catch {
        return buildCapabilitiesFallback();
      } finally {
        capabilitiesInFlight = null;
      }
    })();
    return capabilitiesInFlight;
  },

  // Auth (Direct Supabase Auth + Vercel OAuth routes)
  signup: (email: string, password: string, full_name: string): Promise<AuthResponse> =>
    withDataStore((ds) => ds.signup(email, password, full_name)),

  login: (email: string, password: string): Promise<AuthResponse> =>
    withDataStore((ds) => ds.login(email, password)),

  getGoogleAuthUrl: () =>
    serverlessRequest<{ auth_url: string }>(
      `/api/v1/auth/google/login?frontend_origin=${encodeURIComponent(window.location.origin)}`
    ),

  exchangeSupabaseOAuth: (access_token: string) =>
    serverlessRequest<AuthResponse>('/api/v1/auth/oauth/supabase', {
      method: 'POST',
      body: JSON.stringify({ access_token }),
    }),

  requestPasswordReset: (email: string) =>
    withDataStore((ds) => ds.requestPasswordReset(email)),

  verifyRecoverySession: (params: {
    accessToken?: string | null;
    refreshToken?: string | null;
    tokenHash?: string | null;
    code?: string | null;
  }) => withDataStore((ds) => ds.verifyRecoverySession(params)),

  updateRecoveredPassword: (
    accessToken: string,
    refreshToken: string | undefined,
    newPassword: string
  ) => withDataStore((ds) => ds.updateRecoveredPassword(accessToken, refreshToken, newPassword)),

  logout: async () => ({ status: 'logged_out' }),

  getMe: () => withSession((token, ds) => ds.getMe(token)),

  updateMe: (payload: {
    full_name?: string;
    theme?: 'dark' | 'light';
    allow_dataset_deletion?: boolean;
  }) => withSession((token, ds) => ds.updateMe(token, payload)),

  // Datasets (Web Worker + Direct Supabase Storage/DB)
  listDatasets: (search = '', sort = 'newest', _signal?: AbortSignal) =>
    withSession((token, ds) => ds.listDatasets(token, search, sort)),

  uploadDataset: (
    file: File,
    name?: string,
    onProgress?: (pct: number) => void,
    onStage?: (stage: string) => void
  ) =>
    withSession((token, ds) => ds.uploadDataset(token, file, name, onProgress, onStage)),

  startUploadJob: async (
    file: File,
    name?: string,
    onProgress?: (pct: number) => void
  ): Promise<JobRecord> => {
    const created = await api.uploadDataset(file, name, onProgress);
    return {
      id: `local_${created.id}`,
      user_id: created.user_id,
      job_type: 'dataset_import',
      status: 'completed',
      progress: 100,
      stage_id: 'completed',
      stage_label: 'Dataset ready',
      related_dataset_id: created.id,
      result_metadata: {},
      created_at: created.created_at,
    };
  },

  getDataset: (id: string, _signal?: AbortSignal) =>
    withSession((token, ds) => ds.getDataset(token, id)),

  previewDataset: (id: string, page = 1, pageSize = 25, signal?: AbortSignal) =>
    withSession((token, ds) => ds.previewDataset(token, id, page, pageSize, signal)),

  cleanDataset: (id: string, action: string, column?: string | null) =>
    withSession((token, ds) => ds.cleanDataset(token, id, action, column)),

  getDatasetInsights: (id: string) =>
    withSession((token, ds) => ds.getDatasetInsights(token, id)),

  getDatasetDependents: (id: string) =>
    withSession((token, ds) => ds.getDatasetDependents(token, id)),

  deleteDataset: (id: string) =>
    withSession((token, ds) => ds.deleteDataset(token, id)),

  // Dashboards (Vercel AI Planning + Browser DuckDB-WASM Compute + Direct Supabase Persistence)
  listDashboards: (search = '', _signal?: AbortSignal) =>
    withSession((token, ds) => ds.listDashboards(token, search)),

  generateDashboard: async (
    dataset_id: string,
    prompt: string
  ): Promise<DashboardWithDataResponse> =>
    withSession(async (token, dsStore) => {
      const ds = await dsStore.getDataset(token, dataset_id);
      let planned: { spec: DashboardSpec; ai_mode: string };
      try {
        planned = await serverlessRequest<{ spec: DashboardSpec; ai_mode: string }>(
          '/api/v1/ai/dashboard',
          {
            method: 'POST',
            body: JSON.stringify({
              dataset_id,
              prompt,
              columns: ds.columns,
              quality: ds.quality,
            }),
          }
        );
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 429 || err.status === 400)) {
          throw err;
        }
        planned = {
          spec: buildLocalFallbackSpec(prompt, ds),
          ai_mode: 'deterministic_fallback',
        };
      }
      return dsStore.saveGeneratedDashboard(token, dataset_id, planned.spec, planned.ai_mode);
    }),

  startGenerateDashboardJob: async (
    dataset_id: string,
    prompt: string
  ): Promise<JobRecord> => {
    const created = await api.generateDashboard(dataset_id, prompt);
    return {
      id: `local_${created.dashboard.id}`,
      user_id: created.dashboard.user_id,
      job_type: 'dashboard_generate',
      status: 'completed',
      progress: 100,
      stage_id: 'completed',
      stage_label: 'Dashboard ready',
      related_dataset_id: dataset_id,
      related_dashboard_id: created.dashboard.id,
      result_metadata: {},
      created_at: created.dashboard.created_at,
    };
  },

  getDashboard: (id: string, signal?: AbortSignal) =>
    withSession((token, ds) => ds.getDashboard(token, id, signal)),

  queryDashboard: (
    id: string,
    filters: DashboardFilterSpec[],
    date_from?: string | null,
    date_to?: string | null,
    signal?: AbortSignal
  ) =>
    withSession((token, ds) =>
      ds.queryDashboard(token, id, filters, date_from, date_to, signal)
    ),

  updateDashboard: (
    id: string,
    payload: { title?: string; description?: string; spec?: DashboardSpec; change_summary?: string }
  ) => withSession((token, ds) => ds.updateDashboard(token, id, payload)),

  duplicateDashboard: (id: string) =>
    withSession((token, ds) => ds.duplicateDashboard(token, id)),

  listDashboardVersions: (id: string) =>
    withSession((token, ds) => ds.listDashboardVersions(token, id)),

  deleteDashboard: (id: string) =>
    withSession((token, ds) => ds.deleteDashboard(token, id)),

  // AI (Vercel Serverless AI + Supabase Conversation History)
  getTelemetry: () => serverlessRequest<TelemetrySummary>('/api/v1/ai/telemetry'),

  getConversation: (dashboardId: string) =>
    withSession((token, ds) => ds.getConversation(token, dashboardId)),

  askAI: (dashboard_id: string, question: string): Promise<AskAIResponse> =>
    withSession(async (token, dsStore) => {
      const [{ dashboard, data }, history] = await Promise.all([
        dsStore.getDashboard(token, dashboard_id),
        dsStore.getConversation(token, dashboard_id),
      ]);
      const [dsMeta, insights] = await Promise.all([
        dsStore.getDataset(token, dashboard.dataset_id),
        dsStore.getDatasetInsights(token, dashboard.dataset_id),
      ]);

      let aiResult: Omit<AskAIResponse, 'messages' | 'updated_data'>;
      try {
        const res = await serverlessRequest<{
          answer: string;
          intent: 'qa' | 'modify_dashboard';
          updated_spec?: DashboardSpec | null;
          supporting_facts: string[];
          ai_provider: string;
          embedded_by_nvidia?: boolean;
          reranked_by_nvidia: boolean;
        }>('/api/v1/ai/ask', {
          method: 'POST',
          body: JSON.stringify({
            dashboard_id,
            question,
            columns: dsMeta.columns.map((c) => ({
              name: c.name,
              dtype: c.dtype,
              semantic_type: c.semantic_type,
            })),
            current_spec: dashboard.spec,
            payload: data,
            insights,
            history: history.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          }),
        });
        aiResult = {
          answer: res.answer,
          intent: res.intent,
          dashboard_updated: res.intent === 'modify_dashboard' && Boolean(res.updated_spec),
          updated_spec: res.updated_spec ?? null,
          supporting_facts: res.supporting_facts || [],
          ai_provider: res.ai_provider || 'gemini',
          embedded_by_nvidia: res.embedded_by_nvidia,
          reranked_by_nvidia: res.reranked_by_nvidia,
        };
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 429 || err.status === 400)) {
          throw err;
        }
        aiResult = {
          answer: `Based on computed dashboard metrics:\n${data.executive_summary}`,
          intent: 'qa',
          dashboard_updated: false,
          updated_spec: null,
          supporting_facts: insights.key_findings.slice(0, 3),
          ai_provider: 'deterministic_fallback',
          embedded_by_nvidia: false,
          reranked_by_nvidia: false,
        };
      }

      return dsStore.persistConversationAndApplyAiResult({
        token,
        dashboardId: dashboard_id,
        question,
        aiResult,
      });
    }),

  // Reports (Browser-side lazy jsPDF / ExcelJS / CSV + Direct Supabase Storage)
  listReports: (_signal?: AbortSignal) =>
    withSession((token, ds) => ds.listReports(token)),

  exportReport: (dashboard_id: string, export_format: 'pdf' | 'xlsx' | 'csv', title?: string) =>
    withSession((token, ds) => ds.exportReport(token, dashboard_id, export_format, title)),

  startExportReportJob: async (
    dashboard_id: string,
    export_format: 'pdf' | 'xlsx' | 'csv',
    title?: string
  ): Promise<JobRecord> => {
    const created = await api.exportReport(dashboard_id, export_format, title);
    return {
      id: `local_${created.id}`,
      user_id: created.user_id,
      job_type: 'report_export',
      status: 'completed',
      progress: 100,
      stage_id: 'completed',
      stage_label: 'Report exported',
      related_report_id: created.id,
      related_dashboard_id: dashboard_id,
      result_metadata: { title: created.title },
      created_at: created.created_at,
    };
  },

  downloadReportBlob: (reportId: string, filename: string) =>
    withSession((token, ds) => ds.downloadReportBlob(token, reportId, filename)),

  getJob: async (jobId: string, _signal?: AbortSignal): Promise<JobRecord> => ({
    id: jobId,
    user_id: 'browser-worker',
    job_type: 'dataset_import',
    status: 'completed',
    progress: 100,
    stage_id: 'completed',
    stage_label: 'Completed in browser worker',
    result_metadata: {},
    created_at: new Date().toISOString(),
  }),

  deleteReport: (id: string) =>
    withSession((token, ds) => ds.deleteReport(token, id)),
};

export type { ComputedDashboardPayload };
