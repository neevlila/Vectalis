import type {
  AskAIResponse,
  AIMessageRecord,
  AuthResponse,
  ComputedDashboardPayload,
  DashboardFilterSpec,
  DashboardRecord,
  DashboardSpec,
  DashboardVersionRecord,
  DashboardWithDataResponse,
  DatasetDependentsResponse,
  DatasetInsightsResponse,
  DatasetMetadata,
  DatasetPreviewResponse,
  JobRecord,
  ReportRecord,
  SystemCapabilities,
  TelemetrySummary,
  UserProfile,
} from '@/types/api';

const BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const TOKEN_STORAGE_KEY = 'nexus_bi_token';
const REFRESH_TOKEN_STORAGE_KEY = 'nexus_bi_refresh_token';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
}

export function setStoredRefreshToken(token: string | null): void {
  if (token) {
    localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  }
}

let pendingRefresh: Promise<string | null> | null = null;

async function tryRefreshSession(): Promise<string | null> {
  const refresh = getStoredRefreshToken();
  if (!refresh) return null;
  if (!pendingRefresh) {
    pendingRefresh = (async () => {
      try {
        const res = await fetch(`${BASE_URL}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: refresh }),
        });
        if (!res.ok) {
          setStoredToken(null);
          setStoredRefreshToken(null);
          return null;
        }
        const data = (await res.json()) as AuthResponse;
        if (data.access_token) {
          setStoredToken(data.access_token);
          if (data.refresh_token) setStoredRefreshToken(data.refresh_token);
          return data.access_token;
        }
        return null;
      } catch {
        return null;
      } finally {
        pendingRefresh = null;
      }
    })();
  }
  return pendingRefresh;
}

async function request<T>(path: string, init: RequestInit = {}, allowRetry = true): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  if (
    res.status === 401 &&
    allowRetry &&
    !path.startsWith('/api/v1/auth/login') &&
    !path.startsWith('/api/v1/auth/signup') &&
    !path.startsWith('/api/v1/auth/refresh')
  ) {
    const newToken = await tryRefreshSession();
    if (newToken) {
      return request<T>(path, init, false);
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

export const api = {
  // System
  getCapabilities: () => request<SystemCapabilities>('/api/v1/system/capabilities'),

  // Auth
  signup: (email: string, password: string, full_name: string) =>
    request<AuthResponse>('/api/v1/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, full_name }),
    }),
  login: (email: string, password: string) =>
    request<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  getGoogleAuthUrl: () =>
    request<{ auth_url: string }>(
      `/api/v1/auth/google/login?frontend_origin=${encodeURIComponent(window.location.origin)}`
    ),
  exchangeSupabaseOAuth: (access_token: string) =>
    request<AuthResponse>('/api/v1/auth/oauth/supabase', {
      method: 'POST',
      body: JSON.stringify({ access_token }),
    }),
  logout: () => request<{ status: string }>('/api/v1/auth/logout', { method: 'POST' }),
  getMe: () => request<UserProfile>('/api/v1/auth/me'),
  updateMe: (payload: { full_name?: string; theme?: 'dark' | 'light'; allow_dataset_deletion?: boolean }) =>
    request<UserProfile>('/api/v1/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Datasets
  listDatasets: (search = '', sort = 'newest', signal?: AbortSignal) =>
    request<DatasetMetadata[]>(
      `/api/v1/datasets?search=${encodeURIComponent(search)}&sort=${encodeURIComponent(sort)}`,
      { signal }
    ),
  uploadDataset: (file: File, name?: string, onProgress?: (pct: number) => void) =>
    new Promise<DatasetMetadata>((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      if (name) form.append('name', name);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE_URL}/api/v1/datasets/upload`);
      const token = getStoredToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && onProgress) {
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as DatasetMetadata);
          } else {
            reject(new ApiError(xhr.status, parsed.detail || 'Upload failed'));
          }
        } catch {
          reject(new ApiError(xhr.status, 'Upload failed'));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, 'Network error while uploading dataset'));
      xhr.send(form);
    }),
  startUploadJob: (file: File, name?: string, onProgress?: (pct: number) => void) =>
    new Promise<JobRecord>((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      if (name) form.append('name', name);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE_URL}/api/v1/datasets/upload?async_job=true`);
      const token = getStoredToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && onProgress) {
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as JobRecord);
          } else {
            reject(new ApiError(xhr.status, parsed.detail || 'Upload failed'));
          }
        } catch {
          reject(new ApiError(xhr.status, 'Upload failed'));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, 'Network error while uploading dataset'));
      xhr.send(form);
    }),
  getDataset: (id: string, signal?: AbortSignal) =>
    request<DatasetMetadata>(`/api/v1/datasets/${id}`, { signal }),
  previewDataset: (id: string, page = 1, pageSize = 25, signal?: AbortSignal) =>
    request<DatasetPreviewResponse>(`/api/v1/datasets/${id}/preview?page=${page}&page_size=${pageSize}`, { signal }),
  cleanDataset: (id: string, action: string, column?: string | null) =>
    request<DatasetMetadata>(`/api/v1/datasets/${id}/clean`, {
      method: 'POST',
      body: JSON.stringify({ action, column: column ?? null }),
    }),
  getDatasetInsights: (id: string) =>
    request<DatasetInsightsResponse>(`/api/v1/datasets/${id}/insights`, { method: 'POST' }),
  getDatasetDependents: (id: string) =>
    request<DatasetDependentsResponse>(`/api/v1/datasets/${id}/dependents`),
  deleteDataset: (id: string) =>
    request<void>(`/api/v1/datasets/${id}`, { method: 'DELETE' }),

  // Dashboards
  listDashboards: (search = '', signal?: AbortSignal) =>
    request<DashboardRecord[]>(`/api/v1/dashboards?search=${encodeURIComponent(search)}`, { signal }),
  generateDashboard: (dataset_id: string, prompt: string) =>
    request<DashboardWithDataResponse>('/api/v1/dashboards/generate', {
      method: 'POST',
      body: JSON.stringify({ dataset_id, prompt }),
    }),
  startGenerateDashboardJob: (dataset_id: string, prompt: string) =>
    request<JobRecord>('/api/v1/dashboards/generate?async_job=true', {
      method: 'POST',
      body: JSON.stringify({ dataset_id, prompt }),
    }),
  getDashboard: (id: string, signal?: AbortSignal) =>
    request<DashboardWithDataResponse>(`/api/v1/dashboards/${id}`, { signal }),
  queryDashboard: (
    id: string,
    filters: DashboardFilterSpec[],
    date_from?: string | null,
    date_to?: string | null,
    signal?: AbortSignal
  ) =>
    request<DashboardWithDataResponse>(`/api/v1/dashboards/${id}/query`, {
      method: 'POST',
      body: JSON.stringify({ filters, date_from: date_from || null, date_to: date_to || null }),
      signal,
    }),
  updateDashboard: (
    id: string,
    payload: { title?: string; description?: string; spec?: DashboardSpec; change_summary?: string }
  ) =>
    request<DashboardWithDataResponse>(`/api/v1/dashboards/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  duplicateDashboard: (id: string) =>
    request<DashboardWithDataResponse>(`/api/v1/dashboards/${id}/duplicate`, { method: 'POST' }),
  listDashboardVersions: (id: string) =>
    request<DashboardVersionRecord[]>(`/api/v1/dashboards/${id}/versions`),
  deleteDashboard: (id: string) =>
    request<void>(`/api/v1/dashboards/${id}`, { method: 'DELETE' }),

  // AI
  getTelemetry: () => request<TelemetrySummary>('/api/v1/ai/telemetry'),
  getConversation: (dashboardId: string) =>
    request<AIMessageRecord[]>(`/api/v1/ai/conversations/${dashboardId}`),
  askAI: (dashboard_id: string, question: string) =>
    request<AskAIResponse>('/api/v1/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ dashboard_id, question }),
    }),

  // Reports
  listReports: (signal?: AbortSignal) => request<ReportRecord[]>('/api/v1/reports', { signal }),
  exportReport: (dashboard_id: string, export_format: 'pdf' | 'xlsx' | 'csv', title?: string) =>
    request<ReportRecord>('/api/v1/reports/export', {
      method: 'POST',
      body: JSON.stringify({ dashboard_id, export_format, title }),
    }),
  startExportReportJob: (dashboard_id: string, export_format: 'pdf' | 'xlsx' | 'csv', title?: string) =>
    request<JobRecord>('/api/v1/reports/export?async_job=true', {
      method: 'POST',
      body: JSON.stringify({ dashboard_id, export_format, title }),
    }),
  // Background Jobs
  getJob: (jobId: string, signal?: AbortSignal) =>
    request<JobRecord>(`/api/v1/jobs/${jobId}`, { signal }),
  listJobs: (limit = 20) =>
    request<JobRecord[]>(`/api/v1/jobs?limit=${limit}`),
  cancelJob: (jobId: string) =>
    request<JobRecord>(`/api/v1/jobs/${jobId}/cancel`, { method: 'POST' }),
  downloadReportBlob: async (reportId: string, filename: string) => {
    const token = getStoredToken();
    const res = await fetch(`${BASE_URL}/api/v1/reports/${reportId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, 'Failed to download report');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  deleteReport: (id: string) =>
    request<void>(`/api/v1/reports/${id}`, { method: 'DELETE' }),
};

export type { ComputedDashboardPayload };
