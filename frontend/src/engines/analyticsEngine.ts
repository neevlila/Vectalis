import type {
  AggregationType,
  ChartSpec,
  ChartType,
  ColumnProfile,
  ComputedChart,
  ComputedDashboardPayload,
  ComputedKpi,
  DashboardFilterSpec,
  DashboardSpec,
  DatasetInsightsResponse,
  FilterOptionSet,
  KpiSpec,
  TimeGrain,
} from '@/types/api';
import {
  type CellValue,
  type TableRow,
  type TabularDataset,
  computeMedian,
  computePearsonCorrelation,
  formatEnUsNumber,
  formatMetricValue,
  guessValueFormat,
  normalizeDateIso,
  quantileLinear,
  roundTo,
} from './tableTypes';

export interface SqlRunner {
  tableName: string;
  query(sql: string): Promise<Record<string, unknown>[]>;
}

const VALID_CHART_TYPES = new Set<ChartType>([
  'bar',
  'line',
  'area',
  'pie',
  'donut',
  'scatter',
  'histogram',
  'table',
]);
const VALID_AGGS = new Set<AggregationType>([
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'count_distinct',
  'median',
]);
const VALID_TIME_GRAINS = new Set<TimeGrain>(['day', 'week', 'month', 'quarter', 'year']);

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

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

function buildWhereClause(
  columns: ColumnProfile[],
  filters: DashboardFilterSpec[],
  dateColumn?: string | null,
  dateFrom?: string | null,
  dateTo?: string | null
): { sql: string; colMap: Map<string, ColumnProfile> } {
  const colMap = new Map(columns.map((c) => [c.name, c]));
  const clauses: string[] = [];

  for (const flt of filters) {
    const prof = colMap.get(flt.column);
    if (!prof || !flt.values || flt.values.length === 0) continue;
    const colSql = quoteIdent(flt.column);

    if (prof.semantic_type === 'numeric') {
      const nums = flt.values.map((v) => Number(v)).filter((n) => Number.isFinite(n));
      if (nums.length === 0) continue;
      if (flt.operator === 'eq') {
        clauses.push(`CAST(${colSql} AS DOUBLE) = ${nums[0]}`);
      } else if (flt.operator === 'in') {
        clauses.push(`CAST(${colSql} AS DOUBLE) IN (${nums.join(', ')})`);
      } else if (flt.operator === 'gte') {
        clauses.push(`CAST(${colSql} AS DOUBLE) >= ${nums[0]}`);
      } else if (flt.operator === 'lte') {
        clauses.push(`CAST(${colSql} AS DOUBLE) <= ${nums[0]}`);
      } else if (flt.operator === 'between' && nums.length >= 2) {
        clauses.push(`CAST(${colSql} AS DOUBLE) BETWEEN ${nums[0]} AND ${nums[1]}`);
      }
    } else {
      const strs = flt.values.map((v) => String(v));
      if (flt.operator === 'eq') {
        clauses.push(`CAST(${colSql} AS VARCHAR) = ${sqlLiteral(strs[0])}`);
      } else if (flt.operator === 'in') {
        clauses.push(`CAST(${colSql} AS VARCHAR) IN (${strs.map(sqlLiteral).join(', ')})`);
      }
    }
  }

  if (dateColumn && colMap.has(dateColumn) && (dateFrom || dateTo)) {
    const dtSql = `TRY_CAST(${quoteIdent(dateColumn)} AS TIMESTAMP)`;
    if (dateFrom) {
      const startIso = normalizeDateIso(dateFrom) || dateFrom;
      clauses.push(`${dtSql} >= TIMESTAMP ${sqlLiteral(startIso)}`);
    }
    if (dateTo) {
      let endIso = normalizeDateIso(dateTo) || dateTo;
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo.trim())) {
        const dt = new Date(endIso);
        if (!Number.isNaN(dt.getTime())) {
          dt.setUTCHours(23, 59, 59, 999);
          endIso = dt.toISOString();
        }
      }
      clauses.push(`${dtSql} <= TIMESTAMP ${sqlLiteral(endIso)}`);
    }
  }

  return {
    sql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    colMap,
  };
}

export function filterTableRows(
  rows: TableRow[],
  columns: ColumnProfile[],
  filters: DashboardFilterSpec[],
  dateColumn?: string | null,
  dateFrom?: string | null,
  dateTo?: string | null
): TableRow[] {
  const colMap = new Map(columns.map((c) => [c.name, c]));
  const startMs = dateFrom ? Date.parse(normalizeDateIso(dateFrom) || dateFrom) : Number.NaN;
  let endMs = dateTo ? Date.parse(normalizeDateIso(dateTo) || dateTo) : Number.NaN;
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo.trim()) && Number.isFinite(endMs)) {
    endMs += 86_399_999; // Include whole UTC end day
  }

  return rows.filter((row) => {
    for (const flt of filters) {
      const prof = colMap.get(flt.column);
      if (!prof || !flt.values || flt.values.length === 0) continue;
      const cell = row[flt.column];
      if (cell === null || cell === undefined) return false;

      if (prof.semantic_type === 'numeric') {
        const cellNum = typeof cell === 'number' ? cell : Number(cell);
        const nums = flt.values.map((v) => Number(v)).filter((n) => Number.isFinite(n));
        if (!Number.isFinite(cellNum) || nums.length === 0) return false;
        if (flt.operator === 'eq' && cellNum !== nums[0]) return false;
        if (flt.operator === 'in' && !nums.includes(cellNum)) return false;
        if (flt.operator === 'gte' && cellNum < nums[0]) return false;
        if (flt.operator === 'lte' && cellNum > nums[0]) return false;
        if (flt.operator === 'between' && nums.length >= 2 && (cellNum < nums[0] || cellNum > nums[1])) {
          return false;
        }
      } else {
        const strs = flt.values.map((v) => String(v));
        const cellStr = String(cell);
        if (flt.operator === 'eq' && cellStr !== strs[0]) return false;
        if (flt.operator === 'in' && !strs.includes(cellStr)) return false;
      }
    }

    if (dateColumn && colMap.has(dateColumn) && (Number.isFinite(startMs) || Number.isFinite(endMs))) {
      const rawDt = row[dateColumn];
      if (rawDt === null || rawDt === undefined) return false;
      const iso = normalizeDateIso(rawDt) || String(rawDt);
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) return false;
      if (Number.isFinite(startMs) && ms < startMs) return false;
      if (Number.isFinite(endMs) && ms > endMs) return false;
    }

    return true;
  });
}

function aggSqlExpr(column: string, agg: AggregationType): string {
  const c = quoteIdent(column);
  switch (agg) {
    case 'sum':
      return `SUM(CAST(${c} AS DOUBLE))`;
    case 'avg':
      return `AVG(CAST(${c} AS DOUBLE))`;
    case 'min':
      return `MIN(CAST(${c} AS DOUBLE))`;
    case 'max':
      return `MAX(CAST(${c} AS DOUBLE))`;
    case 'median':
      return `MEDIAN(CAST(${c} AS DOUBLE))`;
    case 'count_distinct':
      return `COUNT(DISTINCT ${c})`;
    case 'count':
    default:
      return `COUNT(${c})`;
  }
}

function aggregateInMemory(values: CellValue[], agg: AggregationType): number | null {
  const nonNull = values.filter((v) => v !== null && v !== undefined);
  if (agg === 'count') return nonNull.length;
  if (agg === 'count_distinct') return new Set(nonNull.map((v) => String(v))).size;
  const nums = nonNull
    .map((v) => (typeof v === 'number' ? v : Number(v)))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return null;
  if (agg === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (agg === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (agg === 'min') return Math.min(...nums);
  if (agg === 'max') return Math.max(...nums);
  if (agg === 'median') return computeMedian(nums);
  return null;
}

function truncateDateBucket(isoStr: string, grain: TimeGrain): { sortKey: string; label: string } {
  const d = new Date(isoStr);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0..11
  const day = d.getUTCDate();

  if (grain === 'year') {
    return { sortKey: `${y}`, label: `${y}` };
  }
  if (grain === 'quarter') {
    const qMonth = Math.floor(m / 3) * 3 + 1;
    const key = `${y}-${String(qMonth).padStart(2, '0')}-01`;
    return { sortKey: key, label: `${y}-${String(qMonth).padStart(2, '0')}` };
  }
  if (grain === 'day') {
    const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { sortKey: key, label: key };
  }
  if (grain === 'week') {
    // ISO week Monday start (matching DuckDB DATE_TRUNC('week', ...))
    const temp = new Date(Date.UTC(y, m, day));
    const dayOfWeek = (temp.getUTCDay() + 6) % 7; // Mon=0..Sun=6
    temp.setUTCDate(temp.getUTCDate() - dayOfWeek);
    const key = temp.toISOString().slice(0, 10);
    return { sortKey: key, label: key };
  }
  // month default
  const monthStr = `${y}-${String(m + 1).padStart(2, '0')}`;
  return { sortKey: `${monthStr}-01`, label: monthStr };
}

function buildHistogramFromNumbers(
  nums: number[],
  chart: ChartSpec
): ComputedChart {
  const bins = Math.max(4, Math.min(Number(chart.bins ?? 10) || 10, 30));
  if (nums.length === 0) {
    return {
      id: chart.id,
      title: chart.title,
      chart_type: 'histogram',
      x_column: chart.x_column,
      y_column: null,
      aggregation: 'count',
      width: chart.width,
      description: chart.description || '',
      categories: [],
      series: [{ name: 'Count', data: [] }],
      rows: [],
      columns: ['bin_range', 'count'],
      total_points: 0,
      bins,
    };
  }

  let minV = nums[0];
  let maxV = nums[0];
  for (const n of nums) {
    if (n < minV) minV = n;
    if (n > maxV) maxV = n;
  }

  if (maxV === minV) {
    return {
      id: chart.id,
      title: chart.title,
      chart_type: 'histogram',
      x_column: chart.x_column,
      y_column: null,
      aggregation: 'count',
      width: chart.width,
      description: chart.description || '',
      categories: [formatEnUsNumber(minV, 2)],
      series: [{ name: 'Count', data: [nums.length] }],
      rows: [{ bin_range: formatEnUsNumber(minV, 2), count: nums.length }],
      columns: ['bin_range', 'count'],
      total_points: nums.length,
      bins,
    };
  }

  const step = (maxV - minV) / bins;
  const counts = new Array<number>(bins).fill(0);
  for (const val of nums) {
    let idx = Math.floor((val - minV) / step);
    if (idx < 0) idx = 0;
    if (idx >= bins) idx = bins - 1;
    counts[idx] += 1;
  }

  const categories: string[] = [];
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < bins; i += 1) {
    const left = minV + i * step;
    const right = i === bins - 1 ? maxV : minV + (i + 1) * step;
    const label = `${formatEnUsNumber(left, 1)}\u2013${formatEnUsNumber(right, 1)}`;
    categories.push(label);
    rows.push({ bin_range: label, count: counts[i] });
  }

  return {
    id: chart.id,
    title: chart.title,
    chart_type: 'histogram',
    x_column: chart.x_column,
    y_column: null,
    aggregation: 'count',
    width: chart.width,
    description: chart.description || '',
    categories,
    series: [{ name: 'Count', data: counts }],
    rows,
    columns: ['bin_range', 'count'],
    total_points: nums.length,
    bins,
  };
}

async function computeKpi(
  kpi: KpiSpec,
  filteredRows: TableRow[],
  columns: ColumnProfile[],
  whereSql: string,
  runner?: SqlRunner
): Promise<ComputedKpi> {
  const validCols = new Set(columns.map((c) => c.name));
  const fallbackCol = kpi.column && validCols.has(kpi.column) ? kpi.column : columns[0]?.name || '';
  if (!fallbackCol || filteredRows.length === 0) {
    return {
      id: kpi.id,
      title: kpi.title,
      value: null,
      formatted_value: '—',
      format: kpi.format,
      column: fallbackCol || kpi.column,
      aggregation: kpi.aggregation,
    };
  }

  let val: number | null = null;
  if (runner) {
    const sql = `SELECT ${aggSqlExpr(fallbackCol, kpi.aggregation)} AS val FROM ${quoteIdent(runner.tableName)} ${whereSql}`;
    const res = await runner.query(sql);
    const raw = res[0]?.val;
    val = raw === null || raw === undefined ? null : Number(raw);
    if (val !== null && !Number.isFinite(val)) val = null;
  } else {
    val = aggregateInMemory(filteredRows.map((r) => r[fallbackCol]), kpi.aggregation);
  }

  if (val !== null) {
    val = roundTo(val, 2);
  }

  let deltaPct: number | null = null;
  let deltaLabel: string | null = null;
  const dateCol = kpi.comparison_date_column;

  if (dateCol && validCols.has(dateCol) && kpi.aggregation !== 'count_distinct') {
    let bucketPairs: { period: string; val: number }[] = [];
    if (runner) {
      const colExpr = quoteIdent(dateCol);
      const valExpr = aggSqlExpr(fallbackCol, kpi.aggregation);
      const periodSql = `
        SELECT DATE_TRUNC('month', TRY_CAST(${colExpr} AS TIMESTAMP)) AS period, ${valExpr} AS val
        FROM ${quoteIdent(runner.tableName)}
        ${whereSql ? `${whereSql} AND` : 'WHERE'} TRY_CAST(${colExpr} AS TIMESTAMP) IS NOT NULL
        GROUP BY 1 ORDER BY 1 ASC
      `;
      const rows = await runner.query(periodSql);
      bucketPairs = rows
        .filter((r) => r.period !== null && r.val !== null && Number.isFinite(Number(r.val)))
        .map((r) => ({ period: String(r.period), val: Number(r.val) }));
    } else {
      const grouped = new Map<string, CellValue[]>();
      for (const r of filteredRows) {
        const dt = r[dateCol];
        if (!dt) continue;
        const iso = normalizeDateIso(dt);
        if (!iso) continue;
        const { sortKey } = truncateDateBucket(iso, 'month');
        const list = grouped.get(sortKey) || [];
        list.push(r[fallbackCol]);
        grouped.set(sortKey, list);
      }
      bucketPairs = Array.from(grouped.keys())
        .sort((a, b) => a.localeCompare(b))
        .map((period) => ({
          period,
          val: aggregateInMemory(grouped.get(period) || [], kpi.aggregation) ?? Number.NaN,
        }))
        .filter((item) => Number.isFinite(item.val));
    }

    if (bucketPairs.length >= 2) {
      const prev = bucketPairs[bucketPairs.length - 2].val;
      const curr = bucketPairs[bucketPairs.length - 1].val;
      if (prev !== 0 && Number.isFinite(prev) && Number.isFinite(curr)) {
        deltaPct = roundTo(((curr - prev) / Math.abs(prev)) * 100, 1);
        deltaLabel = 'vs prior month';
      }
    }
  }

  return {
    id: kpi.id,
    title: kpi.title,
    value: val,
    formatted_value: formatMetricValue(val, kpi.format),
    format: kpi.format,
    delta_pct: deltaPct,
    delta_label: deltaLabel,
    column: fallbackCol,
    aggregation: kpi.aggregation,
  };
}

async function computeChart(
  chart: ChartSpec,
  filteredRows: TableRow[],
  columns: ColumnProfile[],
  whereSql: string,
  runner?: SqlRunner
): Promise<ComputedChart> {
  const colMap = new Map(columns.map((c) => [c.name, c]));
  const numericCols = columns.filter((c) => c.semantic_type === 'numeric').map((c) => c.name);
  const base: ComputedChart = {
    id: chart.id,
    title: chart.title,
    chart_type: chart.chart_type,
    x_column: chart.x_column,
    y_column: chart.y_column ?? null,
    aggregation: chart.aggregation,
    width: chart.width,
    description: chart.description || '',
    categories: [],
    series: [],
    rows: [],
    columns: [],
    total_points: 0,
    bins: chart.bins || 10,
  };

  if (filteredRows.length === 0) return base;

  // Table view
  if (chart.chart_type === 'table') {
    const chosenCols: string[] = [];
    if (colMap.has(chart.x_column)) chosenCols.push(chart.x_column);
    if (chart.y_column && colMap.has(chart.y_column) && !chosenCols.includes(chart.y_column)) {
      chosenCols.push(chart.y_column);
    }
    for (const c of columns) {
      if (!chosenCols.includes(c.name) && chosenCols.length < 6) {
        chosenCols.push(c.name);
      }
    }
    const sliced = filteredRows.slice(0, chart.limit);
    const rows = sliced.map((r) => {
      const obj: Record<string, unknown> = {};
      for (const col of chosenCols) obj[col] = r[col] ?? null;
      return obj;
    });
    return {
      ...base,
      columns: chosenCols,
      rows,
      total_points: rows.length,
    };
  }

  // Histogram view
  if (chart.chart_type === 'histogram') {
    let targetCol: string | null = null;
    if (chart.x_column && numericCols.includes(chart.x_column)) targetCol = chart.x_column;
    else if (chart.y_column && numericCols.includes(chart.y_column)) targetCol = chart.y_column;
    else if (numericCols.length > 0) targetCol = numericCols[0];

    if (!targetCol) {
      return {
        ...base,
        validation_error: 'Histogram requires at least one numeric column.',
      };
    }

    let nums: number[] = [];
    if (runner) {
      const colSql = quoteIdent(targetCol);
      const q = `SELECT CAST(${colSql} AS DOUBLE) AS val FROM ${quoteIdent(runner.tableName)} ${whereSql ? `${whereSql} AND` : 'WHERE'} ${colSql} IS NOT NULL`;
      const res = await runner.query(q);
      nums = res.map((r) => Number(r.val)).filter((n) => Number.isFinite(n));
    } else {
      nums = filteredRows
        .map((r) => r[targetCol!])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    }
    return buildHistogramFromNumbers(nums, { ...chart, x_column: targetCol });
  }

  // Scatter plot view
  if (chart.chart_type === 'scatter') {
    if (numericCols.length < 2) {
      return {
        ...base,
        validation_error: 'Scatter plot requires at least 2 numerical columns in the dataset.',
      };
    }
    let xCol = numericCols.includes(chart.x_column) ? chart.x_column : numericCols[0];
    let yCol = chart.y_column && numericCols.includes(chart.y_column) ? chart.y_column : numericCols[1];
    if (xCol === yCol) {
      yCol = numericCols.find((nc) => nc !== xCol) || numericCols[1];
    }

    let points: [number, number][] = [];
    if (runner) {
      const xSql = quoteIdent(xCol);
      const ySql = quoteIdent(yCol);
      const q = `SELECT CAST(${xSql} AS DOUBLE) AS x, CAST(${ySql} AS DOUBLE) AS y FROM ${quoteIdent(runner.tableName)} ${whereSql ? `${whereSql} AND` : 'WHERE'} ${xSql} IS NOT NULL AND ${ySql} IS NOT NULL LIMIT 500`;
      const res = await runner.query(q);
      points = res
        .filter((r) => Number.isFinite(Number(r.x)) && Number.isFinite(Number(r.y)))
        .map((r) => [roundTo(Number(r.x), 4), roundTo(Number(r.y), 4)]);
    } else {
      for (const r of filteredRows) {
        const xv = r[xCol];
        const yv = r[yCol];
        if (typeof xv === 'number' && typeof yv === 'number' && Number.isFinite(xv) && Number.isFinite(yv)) {
          points.push([roundTo(xv, 4), roundTo(yv, 4)]);
          if (points.length >= 500) break;
        }
      }
    }

    const rows = points.map(([x, y]) => ({ [xCol]: x, [yCol]: y }));
    return {
      ...base,
      x_column: xCol,
      y_column: yCol,
      series: [{ name: `${yCol} vs ${xCol}`, data: points }],
      rows,
      columns: [xCol, yCol],
      total_points: points.length,
    };
  }

  // Categorical / Datetime Aggregation Charts (bar, line, area, pie, donut)
  if (!colMap.has(chart.x_column)) return base;

  const yCol = chart.y_column && colMap.has(chart.y_column) ? chart.y_column : null;
  let agg: AggregationType = chart.aggregation;
  let targetMetricCol = yCol;
  if (!yCol) {
    agg = 'count';
    targetMetricCol = chart.x_column;
  }

  const xProf = colMap.get(chart.x_column)!;
  const isTimeSeries = xProf.semantic_type === 'datetime' || chart.time_grain !== null;

  if (isTimeSeries && xProf.semantic_type === 'datetime') {
    const grain: TimeGrain = chart.time_grain || 'month';
    let entries: { bucket: string; label: string; metric: number }[] = [];

    if (runner) {
      const xExpr = quoteIdent(chart.x_column);
      const valExpr = aggSqlExpr(targetMetricCol!, agg);
      const fmtMap: Record<TimeGrain, string> = {
        day: '%Y-%m-%d',
        week: '%Y-%m-%d',
        month: '%Y-%m',
        quarter: '%Y-%m',
        year: '%Y',
      };
      const q = `
        SELECT DATE_TRUNC('${grain}', TRY_CAST(${xExpr} AS TIMESTAMP)) AS bucket, ${valExpr} AS metric
        FROM ${quoteIdent(runner.tableName)}
        ${whereSql ? `${whereSql} AND` : 'WHERE'} TRY_CAST(${xExpr} AS TIMESTAMP) IS NOT NULL
        GROUP BY 1 ORDER BY 1 ASC LIMIT 120
      `;
      const res = await runner.query(q);
      entries = res
        .filter((r) => r.bucket !== null)
        .map((r) => {
          const iso = normalizeDateIso(r.bucket) || String(r.bucket);
          const { sortKey, label } = truncateDateBucket(iso, grain);
          void fmtMap;
          const mVal = r.metric === null || r.metric === undefined ? 0 : roundTo(Number(r.metric), 2);
          return { bucket: sortKey, label, metric: Number.isFinite(mVal) ? mVal : 0 };
        });
    } else {
      const grouped = new Map<string, { label: string; vals: CellValue[] }>();
      for (const r of filteredRows) {
        const dt = r[chart.x_column];
        if (!dt) continue;
        const iso = normalizeDateIso(dt);
        if (!iso) continue;
        const { sortKey, label } = truncateDateBucket(iso, grain);
        const existing = grouped.get(sortKey) || { label, vals: [] };
        existing.vals.push(r[targetMetricCol!]);
        grouped.set(sortKey, existing);
      }
      entries = Array.from(grouped.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(0, 120)
        .map(([bucket, item]) => ({
          bucket,
          label: item.label,
          metric: roundTo(aggregateInMemory(item.vals, agg) ?? 0, 2),
        }));
    }

    const categories = entries.map((e) => e.label);
    const values = entries.map((e) => e.metric);
    const seriesName = yCol ? `${agg.toUpperCase()}(${yCol})` : 'Count';
    const rows = entries.map((e) => ({ [chart.x_column]: e.label, [seriesName]: e.metric }));
    return {
      ...base,
      categories,
      series: [{ name: seriesName, data: values }],
      rows,
      columns: [chart.x_column, seriesName],
      total_points: categories.length,
    };
  }

  // Categorical dimension
  let catEntries: { cat: string; metric: number }[] = [];
  if (runner) {
    const xSql = quoteIdent(chart.x_column);
    const valExpr = aggSqlExpr(targetMetricCol!, agg);
    const orderCol = chart.sort_by === 'label' ? '1' : '2';
    const orderDir = chart.sort_order === 'asc' ? 'ASC' : 'DESC';
    const q = `
      SELECT COALESCE(CAST(${xSql} AS VARCHAR), 'Unknown') AS cat, ${valExpr} AS metric
      FROM ${quoteIdent(runner.tableName)}
      ${whereSql}
      GROUP BY 1 ORDER BY ${orderCol} ${orderDir} NULLS LAST LIMIT ${chart.limit}
    `;
    const res = await runner.query(q);
    catEntries = res.map((r) => ({
      cat: String(r.cat ?? 'Unknown'),
      metric: r.metric === null || r.metric === undefined ? 0 : roundTo(Number(r.metric), 2),
    }));
  } else {
    const grouped = new Map<string, CellValue[]>();
    for (const r of filteredRows) {
      const rawCat = r[chart.x_column];
      const cat = rawCat === null || rawCat === undefined ? 'Unknown' : String(rawCat);
      const list = grouped.get(cat) || [];
      list.push(r[targetMetricCol!]);
      grouped.set(cat, list);
    }
    catEntries = Array.from(grouped.entries()).map(([cat, vals]) => ({
      cat,
      metric: roundTo(aggregateInMemory(vals, agg) ?? 0, 2),
    }));
    catEntries.sort((a, b) => {
      if (chart.sort_by === 'label') {
        return chart.sort_order === 'asc'
          ? a.cat.localeCompare(b.cat)
          : b.cat.localeCompare(a.cat);
      }
      return chart.sort_order === 'asc' ? a.metric - b.metric : b.metric - a.metric;
    });
    catEntries = catEntries.slice(0, chart.limit);
  }

  const categories = catEntries.map((e) => e.cat);
  const values = catEntries.map((e) => e.metric);
  const seriesName = yCol ? `${agg.toUpperCase()}(${yCol})` : 'Count';
  const rows = catEntries.map((e) => ({ [chart.x_column]: e.cat, [seriesName]: e.metric }));

  return {
    ...base,
    categories,
    series: [{ name: seriesName, data: values }],
    rows,
    columns: [chart.x_column, seriesName],
    total_points: categories.length,
  };
}

export async function computeDashboardPayload(
  table: TabularDataset,
  columns: ColumnProfile[],
  spec: DashboardSpec,
  runner?: SqlRunner,
  dateFrom?: string | null,
  dateTo?: string | null
): Promise<ComputedDashboardPayload> {
  const safeSpec = validateDashboardSpec(spec, columns);
  const totalRows = table.rows.length;
  const filteredRows = filterTableRows(
    table.rows,
    columns,
    safeSpec.active_filters,
    safeSpec.date_column,
    dateFrom,
    dateTo
  );

  const { sql: whereSql } = buildWhereClause(
    columns,
    safeSpec.active_filters,
    safeSpec.date_column,
    dateFrom,
    dateTo
  );

  const kpis: ComputedKpi[] = [];
  for (const kpi of safeSpec.kpis) {
    kpis.push(await computeKpi(kpi, filteredRows, columns, whereSql, runner));
  }

  const charts: ComputedChart[] = [];
  for (const ch of safeSpec.charts) {
    charts.push(await computeChart(ch, filteredRows, columns, whereSql, runner));
  }

  const colMap = new Map(columns.map((c) => [c.name, c]));
  const filterOptions: FilterOptionSet[] = [];
  for (const fc of safeSpec.filter_columns) {
    const prof = colMap.get(fc);
    if (!prof) continue;
    if (prof.semantic_type === 'numeric' || prof.semantic_type === 'datetime') {
      filterOptions.push({
        column: fc,
        semantic_type: prof.semantic_type,
        values: [],
        min_value: prof.min_value,
        max_value: prof.max_value,
      });
    } else {
      const distinctVals: string[] = [];
      const seen = new Set<string>();
      for (const r of table.rows) {
        const v = r[fc];
        if (v === null || v === undefined) continue;
        const s = String(v);
        if (!seen.has(s)) {
          seen.add(s);
          distinctVals.push(s);
          if (distinctVals.length >= 50) break;
        }
      }
      filterOptions.push({
        column: fc,
        semantic_type: prof.semantic_type,
        values: distinctVals,
      });
    }
  }

  const topKpi = kpis
    .slice(0, 3)
    .map((k) => `${k.title}: ${k.formatted_value}`)
    .join('; ');
  const summary = `Analyzed ${filteredRows.length.toLocaleString('en-US')} of ${totalRows.toLocaleString('en-US')} records${
    topKpi ? ` | Key metrics: ${topKpi}` : ''
  }.`;

  return {
    kpis,
    charts,
    filter_options: filterOptions,
    filtered_row_count: filteredRows.length,
    total_row_count: totalRows,
    executive_summary: summary,
  };
}

export function computeDatasetInsights(
  datasetId: string,
  table: TabularDataset,
  columns: ColumnProfile[]
): DatasetInsightsResponse {
  const numericCols = columns.filter((c) => c.semantic_type === 'numeric').map((c) => c.name);
  const catCols = columns.filter((c) => c.semantic_type === 'categorical').map((c) => c.name);
  const dateCols = columns.filter((c) => c.semantic_type === 'datetime').map((c) => c.name);

  const outliers: DatasetInsightsResponse['outliers'] = [];
  const findings: string[] = [];

  for (const col of numericCols.slice(0, 8)) {
    const nums = table.rows
      .map((r) => r[col])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (nums.length < 8) continue;
    const sorted = [...nums].sort((a, b) => a - b);
    const q1 = quantileLinear(sorted, 0.25);
    const q3 = quantileLinear(sorted, 0.75);
    const iqr = q3 - q1;
    if (iqr <= 0) continue;
    const lower = q1 - 1.5 * iqr;
    const upper = q3 + 1.5 * iqr;
    const found = nums.filter((v) => v < lower || v > upper);
    if (found.length > 0) {
      outliers.push({
        column: col,
        outlier_count: found.length,
        lower_bound: roundTo(lower, 2),
        upper_bound: roundTo(upper, 2),
        sample_outliers: found.slice(0, 5).map((v) => roundTo(v, 2)),
      });
      findings.push(
        `Detected ${found.length} statistical outlier(s) in '${col}' outside [${roundTo(lower, 2).toLocaleString('en-US')}, ${roundTo(upper, 2).toLocaleString('en-US')}].`
      );
    }
  }

  const correlations: DatasetInsightsResponse['correlations'] = [];
  if (numericCols.length >= 2) {
    const colsToCheck = numericCols.slice(0, 8);
    for (let i = 0; i < colsToCheck.length; i += 1) {
      for (let j = i + 1; j < colsToCheck.length; j += 1) {
        const ca = colsToCheck[i];
        const cb = colsToCheck[j];
        const xs: number[] = [];
        const ys: number[] = [];
        for (const r of table.rows) {
          const a = r[ca];
          const b = r[cb];
          if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
            xs.push(a);
            ys.push(b);
          }
        }
        const rVal = computePearsonCorrelation(xs, ys);
        if (rVal !== null && Math.abs(rVal) >= 0.4) {
          const rounded = roundTo(rVal, 3);
          const strength = Math.abs(rounded) >= 0.7 ? 'strong' : 'moderate';
          correlations.push({
            column_a: ca,
            column_b: cb,
            pearson_r: rounded,
            strength,
          });
          findings.push(
            `${strength.charAt(0).toUpperCase() + strength.slice(1)} ${
              rounded > 0 ? 'positive' : 'negative'
            } correlation between '${ca}' and '${cb}' (r = ${rounded}).`
          );
        }
      }
    }
  }

  const periodComparisons: DatasetInsightsResponse['period_comparisons'] = [];
  if (dateCols.length > 0 && numericCols.length > 0) {
    const dcol = dateCols[0];
    const mcol = numericCols[0];
    const grouped = new Map<string, number>();
    for (const r of table.rows) {
      const dt = r[dcol];
      const mv = r[mcol];
      if (!dt || typeof mv !== 'number' || !Number.isFinite(mv)) continue;
      const iso = normalizeDateIso(dt);
      if (!iso) continue;
      const { label } = truncateDateBucket(iso, 'month');
      grouped.set(label, (grouped.get(label) || 0) + mv);
    }
    const orderedMonths = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));
    if (orderedMonths.length >= 2) {
      const prevM = orderedMonths[orderedMonths.length - 2];
      const currM = orderedMonths[orderedMonths.length - 1];
      const prevV = grouped.get(prevM)!;
      const currV = grouped.get(currM)!;
      const pct = prevV !== 0 ? roundTo(((currV - prevV) / Math.abs(prevV)) * 100, 2) : null;
      periodComparisons.push({
        date_column: dcol,
        metric_column: mcol,
        current_period: currM,
        previous_period: prevM,
        current_value: roundTo(currV, 2),
        previous_value: roundTo(prevV, 2),
        pct_change: pct,
      });
      if (pct !== null) {
        findings.push(
          `'${mcol}' changed by ${pct >= 0 ? '+' : ''}${pct}% from ${prevM} (${formatEnUsNumber(prevV, 2)}) to ${currM} (${formatEnUsNumber(currV, 2)}).`
        );
      }
    }
  }

  if (catCols.length > 0 && numericCols.length > 0) {
    const ccol = catCols[0];
    const mcol = numericCols[0];
    const totals = new Map<string, number>();
    for (const r of table.rows) {
      const cat = r[ccol];
      const mv = r[mcol];
      if (cat === null || cat === undefined || typeof mv !== 'number' || !Number.isFinite(mv)) continue;
      const k = String(cat);
      totals.set(k, (totals.get(k) || 0) + mv);
    }
    let bestCat: string | null = null;
    let bestVal = -Infinity;
    for (const [k, v] of totals.entries()) {
      if (v > bestVal) {
        bestVal = v;
        bestCat = k;
      }
    }
    if (bestCat !== null) {
      findings.push(
        `Top performer by '${mcol}' in '${ccol}' is '${bestCat}' (${formatEnUsNumber(bestVal, 2)}).`
      );
    }
  }

  if (findings.length === 0) {
    findings.push(
      `Dataset profiled with ${table.rows.length.toLocaleString('en-US')} rows across ${columns.length} columns.`
    );
  }

  return {
    dataset_id: datasetId,
    key_findings: findings,
    outliers,
    correlations: correlations.slice(0, 8),
    period_comparisons: periodComparisons,
    reranked_by_nvidia: false,
  };
}
