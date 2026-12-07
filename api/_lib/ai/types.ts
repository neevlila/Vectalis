import { z } from 'zod';

export const AggregationSchema = z.enum([
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'count_distinct',
  'median',
]);

export const ChartTypeSchema = z.enum([
  'bar',
  'line',
  'area',
  'pie',
  'donut',
  'scatter',
  'histogram',
  'table',
]);

export const ValueFormatSchema = z.enum(['number', 'currency', 'percent']);
export const TimeGrainSchema = z.enum(['day', 'week', 'month', 'quarter', 'year']);

export const KpiSpecSchema = z.object({
  id: z.string(),
  title: z.string(),
  column: z.string(),
  aggregation: AggregationSchema.default('sum'),
  format: ValueFormatSchema.default('number'),
  comparison_date_column: z.string().nullable().optional(),
});

export const ChartSpecSchema = z.object({
  id: z.string(),
  title: z.string(),
  chart_type: ChartTypeSchema.default('bar'),
  x_column: z.string(),
  y_column: z.string().nullable().optional(),
  aggregation: AggregationSchema.default('sum'),
  time_grain: TimeGrainSchema.nullable().optional(),
  sort_by: z.enum(['value', 'label']).default('value'),
  sort_order: z.enum(['desc', 'asc']).default('desc'),
  limit: z.number().int().min(1).max(200).default(12),
  bins: z.number().int().min(4).max(30).default(10),
  width: z.union([z.literal(1), z.literal(2)]).default(1),
  description: z.string().default(''),
});

export const FilterSpecSchema = z.object({
  column: z.string(),
  operator: z.enum(['eq', 'in', 'gte', 'lte', 'between']).default('in'),
  values: z.array(z.unknown()).default([]),
});

export const StructuredDashboardPlanSchema = z.object({
  title: z.string(),
  description: z.string().default(''),
  date_column: z.string().nullable().optional(),
  filter_columns: z.array(z.string()).default([]),
  kpis: z.array(KpiSpecSchema).default([]),
  charts: z.array(ChartSpecSchema).default([]),
  active_filters: z.array(FilterSpecSchema).default([]),
});

export const ChartPatchSchema = z.object({
  target_chart_id: z.string(),
  chart_type: ChartTypeSchema.nullable().optional(),
  title: z.string().nullable().optional(),
  x_column: z.string().nullable().optional(),
  y_column: z.string().nullable().optional(),
  aggregation: AggregationSchema.nullable().optional(),
  limit: z.number().int().min(1).max(200).nullable().optional(),
  width: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
});

export const ConversationalActionSchema = z.object({
  intent: z.enum(['qa', 'modify_dashboard']),
  answer: z.string(),
  update_charts: z.array(ChartPatchSchema).default([]),
  add_charts: z.array(ChartSpecSchema).default([]),
  remove_chart_ids: z.array(z.string()).default([]),
  add_kpis: z.array(KpiSpecSchema).default([]),
  set_filters: z.array(FilterSpecSchema).nullable().optional(),
});

export type StructuredDashboardPlan = z.infer<typeof StructuredDashboardPlanSchema>;
export type ConversationalAction = z.infer<typeof ConversationalActionSchema>;

export interface ColumnProfileInput {
  name: string;
  dtype: string;
  semantic_type: 'numeric' | 'categorical' | 'datetime' | 'boolean';
  non_null_count?: number;
  null_count?: number;
  null_percentage?: number;
  unique_count?: number;
  sample_values?: unknown[];
  min_value?: unknown;
  max_value?: unknown;
  mean_value?: number | null;
  median_value?: number | null;
  std_value?: number | null;
}

export interface DatasetQualityInput {
  completeness_score?: number;
  total_missing_cells?: number;
  duplicate_rows?: number;
}

export interface ComputedPayloadInput {
  kpis: {
    id: string;
    title: string;
    value: number | null;
    formatted_value: string;
    delta_pct?: number | null;
    delta_label?: string | null;
  }[];
  charts: {
    id: string;
    title: string;
    categories: string[];
    series: { name: string; data: unknown[] }[];
  }[];
  filter_options: {
    column: string;
    values: unknown[];
  }[];
  filtered_row_count: number;
  total_row_count: number;
  executive_summary: string;
}

export interface InsightsInput {
  key_findings: string[];
}

export interface ProviderCallOutcome<T = unknown> {
  provider: string;
  model: string;
  success: boolean;
  latency_ms: number;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  data?: T;
  error_type?: string | null;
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
