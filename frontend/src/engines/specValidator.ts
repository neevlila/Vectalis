import type {
  AggregationType,
  ChartSpec,
  ChartType,
  ColumnProfile,
  DashboardFilterSpec,
  DashboardSpec,
  KpiSpec,
  TimeGrain,
} from '@/types/api';
import { guessValueFormat } from './tableTypes';

export const VALID_CHART_TYPES = new Set<ChartType>([
  'bar',
  'line',
  'area',
  'pie',
  'donut',
  'scatter',
  'histogram',
  'table',
]);

export const VALID_AGGS = new Set<AggregationType>([
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'count_distinct',
  'median',
]);

export const VALID_TIME_GRAINS = new Set<TimeGrain>(['day', 'week', 'month', 'quarter', 'year']);

export function validateDashboardSpec(
  spec: DashboardSpec,
  columns: ColumnProfile[]
): DashboardSpec {
  const validCols = new Set(columns.map((c) => c.name));
  const colMap = new Map<string, ColumnProfile>(columns.map((c) => [c.name, c]));
  const colLower = new Map<string, string>(columns.map((c) => [c.name.toLowerCase(), c.name]));

  const numericCols = columns.filter((c) => c.semantic_type === 'numeric').map((c) => c.name);
  const catCols = columns.filter((c) => c.semantic_type === 'categorical').map((c) => c.name);
  const dateCols = columns.filter((c) => c.semantic_type === 'datetime').map((c) => c.name);

  const resolveCol = (col: string | null | undefined, fallback?: string | null): string | null => {
    if (col) {
      if (validCols.has(col)) return col;
      const lower = colLower.get(col.trim().toLowerCase());
      if (lower) return lower;
    }
    return fallback ?? null;
  };

  let dateColumn = spec.date_column ? resolveCol(spec.date_column, null) : null;
  if (!dateColumn && dateCols.length > 0) {
    dateColumn = dateCols[0];
  }

  let filterColumns: string[] = [];
  for (const fc of spec.filter_columns || []) {
    const resolved = resolveCol(fc, null);
    if (resolved && !filterColumns.includes(resolved)) {
      filterColumns.push(resolved);
    }
  }
  if (filterColumns.length === 0) {
    filterColumns = catCols.slice(0, 3);
  }
  filterColumns = filterColumns.slice(0, 6);

  const defaultNum = numericCols[0] ?? null;
  const seenKpiIds = new Set<string>();
  const validKpis: KpiSpec[] = [];

  for (let i = 0; i < (spec.kpis || []).slice(0, 8).length; i += 1) {
    const kpi = spec.kpis[i];
    let kId = String(kpi.id || `kpi_${i + 1}`).trim() || `kpi_${i + 1}`;
    if (seenKpiIds.has(kId)) kId = `${kId}_${i + 1}`;
    seenKpiIds.add(kId);

    const col = resolveCol(kpi.column, defaultNum);
    if (!col) continue;
    let agg: AggregationType = VALID_AGGS.has(kpi.aggregation) ? kpi.aggregation : 'sum';
    const profile = colMap.get(col);
    if (profile && profile.semantic_type !== 'numeric' && agg !== 'count' && agg !== 'count_distinct') {
      agg = 'count';
    }
    validKpis.push({
      id: kId,
      title: String(kpi.title || `${agg.toUpperCase()} ${col}`).slice(0, 80),
      column: col,
      aggregation: agg,
      format: kpi.format || guessValueFormat(col),
      comparison_date_column: resolveCol(kpi.comparison_date_column, dateColumn),
    });
  }

  if (validKpis.length === 0) {
    if (defaultNum) {
      validKpis.push({
        id: 'kpi_total_primary',
        title: `Total ${defaultNum.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
        column: defaultNum,
        aggregation: 'sum',
        format: guessValueFormat(defaultNum),
        comparison_date_column: dateColumn,
      });
    } else if (columns.length > 0) {
      validKpis.push({
        id: 'kpi_record_count',
        title: 'Total Records',
        column: columns[0].name,
        aggregation: 'count',
        format: 'number',
        comparison_date_column: null,
      });
    }
  }

  const seenChartIds = new Set<string>();
  const validCharts: ChartSpec[] = [];
  const defaultX = catCols[0] || dateColumn || (columns[0]?.name ?? null);

  for (let i = 0; i < (spec.charts || []).slice(0, 12).length; i += 1) {
    const chart = spec.charts[i];
    let cId = String(chart.id || `chart_${i + 1}`).trim() || `chart_${i + 1}`;
    if (seenChartIds.has(cId)) cId = `${cId}_${i + 1}`;
    seenChartIds.add(cId);

    const chartType: ChartType = VALID_CHART_TYPES.has(chart.chart_type)
      ? chart.chart_type
      : 'bar';

    let xCol = resolveCol(chart.x_column, defaultX);
    let yCol = resolveCol(chart.y_column, null);
    let agg: AggregationType = VALID_AGGS.has(chart.aggregation) ? chart.aggregation : 'sum';

    if (chartType === 'scatter') {
      if (numericCols.length >= 2) {
        if (!xCol || !numericCols.includes(xCol)) xCol = numericCols[0];
        if (!yCol || !numericCols.includes(yCol) || yCol === xCol) {
          yCol = numericCols.find((nc) => nc !== xCol) || numericCols[0];
        }
      } else {
        if (!xCol || !validCols.has(xCol)) xCol = numericCols[0] || defaultX;
        if (yCol && !validCols.has(yCol)) yCol = null;
      }
      agg = 'sum';
    } else if (chartType === 'histogram') {
      if (!xCol || !numericCols.includes(xCol)) {
        xCol = yCol && numericCols.includes(yCol) ? yCol : (numericCols[0] || defaultX);
      }
      yCol = null;
      agg = 'count';
    } else {
      if (!xCol) continue;
      if (yCol && !numericCols.includes(yCol)) {
        yCol = defaultNum;
      }
      if (!yCol && agg !== 'count' && agg !== 'count_distinct') {
        agg = 'count';
      }
    }

    if (!xCol) continue;

    let timeGrain = chart.time_grain && VALID_TIME_GRAINS.has(chart.time_grain)
      ? chart.time_grain
      : null;
    if ((chartType === 'line' || chartType === 'area') && !timeGrain) {
      const xProf = colMap.get(xCol);
      if (xProf?.semantic_type === 'datetime') {
        timeGrain = 'month';
      }
    }

    const bins = Math.max(4, Math.min(Number(chart.bins ?? 10) || 10, 30));
    const limit = Math.max(1, Math.min(Number(chart.limit ?? 12) || 12, 200));

    validCharts.push({
      id: cId,
      title: String(chart.title || `${yCol || 'Records'} by ${xCol}`).slice(0, 100),
      chart_type: chartType,
      x_column: xCol,
      y_column: yCol,
      aggregation: agg,
      time_grain: timeGrain,
      sort_by: chart.sort_by === 'label' ? 'label' : 'value',
      sort_order: chart.sort_order === 'asc' ? 'asc' : 'desc',
      limit,
      bins,
      width: chart.width === 2 ? 2 : 1,
      description: String(chart.description || '').slice(0, 300),
    });
  }

  const validFilters: DashboardFilterSpec[] = [];
  for (const f of spec.active_filters || []) {
    const resolved = resolveCol(f.column, null);
    if (resolved) {
      validFilters.push({
        column: resolved,
        operator: f.operator || 'in',
        values: Array.isArray(f.values) ? f.values : [],
      });
    }
  }

  return {
    title: String(spec.title || 'Analytics Dashboard').slice(0, 120),
    description: String(spec.description || '').slice(0, 400),
    date_column: dateColumn,
    filter_columns: filterColumns,
    kpis: validKpis,
    charts: validCharts,
    active_filters: validFilters,
  };
}
