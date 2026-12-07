import { validateDashboardSpec } from '@/engines/specValidator';
import {
  DEFAULT_MAX_DATASET_ROWS,
  DEFAULT_MAX_UPLOAD_MB,
} from '@/engines/constants';
import {
  deleteCachedBytes,
  getCachedBytes,
  getRecordStore,
  putCachedBytes,
  setRecordStore,
} from '@/services/localBlobCache';
import { isSupabaseConfigured } from '@/services/supabaseConfig';
import type {
  AIMessageRecord,
  AskAIResponse,
  AuthResponse,
  CleaningEvent,
  ColumnProfile,
  DashboardFilterSpec,
  DashboardRecord,
  DashboardSpec,
  DashboardVersionRecord,
  DashboardWithDataResponse,
  DatasetDependentsResponse,
  DatasetInsightsResponse,
  DatasetMetadata,
  DatasetPreviewResponse,
  DatasetQuality,
  ReportRecord,
  UserProfile,
} from '@/types/api';
import { analyticsWorker } from '@/workers/analyticsWorkerClient';

const DATASETS_BUCKET = 'nexus-datasets';

async function loadSupabase(accessToken?: string | null) {
  const { getSupabaseClient } = await import('@/services/supabaseClient');
  return getSupabaseClient(accessToken);
}
const REPORTS_BUCKET = 'nexus-reports';
const STANDALONE_USER_ID = 'local-standalone-user';

const datasetStoragePathCache = new Map<string, string>();
const reportStoragePathCache = new Map<string, string>();

interface StandaloneDbState {
  profile: UserProfile;
  datasets: (DatasetMetadata & { storage_path: string })[];
  dashboards: DashboardRecord[];
  versions: DashboardVersionRecord[];
  conversations: Record<string, AIMessageRecord[]>;
  reports: (ReportRecord & { storage_path: string })[];
}

function nowIso(): string {
  return new Date().toISOString();
}

function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'dataset').slice(0, 100);
}

function workingStoragePath(rawPath: string): string {
  const idx = rawPath.lastIndexOf('/');
  const parent = idx >= 0 ? rawPath.slice(0, idx) : rawPath;
  return `${parent}/working.parquet`;
}

async function loadStandaloneDb(): Promise<StandaloneDbState> {
  return getRecordStore<StandaloneDbState>('standalone_db', {
    profile: {
      id: STANDALONE_USER_ID,
      email: 'analyst@vectalis.local',
      full_name: 'VECTALIS Analyst',
      avatar_url: '',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: nowIso(),
    },
    datasets: [],
    dashboards: [],
    versions: [],
    conversations: {},
    reports: [],
  });
}

async function saveStandaloneDb(state: StandaloneDbState): Promise<void> {
  await setRecordStore('standalone_db', state);
}

function mapDatasetRow(r: Record<string, unknown>): DatasetMetadata {
  const meta: DatasetMetadata = {
    id: String(r.id),
    user_id: String(r.user_id),
    name: String(r.name),
    original_filename: String(r.original_filename),
    file_format: r.file_format as 'csv' | 'xlsx' | 'json',
    file_size_bytes: Number(r.file_size_bytes || 0),
    row_count: Number(r.row_count || 0),
    column_count: Number(r.column_count || 0),
    columns: (r.columns_json as ColumnProfile[]) || (r.columns as ColumnProfile[]) || [],
    quality: (r.quality_json as DatasetQuality) || (r.quality as DatasetQuality) || {
      completeness_score: 100,
      total_missing_cells: 0,
      duplicate_rows: 0,
      numeric_columns: 0,
      categorical_columns: 0,
      datetime_columns: 0,
      boolean_columns: 0,
      warnings: [],
      suggestions: [],
    },
    cleaning_history: (r.cleaning_history_json as CleaningEvent[]) || (r.cleaning_history as CleaningEvent[]) || [],
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
  if (typeof r.storage_path === 'string' && r.storage_path) {
    datasetStoragePathCache.set(meta.id, r.storage_path);
  }
  return meta;
}

function mapDashboardRow(r: Record<string, unknown>): DashboardRecord {
  return {
    id: String(r.id),
    user_id: String(r.user_id),
    dataset_id: String(r.dataset_id),
    title: String(r.title),
    description: String(r.description || ''),
    spec: r.spec_json as DashboardSpec,
    current_version: Number(r.current_version || 1),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function mapReportRow(r: Record<string, unknown>): ReportRecord {
  const rep: ReportRecord = {
    id: String(r.id),
    user_id: String(r.user_id),
    dashboard_id: String(r.dashboard_id),
    title: String(r.title),
    export_format: r.export_format as 'pdf' | 'xlsx' | 'csv',
    file_size_bytes: Number(r.file_size_bytes || 0),
    status: (r.status as ReportRecord['status']) || 'completed',
    summary_text: String(r.summary_text || ''),
    created_at: String(r.created_at),
  };
  if (typeof r.storage_path === 'string' && r.storage_path) {
    reportStoragePathCache.set(rep.id, r.storage_path);
  }
  return rep;
}

export class DataStoreError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'DataStoreError';
  }
}

export const dataStore = {
  // ── Direct Supabase Auth & Profile Operations ──────────────────────────────
  async signup(email: string, password: string, fullName: string): Promise<AuthResponse> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      db.profile = { ...db.profile, email: cleanEmail, full_name: cleanName };
      await saveStandaloneDb(db);
      return { access_token: 'local-standalone-token', token_type: 'bearer', user: db.profile };
    }
    const sb = await loadSupabase();
    const { data, error } = await sb.auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { full_name: cleanName } },
    });
    if (error) {
      const msg = error.message || 'Unable to complete signup.';
      const lower = msg.toLowerCase();
      if (lower.includes('already registered') || lower.includes('already exists')) {
        throw new DataStoreError(409, 'An account with this email already exists.');
      }
      if (lower.includes('rate limit')) {
        throw new DataStoreError(429, 'Too many signup attempts. Please wait a moment and try again.');
      }
      throw new DataStoreError(400, msg);
    }
    if (!data.user) throw new DataStoreError(400, 'Unable to complete Supabase signup.');
    if (!data.session) {
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new DataStoreError(409, 'An account with this email already exists. Try signing in instead.');
      }
      return {
        access_token: '',
        token_type: 'bearer',
        requires_email_confirmation: true,
        message: 'Account created. Please check your email to confirm your address before signing in.',
        user: {
          id: data.user.id,
          email: cleanEmail,
          full_name: cleanName,
          avatar_url: '',
          theme: 'dark',
          allow_dataset_deletion: true,
          created_at: nowIso(),
        },
      };
    }
    const profile = await this.ensureProfile(
      data.session.access_token,
      data.user.id,
      cleanEmail,
      cleanName
    );
    return {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      token_type: 'bearer',
      user: profile,
    };
  },

  async login(email: string, password: string): Promise<AuthResponse> {
    const cleanEmail = email.trim().toLowerCase();
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      db.profile = { ...db.profile, email: cleanEmail };
      await saveStandaloneDb(db);
      return { access_token: 'local-standalone-token', token_type: 'bearer', user: db.profile };
    }
    const sb = await loadSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email: cleanEmail, password });
    if (error || !data.user || !data.session) {
      const msg = error?.message || '';
      if (msg.toLowerCase().includes('email not confirmed')) {
        throw new DataStoreError(403, 'Please confirm your email address via the verification link before signing in.');
      }
      throw new DataStoreError(401, 'Invalid email or password.');
    }
    const meta = (data.user.user_metadata || {}) as Record<string, unknown>;
    const profile = await this.ensureProfile(
      data.session.access_token,
      data.user.id,
      cleanEmail,
      String(meta.full_name || meta.name || ''),
      String(meta.avatar_url || meta.picture || '')
    );
    return {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      token_type: 'bearer',
      user: profile,
    };
  },

  async refreshSession(refreshToken: string): Promise<AuthResponse> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      return { access_token: 'local-standalone-token', token_type: 'bearer', user: db.profile };
    }
    const sb = await loadSupabase();
    const { data, error } = await sb.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session || !data.user) {
      throw new DataStoreError(401, 'Session expired. Please sign in again.');
    }
    const profile = await this.getMe(data.session.access_token);
    return {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      token_type: 'bearer',
      user: profile,
    };
  },

  async requestPasswordReset(email: string): Promise<{ message: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new DataStoreError(400, 'Enter a valid email address.');
    }
    if (!isSupabaseConfigured) {
      return {
        message: 'Running in standalone local mode. Configure Supabase Auth to dispatch password reset emails.',
      };
    }
    const sb = await loadSupabase();
    const redirectTo =
      typeof window !== 'undefined' ? `${window.location.origin}/auth` : undefined;
    const { error } = await sb.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
    if (error) {
      throw new DataStoreError(400, error.message || 'Unable to send password reset email.');
    }
    return {
      message: `If an account exists for ${cleanEmail}, a password reset link has been sent to your inbox.`,
    };
  },

  async verifyRecoverySession(params: {
    accessToken?: string | null;
    refreshToken?: string | null;
    tokenHash?: string | null;
    code?: string | null;
  }): Promise<{ access_token: string; refresh_token?: string }> {
    const { accessToken, refreshToken, tokenHash, code } = params;
    if (!isSupabaseConfigured) {
      if (accessToken || tokenHash || code) {
        return { access_token: accessToken || 'local-recovery-token', refresh_token: refreshToken || undefined };
      }
      throw new DataStoreError(400, 'Invalid or expired password recovery link.');
    }
    const sb = await loadSupabase();
    if (tokenHash) {
      const { data, error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      if (error || !data.session) {
        throw new DataStoreError(401, error?.message || 'Password recovery link is invalid or has expired.');
      }
      return {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    }
    if (code) {
      const { data, error } = await sb.auth.exchangeCodeForSession(code);
      if (error || !data.session) {
        throw new DataStoreError(401, error?.message || 'Password recovery link is invalid or has expired.');
      }
      return {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    }
    if (accessToken && refreshToken) {
      const { data, error } = await sb.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (error || !data.session) {
        throw new DataStoreError(401, error?.message || 'Password recovery session is invalid or expired.');
      }
      return {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    }
    if (accessToken) {
      const { data, error } = await sb.auth.getUser(accessToken);
      if (error || !data.user) {
        throw new DataStoreError(401, error?.message || 'Password recovery link is invalid or has expired.');
      }
      return { access_token: accessToken, refresh_token: refreshToken || undefined };
    }
    throw new DataStoreError(400, 'No password recovery token found in the link.');
  },

  async updateRecoveredPassword(
    accessToken: string,
    refreshToken: string | undefined,
    newPassword: string
  ): Promise<void> {
    if (!newPassword || newPassword.length < 8) {
      throw new DataStoreError(400, 'New password must be at least 8 characters.');
    }
    if (!isSupabaseConfigured) {
      return;
    }
    const sb = await loadSupabase(accessToken);
    if (refreshToken) {
      await sb.auth.setSession({ access_token: accessToken, refresh_token: refreshToken }).catch(() => {});
    }
    const { error } = await sb.auth.updateUser({ password: newPassword });
    if (error) {
      throw new DataStoreError(400, error.message || 'Unable to update password. Please request a fresh recovery link.');
    }
    await sb.auth.signOut().catch(() => {});
  },

  async ensureProfile(
    token: string,
    userId: string,
    email: string,
    fullName = '',
    avatarUrl = ''
  ): Promise<UserProfile> {
    const sb = await loadSupabase(token);
    const { data: rows } = await sb.from('profiles').select('*').eq('id', userId).limit(1);
    if (rows && rows.length > 0) {
      const r = rows[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        email: String(r.email),
        full_name: String(r.full_name || ''),
        avatar_url: String(r.avatar_url || ''),
        theme: r.theme === 'light' ? 'light' : 'dark',
        allow_dataset_deletion: r.allow_dataset_deletion !== false,
        created_at: String(r.created_at),
      };
    }
    const payload = {
      id: userId,
      email: email.trim().toLowerCase(),
      full_name: fullName.trim(),
      avatar_url: avatarUrl.trim(),
      theme: 'dark',
      allow_dataset_deletion: true,
    };
    const { data: inserted } = await sb.from('profiles').upsert(payload).select('*').limit(1);
    const r = (inserted?.[0] || payload) as Record<string, unknown>;
    return {
      id: String(r.id || userId),
      email: String(r.email || email),
      full_name: String(r.full_name || fullName),
      avatar_url: String(r.avatar_url || avatarUrl),
      theme: r.theme === 'light' ? 'light' : 'dark',
      allow_dataset_deletion: r.allow_dataset_deletion !== false,
      created_at: String(r.created_at || nowIso()),
    };
  },

  async getMe(token: string): Promise<UserProfile> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      return db.profile;
    }
    const sb = await loadSupabase(token);
    const { data: authData, error } = await sb.auth.getUser(token);
    if (error || !authData.user) {
      throw new DataStoreError(401, 'Invalid or expired Supabase session.');
    }
    const meta = (authData.user.user_metadata || {}) as Record<string, unknown>;
    return this.ensureProfile(
      token,
      authData.user.id,
      String(authData.user.email || ''),
      String(meta.full_name || meta.name || ''),
      String(meta.avatar_url || meta.picture || '')
    );
  },

  async updateMe(
    token: string,
    payload: { full_name?: string; theme?: 'dark' | 'light'; allow_dataset_deletion?: boolean }
  ): Promise<UserProfile> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      db.profile = { ...db.profile, ...payload };
      await saveStandaloneDb(db);
      return db.profile;
    }
    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    const patch: Record<string, unknown> = { updated_at: nowIso() };
    if (payload.full_name !== undefined) patch.full_name = payload.full_name.trim();
    if (payload.theme !== undefined) patch.theme = payload.theme;
    if (payload.allow_dataset_deletion !== undefined) {
      patch.allow_dataset_deletion = Boolean(payload.allow_dataset_deletion);
    }
    const { data, error } = await sb
      .from('profiles')
      .update(patch)
      .eq('id', me.id)
      .select('*')
      .limit(1);
    if (error || !data?.[0]) {
      throw new DataStoreError(400, error?.message || 'Unable to update profile.');
    }
    const r = data[0] as Record<string, unknown>;
    return {
      id: String(r.id),
      email: String(r.email),
      full_name: String(r.full_name || ''),
      avatar_url: String(r.avatar_url || ''),
      theme: r.theme === 'light' ? 'light' : 'dark',
      allow_dataset_deletion: r.allow_dataset_deletion !== false,
      created_at: String(r.created_at),
    };
  },

  // ── Datasets + Direct Browser Storage + Web Worker Profiling ──────────────
  async _resolveWorkingBytes(token: string, datasetId: string): Promise<{ meta: DatasetMetadata; storagePath: string; bytes: Uint8Array }> {
    const meta = await this.getDataset(token, datasetId);
    const storagePath = datasetStoragePathCache.get(datasetId) || `${meta.user_id}/${datasetId}/raw_${sanitizeFilename(meta.original_filename)}`;
    const wPath = workingStoragePath(storagePath);

    const cached = await getCachedBytes(wPath);
    if (cached) {
      return { meta, storagePath, bytes: cached };
    }

    if (!isSupabaseConfigured) {
      throw new DataStoreError(404, 'Dataset working file not found in browser cache.');
    }

    const sb = await loadSupabase(token);
    const { data: blob, error } = await sb.storage.from(DATASETS_BUCKET).download(wPath);
    if (!error && blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await putCachedBytes(wPath, bytes);
      return { meta, storagePath, bytes };
    }

    // Fallback to raw file if working.parquet wasn't uploaded yet
    const { data: rawBlob, error: rawErr } = await sb.storage.from(DATASETS_BUCKET).download(storagePath);
    if (rawErr || !rawBlob) {
      throw new DataStoreError(404, 'Unable to download dataset from Supabase Storage.');
    }
    const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
    return { meta, storagePath, bytes: rawBytes };
  },

  async listDatasets(token: string, search = '', sort = 'newest'): Promise<DatasetMetadata[]> {
    let items: DatasetMetadata[];
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      items = db.datasets.map((d) => mapDatasetRow(d as unknown as Record<string, unknown>));
    } else {
      const me = await this.getMe(token);
      const sb = await loadSupabase(token);
      const { data, error } = await sb
        .from('datasets')
        .select('*')
        .eq('user_id', me.id)
        .order('created_at', { ascending: false });
      if (error) throw new DataStoreError(400, error.message);
      items = (data || []).map((r) => mapDatasetRow(r as Record<string, unknown>));
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      items = items.filter(
        (d) => d.name.toLowerCase().includes(q) || d.original_filename.toLowerCase().includes(q)
      );
    }
    if (sort === 'name') {
      items.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    } else if (sort === 'rows') {
      items.sort((a, b) => b.row_count - a.row_count);
    }
    return items;
  },

  async getDataset(token: string, id: string): Promise<DatasetMetadata> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const found = db.datasets.find((d) => d.id === id);
      if (!found) throw new DataStoreError(404, 'Dataset not found.');
      return mapDatasetRow(found as unknown as Record<string, unknown>);
    }
    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    const { data, error } = await sb
      .from('datasets')
      .select('*')
      .eq('id', id)
      .eq('user_id', me.id)
      .limit(1);
    if (error || !data?.[0]) throw new DataStoreError(404, 'Dataset not found.');
    return mapDatasetRow(data[0] as Record<string, unknown>);
  },

  async uploadDataset(
    token: string,
    file: File,
    name?: string,
    onProgress?: (pct: number) => void,
    onStage?: (stage: string) => void
  ): Promise<DatasetMetadata> {
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (!ext || !['csv', 'xlsx', 'json'].includes(ext)) {
      throw new DataStoreError(400, 'Unsupported file format. Upload .csv, .xlsx, or .json.');
    }
    const fileFormat = ext as 'csv' | 'xlsx' | 'json';
    const maxBytes = DEFAULT_MAX_UPLOAD_MB * 1024 * 1024;
    if (file.size === 0 || file.size > maxBytes) {
      throw new DataStoreError(400, `File must be non-empty and under ${DEFAULT_MAX_UPLOAD_MB} MB.`);
    }

    onStage?.('Reading uploaded file into browser worker');
    onProgress?.(10);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const datasetId = newUuid();
    const safeName = sanitizeFilename(file.name);
    const displayName = (name || file.name.replace(/\.[^.]+$/, '') || 'Dataset').slice(0, 120);

    onStage?.('Initializing DuckDB-WASM & profiling columns');
    onProgress?.(35);
    const ingested = await analyticsWorker.ingestBytes({
      datasetId,
      bytes,
      filename: file.name,
      fileFormat,
      maxUploadMb: DEFAULT_MAX_UPLOAD_MB,
      maxRows: DEFAULT_MAX_DATASET_ROWS,
    });
    onProgress?.(65);

    const me = await this.getMe(token);
    const rawPath = `${me.id}/${datasetId}/raw_${safeName}`;
    const wPath = workingStoragePath(rawPath);

    await putCachedBytes(rawPath, bytes);
    await putCachedBytes(wPath, ingested.workingParquet);

    if (!isSupabaseConfigured) {
      const now = nowIso();
      const rec: DatasetMetadata & { storage_path: string } = {
        id: datasetId,
        user_id: me.id,
        name: displayName,
        original_filename: file.name,
        file_format: fileFormat,
        file_size_bytes: bytes.length,
        storage_path: rawPath,
        row_count: ingested.rowCount,
        column_count: ingested.columnCount,
        columns: ingested.columns,
        quality: ingested.quality,
        cleaning_history: [],
        created_at: now,
        updated_at: now,
      };
      const db = await loadStandaloneDb();
      db.datasets.unshift(rec);
      await saveStandaloneDb(db);
      onProgress?.(100);
      return mapDatasetRow(rec as unknown as Record<string, unknown>);
    }

    onStage?.('Uploading dataset & Parquet snapshot to Supabase Storage');
    const sb = await loadSupabase(token);
    const rawMime =
      fileFormat === 'csv'
        ? 'text/csv'
        : fileFormat === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/json';

    const { error: rawErr } = await sb.storage
      .from(DATASETS_BUCKET)
      .upload(rawPath, new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: rawMime }), { upsert: true, contentType: rawMime });
    if (rawErr) {
      throw new DataStoreError(500, `Storage upload failed: ${rawErr.message}`);
    }
    onProgress?.(80);

    const { error: pqErr } = await sb.storage
      .from(DATASETS_BUCKET)
      .upload(
        wPath,
        new Blob([ingested.workingParquet.buffer.slice(ingested.workingParquet.byteOffset, ingested.workingParquet.byteOffset + ingested.workingParquet.byteLength) as ArrayBuffer], { type: 'application/vnd.apache.parquet' }),
        { upsert: true, contentType: 'application/vnd.apache.parquet' }
      );
    if (pqErr) {
      await sb.storage.from(DATASETS_BUCKET).remove([rawPath]).catch(() => {});
      throw new DataStoreError(500, `Working Parquet upload failed: ${pqErr.message}`);
    }
    onProgress?.(92);

    onStage?.('Saving schema & data quality metadata');
    const { data: inserted, error: dbErr } = await sb
      .from('datasets')
      .insert({
        id: datasetId,
        user_id: me.id,
        name: displayName,
        original_filename: file.name,
        file_format: fileFormat,
        file_size_bytes: bytes.length,
        storage_path: rawPath,
        row_count: ingested.rowCount,
        column_count: ingested.columnCount,
        columns_json: ingested.columns,
        quality_json: ingested.quality,
        cleaning_history_json: [],
        processing_status: 'ready',
      })
      .select('*')
      .limit(1);

    if (dbErr || !inserted?.[0]) {
      await sb.storage.from(DATASETS_BUCKET).remove([rawPath, wPath]).catch(() => {});
      throw new DataStoreError(400, dbErr?.message || 'Failed to persist dataset metadata.');
    }

    onProgress?.(100);
    return mapDatasetRow(inserted[0] as Record<string, unknown>);
  },

  async previewDataset(
    token: string,
    id: string,
    page = 1,
    pageSize = 25,
    signal?: AbortSignal
  ): Promise<DatasetPreviewResponse> {
    const { bytes } = await this._resolveWorkingBytes(token, id);
    return analyticsWorker.previewDataset({
      datasetId: id,
      storageBytes: bytes,
      page,
      pageSize,
      signal,
    });
  },

  async cleanDataset(
    token: string,
    id: string,
    action: string,
    column?: string | null
  ): Promise<DatasetMetadata> {
    const typedAction = action as
      | 'drop_duplicates'
      | 'drop_missing_rows'
      | 'fill_missing_median'
      | 'fill_missing_mode'
      | 'revert_to_raw';
    const { meta, storagePath, bytes: workingBytes } = await this._resolveWorkingBytes(token, id);

    let rawBytes: Uint8Array | undefined;
    if (typedAction === 'revert_to_raw') {
      rawBytes = (await getCachedBytes(storagePath)) || undefined;
      if (!rawBytes && isSupabaseConfigured) {
        const sb = await loadSupabase(token);
        const { data: blob } = await sb.storage.from(DATASETS_BUCKET).download(storagePath);
        if (blob) {
          rawBytes = new Uint8Array(await blob.arrayBuffer());
          await putCachedBytes(storagePath, rawBytes);
        }
      }
    }

    const cleaned = await analyticsWorker.cleanDataset({
      datasetId: id,
      storageBytes: workingBytes,
      rawBytes,
      rawFilename: meta.original_filename,
      rawFormat: meta.file_format,
      action: typedAction,
      column,
    });

    const wPath = workingStoragePath(storagePath);
    await putCachedBytes(wPath, cleaned.workingParquet);

    const newEvent: CleaningEvent = {
      id: newUuid().slice(0, 8),
      action: typedAction,
      column: column ?? null,
      rows_before: cleaned.rowsBefore,
      rows_after: cleaned.rowsAfter,
      applied_at: nowIso(),
    };
    const nextHistory =
      typedAction === 'revert_to_raw' ? [] : [...meta.cleaning_history, newEvent];

    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const idx = db.datasets.findIndex((d) => d.id === id);
      if (idx === -1) throw new DataStoreError(404, 'Dataset not found.');
      db.datasets[idx] = {
        ...db.datasets[idx],
        row_count: cleaned.rowCount,
        column_count: cleaned.columnCount,
        columns: cleaned.columns,
        quality: cleaned.quality,
        cleaning_history: nextHistory,
        updated_at: nowIso(),
      };
      await saveStandaloneDb(db);
      return mapDatasetRow(db.datasets[idx] as unknown as Record<string, unknown>);
    }

    const sb = await loadSupabase(token);
    await sb.storage
      .from(DATASETS_BUCKET)
      .upload(
        wPath,
        new Blob([cleaned.workingParquet.buffer.slice(cleaned.workingParquet.byteOffset, cleaned.workingParquet.byteOffset + cleaned.workingParquet.byteLength) as ArrayBuffer], { type: 'application/vnd.apache.parquet' }),
        { upsert: true, contentType: 'application/vnd.apache.parquet' }
      );

    const { data, error } = await sb
      .from('datasets')
      .update({
        row_count: cleaned.rowCount,
        column_count: cleaned.columnCount,
        columns_json: cleaned.columns,
        quality_json: cleaned.quality,
        cleaning_history_json: nextHistory,
        updated_at: nowIso(),
      })
      .eq('id', id)
      .eq('user_id', meta.user_id)
      .select('*')
      .limit(1);

    if (error || !data?.[0]) throw new DataStoreError(400, error?.message || 'Failed to save cleaning state.');
    return mapDatasetRow(data[0] as Record<string, unknown>);
  },

  async getDatasetInsights(token: string, id: string): Promise<DatasetInsightsResponse> {
    const { meta, bytes } = await this._resolveWorkingBytes(token, id);
    return analyticsWorker.computeInsights({
      datasetId: id,
      storageBytes: bytes,
      columns: meta.columns,
    });
  },

  async getDatasetDependents(token: string, id: string): Promise<DatasetDependentsResponse> {
    const meta = await this.getDataset(token, id);
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const dashes = db.dashboards.filter((d) => d.dataset_id === id);
      const dashIds = new Set(dashes.map((d) => d.id));
      const reps = db.reports.filter((r) => dashIds.has(r.dashboard_id));
      return {
        dataset_id: meta.id,
        dataset_name: meta.name,
        dependent_dashboards: dashes.map((d) => ({ id: d.id, title: d.title })),
        dependent_reports: reps.map((r) => ({ id: r.id, title: r.title, export_format: r.export_format })),
      };
    }

    const sb = await loadSupabase(token);
    const { data: dashRows } = await sb
      .from('dashboards')
      .select('id, title')
      .eq('dataset_id', id)
      .eq('user_id', meta.user_id);
    const dashes = (dashRows || []) as { id: string; title: string }[];
    const dashIds = dashes.map((d) => d.id);
    let reps: { id: string; title: string; export_format: string }[] = [];
    if (dashIds.length > 0) {
      const { data: repRows } = await sb
        .from('reports')
        .select('id, title, export_format')
        .in('dashboard_id', dashIds)
        .eq('user_id', meta.user_id);
      reps = (repRows || []) as typeof reps;
    }
    return {
      dataset_id: meta.id,
      dataset_name: meta.name,
      dependent_dashboards: dashes,
      dependent_reports: reps,
    };
  },

  async deleteDataset(token: string, id: string): Promise<void> {
    const me = await this.getMe(token);
    if (!me.allow_dataset_deletion) {
      throw new DataStoreError(
        403,
        'Dataset deletion is currently disabled in your Settings. Enable it to delete datasets.'
      );
    }
    const meta = await this.getDataset(token, id);
    const storagePath = datasetStoragePathCache.get(id) || '';
    const wPath = storagePath ? workingStoragePath(storagePath) : '';

    await analyticsWorker.evictDataset(id).catch(() => {});
    if (storagePath) await deleteCachedBytes(storagePath);
    if (wPath) await deleteCachedBytes(wPath);

    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const dashIds = new Set(db.dashboards.filter((d) => d.dataset_id === id).map((d) => d.id));
      db.datasets = db.datasets.filter((d) => d.id !== id);
      db.dashboards = db.dashboards.filter((d) => d.dataset_id !== id);
      db.versions = db.versions.filter((v) => !dashIds.has(v.dashboard_id));
      db.reports = db.reports.filter((r) => !dashIds.has(r.dashboard_id));
      await saveStandaloneDb(db);
      return;
    }

    const sb = await loadSupabase(token);
    const deps = await this.getDatasetDependents(token, id);
    const repIds = deps.dependent_reports.map((r) => r.id);
    let repPaths: string[] = [];
    if (repIds.length > 0) {
      const { data: rRows } = await sb
        .from('reports')
        .select('storage_path')
        .in('id', repIds)
        .eq('user_id', me.id);
      repPaths = ((rRows || []) as { storage_path?: string }[])
        .map((r) => r.storage_path || '')
        .filter(Boolean);
    }

    const { error } = await sb.from('datasets').delete().eq('id', meta.id).eq('user_id', me.id);
    if (error) throw new DataStoreError(400, error.message);

    const dsPaths = [storagePath, wPath].filter(Boolean);
    if (dsPaths.length > 0) {
      await sb.storage.from(DATASETS_BUCKET).remove(dsPaths).catch(() => {});
    }
    if (repPaths.length > 0) {
      await sb.storage.from(REPORTS_BUCKET).remove(repPaths).catch(() => {});
    }
  },

  // ── Dashboards & Web Worker Computation ────────────────────────────────────
  async listDashboards(token: string, search = ''): Promise<DashboardRecord[]> {
    let items: DashboardRecord[];
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      items = [...db.dashboards];
    } else {
      const me = await this.getMe(token);
      const sb = await loadSupabase(token);
      const { data, error } = await sb
        .from('dashboards')
        .select('*')
        .eq('user_id', me.id)
        .order('updated_at', { ascending: false });
      if (error) throw new DataStoreError(400, error.message);
      items = (data || []).map((r) => mapDashboardRow(r as Record<string, unknown>));
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      items = items.filter(
        (d) => d.title.toLowerCase().includes(q) || d.description.toLowerCase().includes(q)
      );
    }
    return items;
  },

  async _getDashboardRecord(token: string, id: string): Promise<DashboardRecord> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const found = db.dashboards.find((d) => d.id === id);
      if (!found) throw new DataStoreError(404, 'Dashboard not found.');
      return found;
    }
    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    const { data, error } = await sb
      .from('dashboards')
      .select('*')
      .eq('id', id)
      .eq('user_id', me.id)
      .limit(1);
    if (error || !data?.[0]) throw new DataStoreError(404, 'Dashboard not found.');
    return mapDashboardRow(data[0] as Record<string, unknown>);
  },

  async saveGeneratedDashboard(
    token: string,
    datasetId: string,
    rawSpec: DashboardSpec,
    aiMode: string
  ): Promise<DashboardWithDataResponse> {
    const { meta, bytes } = await this._resolveWorkingBytes(token, datasetId);
    const validatedSpec = validateDashboardSpec(rawSpec, meta.columns);
    const payload = await analyticsWorker.computeDashboard({
      datasetId,
      storageBytes: bytes,
      columns: meta.columns,
      spec: validatedSpec,
    });

    if (!isSupabaseConfigured) {
      const now = nowIso();
      const dashId = newUuid();
      const dash: DashboardRecord = {
        id: dashId,
        user_id: meta.user_id,
        dataset_id: datasetId,
        title: validatedSpec.title,
        description: validatedSpec.description,
        spec: validatedSpec,
        current_version: 1,
        created_at: now,
        updated_at: now,
      };
      const db = await loadStandaloneDb();
      db.dashboards.unshift(dash);
      db.versions.unshift({
        id: newUuid(),
        dashboard_id: dashId,
        version_number: 1,
        change_summary: 'Initial version',
        spec: validatedSpec,
        created_at: now,
      });
      await saveStandaloneDb(db);
      return { dashboard: dash, data: payload, ai_mode: aiMode };
    }

    const sb = await loadSupabase(token);
    const { data: inserted, error } = await sb
      .from('dashboards')
      .insert({
        user_id: meta.user_id,
        dataset_id: datasetId,
        title: validatedSpec.title,
        description: validatedSpec.description,
        spec_json: validatedSpec,
        current_version: 1,
      })
      .select('*')
      .limit(1);
    if (error || !inserted?.[0]) throw new DataStoreError(400, error?.message || 'Failed to create dashboard.');
    const dash = mapDashboardRow(inserted[0] as Record<string, unknown>);

    await sb.from('dashboard_versions').insert({
      dashboard_id: dash.id,
      user_id: meta.user_id,
      version_number: 1,
      change_summary: 'Initial version',
      spec_json: validatedSpec,
    });

    return { dashboard: dash, data: payload, ai_mode: aiMode };
  },

  async getDashboard(
    token: string,
    id: string,
    signal?: AbortSignal
  ): Promise<DashboardWithDataResponse> {
    const dash = await this._getDashboardRecord(token, id);
    const { meta, bytes } = await this._resolveWorkingBytes(token, dash.dataset_id);
    const payload = await analyticsWorker.computeDashboard({
      datasetId: meta.id,
      storageBytes: bytes,
      columns: meta.columns,
      spec: dash.spec,
      signal,
    });
    return { dashboard: dash, data: payload, ai_mode: 'hybrid' };
  },

  async queryDashboard(
    token: string,
    id: string,
    filters: DashboardFilterSpec[],
    dateFrom?: string | null,
    dateTo?: string | null,
    signal?: AbortSignal
  ): Promise<DashboardWithDataResponse> {
    const dash = await this._getDashboardRecord(token, id);
    const { meta, bytes } = await this._resolveWorkingBytes(token, dash.dataset_id);
    const querySpec: DashboardSpec = { ...dash.spec, active_filters: filters };
    const payload = await analyticsWorker.computeDashboard({
      datasetId: meta.id,
      storageBytes: bytes,
      columns: meta.columns,
      spec: querySpec,
      dateFrom,
      dateTo,
      signal,
    });
    return { dashboard: dash, data: payload, ai_mode: 'hybrid' };
  },

  async updateDashboard(
    token: string,
    id: string,
    patch: { title?: string; description?: string; spec?: DashboardSpec; change_summary?: string }
  ): Promise<DashboardWithDataResponse> {
    const existing = await this._getDashboardRecord(token, id);
    const { meta, bytes } = await this._resolveWorkingBytes(token, existing.dataset_id);
    const nextSpec = patch.spec ? validateDashboardSpec(patch.spec, meta.columns) : existing.spec;
    const nextTitle = patch.title ?? (patch.spec ? nextSpec.title : existing.title);
    const nextDesc = patch.description ?? (patch.spec ? nextSpec.description : existing.description);
    const nextVer = existing.current_version + 1;
    const summary = patch.change_summary || 'Manual dashboard edit';

    const payload = await analyticsWorker.computeDashboard({
      datasetId: meta.id,
      storageBytes: bytes,
      columns: meta.columns,
      spec: nextSpec,
    });

    if (!isSupabaseConfigured) {
      const now = nowIso();
      const db = await loadStandaloneDb();
      const idx = db.dashboards.findIndex((d) => d.id === id);
      if (idx === -1) throw new DataStoreError(404, 'Dashboard not found.');
      const updated: DashboardRecord = {
        ...db.dashboards[idx],
        title: nextTitle,
        description: nextDesc,
        spec: nextSpec,
        current_version: nextVer,
        updated_at: now,
      };
      db.dashboards[idx] = updated;
      db.versions.unshift({
        id: newUuid(),
        dashboard_id: id,
        version_number: nextVer,
        change_summary: summary,
        spec: nextSpec,
        created_at: now,
      });
      await saveStandaloneDb(db);
      return { dashboard: updated, data: payload, ai_mode: 'manual' };
    }

    const sb = await loadSupabase(token);
    const { data: updatedRows, error } = await sb
      .from('dashboards')
      .update({
        title: nextTitle,
        description: nextDesc,
        spec_json: nextSpec,
        current_version: nextVer,
        updated_at: nowIso(),
      })
      .eq('id', id)
      .eq('user_id', existing.user_id)
      .select('*')
      .limit(1);
    if (error || !updatedRows?.[0]) throw new DataStoreError(400, error?.message || 'Save failed.');
    const updatedDash = mapDashboardRow(updatedRows[0] as Record<string, unknown>);

    await sb.from('dashboard_versions').insert({
      dashboard_id: id,
      user_id: existing.user_id,
      version_number: nextVer,
      change_summary: summary,
      spec_json: nextSpec,
    });

    return { dashboard: updatedDash, data: payload, ai_mode: 'manual' };
  },

  async duplicateDashboard(token: string, id: string): Promise<DashboardWithDataResponse> {
    const src = await this._getDashboardRecord(token, id);
    const copySpec: DashboardSpec = {
      ...src.spec,
      title: `${src.title} (Copy)`.slice(0, 120),
    };
    return this.saveGeneratedDashboard(token, src.dataset_id, copySpec, 'copy');
  },

  async listDashboardVersions(token: string, id: string): Promise<DashboardVersionRecord[]> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      return db.versions.filter((v) => v.dashboard_id === id);
    }
    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    const { data, error } = await sb
      .from('dashboard_versions')
      .select('*')
      .eq('dashboard_id', id)
      .eq('user_id', me.id)
      .order('version_number', { ascending: false });
    if (error) throw new DataStoreError(400, error.message);
    return (data || []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        dashboard_id: String(row.dashboard_id),
        version_number: Number(row.version_number),
        change_summary: String(row.change_summary || ''),
        spec: row.spec_json as DashboardSpec,
        created_at: String(row.created_at),
      };
    });
  },

  async deleteDashboard(token: string, id: string): Promise<void> {
    const dash = await this._getDashboardRecord(token, id);
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      db.dashboards = db.dashboards.filter((d) => d.id !== id);
      db.versions = db.versions.filter((v) => v.dashboard_id !== id);
      await saveStandaloneDb(db);
      return;
    }
    const sb = await loadSupabase(token);
    const { error } = await sb.from('dashboards').delete().eq('id', dash.id).eq('user_id', dash.user_id);
    if (error) throw new DataStoreError(400, error.message);
  },

  // ── AI Conversation Persistence ──────────────────────────────────────────
  async getConversation(token: string, dashboardId: string): Promise<AIMessageRecord[]> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      return db.conversations[dashboardId] || [];
    }
    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    const { data: convs } = await sb
      .from('ai_conversations')
      .select('id')
      .eq('user_id', me.id)
      .eq('dashboard_id', dashboardId)
      .limit(1);
    if (!convs?.[0]) return [];
    const convId = String((convs[0] as { id: string }).id);
    const { data: rows } = await sb
      .from('ai_messages')
      .select('*')
      .eq('conversation_id', convId)
      .eq('user_id', me.id)
      .order('created_at', { ascending: true });
    return (rows || []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        role: row.role as 'user' | 'assistant',
        content: String(row.content),
        metadata: (row.metadata_json as Record<string, unknown>) || {},
        created_at: String(row.created_at),
      };
    });
  },

  async persistConversationAndApplyAiResult(params: {
    token: string;
    dashboardId: string;
    question: string;
    aiResult: Omit<AskAIResponse, 'messages' | 'updated_data'>;
  }): Promise<AskAIResponse> {
    const { token, dashboardId, question, aiResult } = params;
    const dash = await this._getDashboardRecord(token, dashboardId);
    const { meta, bytes } = await this._resolveWorkingBytes(token, dash.dataset_id);

    let updatedData = null;
    let updatedSpec = aiResult.updated_spec || null;
    let dashboardUpdated = false;

    if (aiResult.intent === 'modify_dashboard' && updatedSpec) {
      updatedSpec = validateDashboardSpec(updatedSpec, meta.columns);
      const updated = await this.updateDashboard(token, dashboardId, {
        title: updatedSpec.title,
        description: updatedSpec.description,
        spec: updatedSpec,
        change_summary: `AI edit: ${question.slice(0, 120)}`,
      });
      updatedData = updated.data;
      dashboardUpdated = true;
    } else if (!updatedData) {
      // Ensure worker cache stays warm cleanly without changing spec
      void bytes;
    }

    const msgMeta: Record<string, unknown> = {
      intent: aiResult.intent,
      dashboard_updated: dashboardUpdated,
      ai_provider: aiResult.ai_provider,
      embedded_by_nvidia: Boolean(aiResult.embedded_by_nvidia),
      reranked_by_nvidia: Boolean(aiResult.reranked_by_nvidia),
    };

    let messages: AIMessageRecord[];
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const prev = db.conversations[dashboardId] || [];
      const uMsg: AIMessageRecord = {
        id: newUuid(),
        role: 'user',
        content: question,
        metadata: {},
        created_at: nowIso(),
      };
      const aMsg: AIMessageRecord = {
        id: newUuid(),
        role: 'assistant',
        content: aiResult.answer,
        metadata: msgMeta,
        created_at: nowIso(),
      };
      db.conversations[dashboardId] = [...prev, uMsg, aMsg];
      await saveStandaloneDb(db);
      messages = db.conversations[dashboardId];
    } else {
      const sb = await loadSupabase(token);
      const { data: convs } = await sb
        .from('ai_conversations')
        .select('id')
        .eq('user_id', meta.user_id)
        .eq('dashboard_id', dashboardId)
        .limit(1);
      let convId: string;
      if (convs?.[0]) {
        convId = String((convs[0] as { id: string }).id);
        await sb
          .from('ai_conversations')
          .update({ updated_at: nowIso() })
          .eq('id', convId)
          .eq('user_id', meta.user_id);
      } else {
        const { data: createdConv } = await sb
          .from('ai_conversations')
          .insert({
            user_id: meta.user_id,
            dashboard_id: dashboardId,
            dataset_id: meta.id,
          })
          .select('id')
          .limit(1);
        convId = String((createdConv?.[0] as { id: string }).id);
      }

      await sb.from('ai_messages').insert([
        {
          conversation_id: convId,
          user_id: meta.user_id,
          role: 'user',
          content: question,
          metadata_json: {},
        },
        {
          conversation_id: convId,
          user_id: meta.user_id,
          role: 'assistant',
          content: aiResult.answer,
          metadata_json: msgMeta,
        },
      ]);
      messages = await this.getConversation(token, dashboardId);
    }

    return {
      answer: aiResult.answer,
      intent: aiResult.intent,
      dashboard_updated: dashboardUpdated,
      updated_spec: dashboardUpdated ? updatedSpec : null,
      updated_data: updatedData,
      supporting_facts: aiResult.supporting_facts || [],
      ai_provider: aiResult.ai_provider,
      embedded_by_nvidia: aiResult.embedded_by_nvidia,
      reranked_by_nvidia: aiResult.reranked_by_nvidia,
      messages,
    };
  },

  // ── Browser-Side Reports + Supabase Storage ────────────────────────────────
  async listReports(token: string): Promise<ReportRecord[]> {
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      return db.reports.map((r) => mapReportRow(r as unknown as Record<string, unknown>));
    }
    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    const { data, error } = await sb
      .from('reports')
      .select('*')
      .eq('user_id', me.id)
      .order('created_at', { ascending: false });
    if (error) throw new DataStoreError(400, error.message);
    return (data || []).map((r) => mapReportRow(r as Record<string, unknown>));
  },

  async exportReport(
    token: string,
    dashboardId: string,
    exportFormat: 'pdf' | 'xlsx' | 'csv',
    title?: string
  ): Promise<ReportRecord> {
    const dash = await this._getDashboardRecord(token, dashboardId);
    const { meta, bytes } = await this._resolveWorkingBytes(token, dash.dataset_id);
    const [payload, insights] = await Promise.all([
      analyticsWorker.computeDashboard({
        datasetId: meta.id,
        storageBytes: bytes,
        columns: meta.columns,
        spec: dash.spec,
      }),
      analyticsWorker.computeInsights({
        datasetId: meta.id,
        storageBytes: bytes,
        columns: meta.columns,
      }),
    ]);

    const finalTitle = (title || `${dash.title} (${exportFormat.toUpperCase()})`).slice(0, 120);
    const { exportReportBytes } = await import('@/engines/reportExporter');
    const { bytes: artifactBytes, contentType } = await exportReportBytes({
      title: finalTitle,
      format: exportFormat,
      spec: dash.spec,
      payload,
      insights,
    });

    const reportId = newUuid();
    const safeTitle = sanitizeFilename(finalTitle);
    const storagePath = `${meta.user_id}/reports/${reportId}_${safeTitle}.${exportFormat}`;
    await putCachedBytes(storagePath, artifactBytes);

    if (!isSupabaseConfigured) {
      const rec: ReportRecord & { storage_path: string } = {
        id: reportId,
        user_id: meta.user_id,
        dashboard_id: dash.id,
        title: finalTitle,
        export_format: exportFormat,
        file_size_bytes: artifactBytes.length,
        status: 'completed',
        summary_text: payload.executive_summary,
        storage_path: storagePath,
        created_at: nowIso(),
      };
      const db = await loadStandaloneDb();
      db.reports.unshift(rec);
      await saveStandaloneDb(db);
      return mapReportRow(rec as unknown as Record<string, unknown>);
    }

    const sb = await loadSupabase(token);
    const { error: upErr } = await sb.storage
      .from(REPORTS_BUCKET)
      .upload(
        storagePath,
        new Blob([artifactBytes.buffer.slice(artifactBytes.byteOffset, artifactBytes.byteOffset + artifactBytes.byteLength) as ArrayBuffer], { type: contentType }),
        { upsert: true, contentType }
      );
    if (upErr) throw new DataStoreError(500, `Report upload failed: ${upErr.message}`);

    const { data, error } = await sb
      .from('reports')
      .insert({
        id: reportId,
        user_id: meta.user_id,
        dashboard_id: dash.id,
        dataset_id: meta.id,
        title: finalTitle,
        export_format: exportFormat,
        storage_path: storagePath,
        file_size_bytes: artifactBytes.length,
        status: 'completed',
        summary_text: payload.executive_summary,
      })
      .select('*')
      .limit(1);

    if (error || !data?.[0]) {
      await sb.storage.from(REPORTS_BUCKET).remove([storagePath]).catch(() => {});
      throw new DataStoreError(400, error?.message || 'Failed to save report metadata.');
    }
    return mapReportRow(data[0] as Record<string, unknown>);
  },

  async downloadReportBlob(token: string, reportId: string, filename: string): Promise<void> {
    let sp = reportStoragePathCache.get(reportId);
    if (!sp) {
      const list = await this.listReports(token);
      void list;
      sp = reportStoragePathCache.get(reportId);
    }

    let bytes = sp ? await getCachedBytes(sp) : null;
    if (!bytes && isSupabaseConfigured) {
      const me = await this.getMe(token);
      const sb = await loadSupabase(token);
      if (!sp) {
        const { data: rows } = await sb
          .from('reports')
          .select('storage_path')
          .eq('id', reportId)
          .eq('user_id', me.id)
          .limit(1);
        sp = (rows?.[0] as { storage_path?: string } | undefined)?.storage_path;
      }
      if (sp) {
        const { data: blob, error } = await sb.storage.from(REPORTS_BUCKET).download(sp);
        if (!error && blob) {
          bytes = new Uint8Array(await blob.arrayBuffer());
          await putCachedBytes(sp, bytes);
        }
      }
    }

    if (!bytes) {
      throw new DataStoreError(404, 'Report file could not be located.');
    }

    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async deleteReport(token: string, reportId: string): Promise<void> {
    let sp = reportStoragePathCache.get(reportId) || '';
    if (!isSupabaseConfigured) {
      const db = await loadStandaloneDb();
      const target = db.reports.find((r) => r.id === reportId);
      if (target) sp = target.storage_path;
      db.reports = db.reports.filter((r) => r.id !== reportId);
      await saveStandaloneDb(db);
      if (sp) await deleteCachedBytes(sp);
      return;
    }

    const me = await this.getMe(token);
    const sb = await loadSupabase(token);
    if (!sp) {
      const { data: rows } = await sb
        .from('reports')
        .select('storage_path')
        .eq('id', reportId)
        .eq('user_id', me.id)
        .limit(1);
      sp = (rows?.[0] as { storage_path?: string } | undefined)?.storage_path || '';
    }
    const { error } = await sb.from('reports').delete().eq('id', reportId).eq('user_id', me.id);
    if (error) throw new DataStoreError(400, error.message);
    if (sp) {
      await deleteCachedBytes(sp);
      await sb.storage.from(REPORTS_BUCKET).remove([sp]).catch(() => {});
    }
  },
};
