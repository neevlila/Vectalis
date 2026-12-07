export type ColumnSemanticType = 'numeric' | 'categorical' | 'datetime' | 'boolean';
export type AggregationType = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'count_distinct' | 'median';
export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'scatter' | 'histogram' | 'table';
export type ValueFormat = 'number' | 'currency' | 'percent';
export type TimeGrain = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  avatar_url?: string;
  theme: 'dark' | 'light';
  allow_dataset_deletion: boolean;
  created_at: string;
}

export interface DatasetDependentsResponse {
  dataset_id: string;
  dataset_name: string;
  dependent_dashboards: { id: string; title: string }[];
  dependent_reports: { id: string; title: string; export_format: string }[];
}

export interface AuthResponse {
  access_token: string;
  refresh_token?: string | null;
  token_type: string;
  requires_email_confirmation?: boolean;
  message?: string | null;
  user: UserProfile;
}

export interface ProviderCapability {
  id: string;
  display_name: string;
  model: string;
  role: string;
  supported_tasks: string[];
  enabled: boolean;
  configured: boolean;
  endpoint: string;
  deferred?: boolean;
}

export interface SystemCapabilities {
  ai_primary_provider?: string;
  ai_fallback_provider?: string;
  ai_fallback_enabled?: boolean;
  gemini_enabled: boolean;
  gemini_model: string;
  nvidia_bolt_enabled?: boolean;
  nvidia_lightning_enabled?: boolean;
  nvidia_super_vl_enabled?: boolean;
  nvidia_embed_enabled?: boolean;
  nvidia_rerank_enabled: boolean;
  nvidia_parse_enabled?: boolean;
  kumo_tabular_enabled?: boolean;
  google_oauth_enabled?: boolean;
  supabase_google_oauth_enabled?: boolean;
  providers?: ProviderCapability[];
  storage_mode: string;
  rate_limit_backend?: string;
  worker_enabled?: boolean;
  rate_limit_enabled?: boolean;
  max_upload_size_mb: number;
  max_dataset_rows: number;
}

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type JobType = 'dataset_import' | 'dashboard_generate' | 'report_export';

export interface JobRecord {
  id: string;
  user_id: string;
  job_type: JobType;
  status: JobStatus;
  progress: number;
  stage_id?: string | null;
  stage_label?: string | null;
  related_dataset_id?: string | null;
  related_dashboard_id?: string | null;
  related_report_id?: string | null;
  result_metadata: Record<string, unknown>;
  safe_error_message?: string | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface TelemetrySummary {
  total_calls: number;
  success_calls: number;
  failed_calls: number;
  fallback_calls: number;
  avg_latency_ms: number;
  by_provider: Record<string, { calls: number; success: number; failed: number; tokens: number; avg_latency_ms: number }>;
  recent_events: {
    timestamp: string;
    task_type: string;
    provider: string;
    model: string;
    latency_ms: number;
    success: boolean;
    fallback_used: boolean;
    error_type?: string | null;
  }[];
}

export interface ColumnProfile {
  name: string;
  dtype: string;
  semantic_type: ColumnSemanticType;
  non_null_count: number;
  null_count: number;
  null_percentage: number;
  unique_count: number;
  sample_values: unknown[];
  min_value?: unknown;
  max_value?: unknown;
  mean_value?: number | null;
  median_value?: number | null;
  std_value?: number | null;
}

export interface CleaningSuggestion {
  id: string;
  action: 'drop_duplicates' | 'fill_missing_median' | 'fill_missing_mode' | 'drop_missing_rows';
  column: string | null;
  severity: 'info' | 'warning' | 'high';
  description: string;
  affected_rows: number;
}

export interface DatasetQuality {
  completeness_score: number;
  total_missing_cells: number;
  duplicate_rows: number;
  numeric_columns: number;
  categorical_columns: number;
  datetime_columns: number;
  boolean_columns: number;
  warnings: string[];
  suggestions: CleaningSuggestion[];
}

export interface CleaningEvent {
  id: string;
  action: string;
  column: string | null;
  rows_before: number;
  rows_after: number;
  applied_at: string;
}

export interface DatasetMetadata {
  id: string;
  user_id: string;
  name: string;
  original_filename: string;
  file_format: 'csv' | 'xlsx' | 'json';
  file_size_bytes: number;
  row_count: number;
  column_count: number;
  columns: ColumnProfile[];
  quality: DatasetQuality;
  cleaning_history: CleaningEvent[];
  created_at: string;
  updated_at: string;
}

export interface DatasetPreviewResponse {
  dataset_id: string;
  page: number;
  page_size: number;
  total_rows: number;
  total_pages: number;
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface DatasetInsightsResponse {
  dataset_id: string;
  key_findings: string[];
  outliers: {
    column: string;
    outlier_count: number;
    lower_bound: number;
    upper_bound: number;
    sample_outliers: number[];
  }[];
  correlations: {
    column_a: string;
    column_b: string;
    pearson_r: number;
    strength: 'strong' | 'moderate' | 'weak';
  }[];
  period_comparisons: {
    date_column: string;
    metric_column: string;
    current_period: string;
    previous_period: string;
    current_value: number;
    previous_value: number;
    pct_change: number | null;
  }[];
  reranked_by_nvidia: boolean;
}

export interface KpiSpec {
  id: string;
  title: string;
  column: string;
  aggregation: AggregationType;
  format: ValueFormat;
  comparison_date_column?: string | null;
}

export interface ChartSpec {
  id: string;
  title: string;
  chart_type: ChartType;
  x_column: string;
  y_column?: string | null;
  aggregation: AggregationType;
  time_grain?: 'day' | 'week' | 'month' | 'quarter' | 'year' | null;
  sort_by: 'value' | 'label';
  sort_order: 'desc' | 'asc';
  limit: number;
  bins?: number;
  width: 1 | 2;
  description?: string;
}

export interface DashboardFilterSpec {
  column: string;
  operator: 'eq' | 'in' | 'gte' | 'lte' | 'between';
  values: unknown[];
}

export interface DashboardSpec {
  title: string;
  description: string;
  date_column?: string | null;
  filter_columns: string[];
  kpis: KpiSpec[];
  charts: ChartSpec[];
  active_filters: DashboardFilterSpec[];
}

export interface ComputedKpi {
  id: string;
  title: string;
  value: number | null;
  formatted_value: string;
  format: ValueFormat;
  delta_pct?: number | null;
  delta_label?: string | null;
  column: string;
  aggregation: AggregationType;
}

export interface ComputedChart {
  id: string;
  title: string;
  chart_type: ChartType;
  x_column: string;
  y_column?: string | null;
  aggregation: AggregationType;
  width: 1 | 2;
  description: string;
  categories: string[];
  series: { name: string; data: unknown[] }[];
  rows: Record<string, unknown>[];
  columns: string[];
  total_points: number;
  bins?: number;
  validation_error?: string | null;
}

export interface FilterOptionSet {
  column: string;
  semantic_type: string;
  values: unknown[];
  min_value?: unknown;
  max_value?: unknown;
}

export interface ComputedDashboardPayload {
  kpis: ComputedKpi[];
  charts: ComputedChart[];
  filter_options: FilterOptionSet[];
  filtered_row_count: number;
  total_row_count: number;
  executive_summary: string;
}

export interface DashboardRecord {
  id: string;
  user_id: string;
  dataset_id: string;
  title: string;
  description: string;
  spec: DashboardSpec;
  current_version: number;
  created_at: string;
  updated_at: string;
}

export interface DashboardWithDataResponse {
  dashboard: DashboardRecord;
  data: ComputedDashboardPayload;
  ai_mode: string;
}

export interface DashboardVersionRecord {
  id: string;
  dashboard_id: string;
  version_number: number;
  change_summary: string;
  spec: DashboardSpec;
  created_at: string;
}

export interface AIMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AskAIResponse {
  answer: string;
  intent: 'qa' | 'modify_dashboard';
  dashboard_updated: boolean;
  updated_spec?: DashboardSpec | null;
  updated_data?: ComputedDashboardPayload | null;
  supporting_facts: string[];
  ai_provider: string;
  embedded_by_nvidia?: boolean;
  reranked_by_nvidia: boolean;
  messages: AIMessageRecord[];
}

export interface ReportRecord {
  id: string;
  user_id: string;
  dashboard_id: string;
  title: string;
  export_format: 'pdf' | 'xlsx' | 'csv';
  file_size_bytes: number;
  status: 'pending' | 'completed' | 'failed';
  summary_text: string;
  created_at: string;
}
