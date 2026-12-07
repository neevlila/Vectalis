import { describe, expect, it } from 'vitest';
import {
  computeDashboardPayload,
  computeDatasetInsights,
  validateDashboardSpec,
} from '@/engines/analyticsEngine';
import {
  applyCleaningActionToTable,
  getTablePreview,
  parseRawBytesToTable,
  profileTable,
} from '@/engines/ingestionEngine';
import { DatasetValidationError } from '@/engines/tableTypes';
import type { DashboardSpec } from '@/types/api';

const SAMPLE_CSV = [
  'order_date,region,category,revenue,cost,profit,active',
  '2025-01-05,West,Software,1000,600,400,true',
  '2025-01-12,East,Hardware,800,500,300,true',
  '2025-01-20,West,Services,200,100,100,false',
  '2025-02-02,West,Software,1500,900,600,true',
  '2025-02-14,West,Hardware,900,600,300,true',
  '2025-02-20,West,Services,600,500,100,true',
].join('\n');

const encode = (text: string) => new TextEncoder().encode(text);

describe('Browser Analytics Engine — Python Reference Parity', () => {
  it('profiles schema types and summary stats identically to ingestion_engine.py', async () => {
    const table = await parseRawBytesToTable(encode(SAMPLE_CSV), 'sales.csv', 'csv');
    const { columns, quality } = profileTable(table);

    expect(table.rows).toHaveLength(6);
    expect(columns).toHaveLength(7);
    expect(quality.duplicate_rows).toBe(0);
    expect(quality.completeness_score).toBe(100);

    const byName = new Map(columns.map((c) => [c.name, c]));
    expect(byName.get('order_date')?.semantic_type).toBe('datetime');
    expect(byName.get('region')?.semantic_type).toBe('categorical');
    expect(byName.get('revenue')?.semantic_type).toBe('numeric');
    expect(byName.get('profit')?.semantic_type).toBe('numeric');
    expect(byName.get('active')?.semantic_type).toBe('boolean');

    expect(byName.get('revenue')?.mean_value).toBe(833.3333);
    expect(byName.get('revenue')?.median_value).toBe(850);
    expect(byName.get('revenue')?.min_value).toBe(200);
    expect(byName.get('revenue')?.max_value).toBe(1500);
  });

  it('computes exact KPI totals, MoM deltas, category sums, and filtered payloads matching test_engines.py', async () => {
    const table = await parseRawBytesToTable(encode(SAMPLE_CSV), 'sales.csv', 'csv');
    const { columns } = profileTable(table);

    const spec: DashboardSpec = {
      title: 'Sales Overview',
      description: 'Test spec',
      date_column: 'order_date',
      filter_columns: ['region', 'category'],
      kpis: [
        {
          id: 'k1',
          title: 'Total Revenue',
          column: 'revenue',
          aggregation: 'sum',
          format: 'currency',
          comparison_date_column: 'order_date',
        },
        {
          id: 'k2',
          title: 'Total Profit',
          column: 'profit',
          aggregation: 'sum',
          format: 'currency',
          comparison_date_column: 'order_date',
        },
      ],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Region',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          sort_by: 'value',
          sort_order: 'desc',
          limit: 10,
          width: 1,
        },
        {
          id: 'c2',
          title: 'Monthly Revenue Trend',
          chart_type: 'line',
          x_column: 'order_date',
          y_column: 'revenue',
          aggregation: 'sum',
          time_grain: 'month',
          sort_by: 'label',
          sort_order: 'asc',
          limit: 24,
          width: 2,
        },
        {
          id: 'c3',
          title: 'Revenue Distribution',
          chart_type: 'histogram',
          x_column: 'revenue',
          aggregation: 'count',
          sort_by: 'label',
          sort_order: 'asc',
          limit: 10,
          bins: 4,
          width: 1,
        },
        {
          id: 'c4',
          title: 'Profit vs Revenue',
          chart_type: 'scatter',
          x_column: 'revenue',
          y_column: 'profit',
          aggregation: 'sum',
          sort_by: 'value',
          sort_order: 'desc',
          limit: 100,
          width: 1,
        },
      ],
      active_filters: [],
    };

    const payload = await computeDashboardPayload(table, columns, spec);
    expect(payload.total_row_count).toBe(6);
    expect(payload.filtered_row_count).toBe(6);
    expect(payload.kpis[0].value).toBe(5000);
    expect(payload.kpis[0].formatted_value).toBe('$5,000.00');
    expect(payload.kpis[0].delta_pct).toBe(50);
    expect(payload.kpis[1].value).toBe(1800);

    const regionChart = payload.charts.find((c) => c.id === 'c1')!;
    expect(regionChart.categories[0]).toBe('West');
    expect(regionChart.series[0].data[0]).toBe(4200);

    const trendChart = payload.charts.find((c) => c.id === 'c2')!;
    expect(trendChart.categories).toEqual(['2025-01', '2025-02']);
    expect(trendChart.series[0].data).toEqual([2000, 3000]);

    const histChart = payload.charts.find((c) => c.id === 'c3')!;
    expect(histChart.categories).toHaveLength(4);
    expect(histChart.total_points).toBe(6);

    const scatterChart = payload.charts.find((c) => c.id === 'c4')!;
    expect(scatterChart.total_points).toBe(6);
    expect(scatterChart.validation_error).toBeUndefined();

    // Filtered query matching test_engines.py
    const filteredSpec: DashboardSpec = {
      ...spec,
      active_filters: [{ column: 'region', operator: 'in', values: ['East'] }],
    };
    const eastPayload = await computeDashboardPayload(table, columns, filteredSpec);
    expect(eastPayload.filtered_row_count).toBe(1);
    expect(eastPayload.kpis[0].value).toBe(800);

    // Date range filter
    const janPayload = await computeDashboardPayload(table, columns, spec, undefined, '2025-01-01', '2025-01-31');
    expect(janPayload.filtered_row_count).toBe(3);
    expect(janPayload.kpis[0].value).toBe(2000);
  });

  it('computes dataset insights (period change, Pearson correlations, top performer)', async () => {
    const table = await parseRawBytesToTable(encode(SAMPLE_CSV), 'sales.csv', 'csv');
    const { columns } = profileTable(table);
    const insights = computeDatasetInsights('ds-1', table, columns);

    expect(insights.period_comparisons).toHaveLength(1);
    expect(insights.period_comparisons[0].pct_change).toBe(50);
    expect(insights.correlations.some((c) => c.strength === 'strong' && c.pearson_r > 0.8)).toBe(true);
    expect(insights.key_findings.some((f) => f.includes('West'))).toBe(true);
  });

  it('supports interactive cleaning actions, preview pagination, and revert_to_raw', async () => {
    const dirtyCsv = [
      'name,revenue,revenue',
      'Alpha,"$1,000.00",10',
      'Alpha,"$1,000.00",10',
      'Beta,,20',
      ',300,30',
    ].join('\n');

    const raw = await parseRawBytesToTable(encode(dirtyCsv), 'dirty.csv', 'csv');
    expect(raw.columnNames).toEqual(['name', 'revenue', 'revenue_2']);
    expect(raw.semanticTypes.revenue).toBe('numeric');

    const deduped = applyCleaningActionToTable(raw, 'drop_duplicates');
    expect(deduped.rows).toHaveLength(3);

    const imputed = applyCleaningActionToTable(deduped, 'fill_missing_median', 'revenue');
    expect(imputed.rows[1].revenue).toBe(650);

    const modeFilled = applyCleaningActionToTable(imputed, 'fill_missing_mode', 'name');
    expect(modeFilled.rows[2].name).toBe('Alpha');

    const preview = getTablePreview(modeFilled, 'ds-dirty', 1, 2);
    expect(preview.total_rows).toBe(3);
    expect(preview.total_pages).toBe(2);
    expect(preview.rows).toHaveLength(2);

    const reverted = applyCleaningActionToTable(modeFilled, 'revert_to_raw', null, raw);
    expect(reverted.rows).toHaveLength(4);
  });

  it('rejects empty files, invalid magic bytes, and guards scatter specs without 2 numeric cols', async () => {
    await expect(parseRawBytesToTable(new Uint8Array(), 'empty.csv', 'csv')).rejects.toThrow(
      DatasetValidationError
    );
    await expect(parseRawBytesToTable(encode('not-a-zip'), 'bad.xlsx', 'xlsx')).rejects.toThrow(
      DatasetValidationError
    );

    const singleNumCsv = 'region,revenue\nWest,100\nEast,200';
    const singleTable = await parseRawBytesToTable(encode(singleNumCsv), 'single.csv', 'csv');
    const { columns } = profileTable(singleTable);
    const spec = validateDashboardSpec(
      {
        title: 'Scatter Guard',
        description: '',
        filter_columns: [],
        kpis: [],
        charts: [
          {
            id: 'sc1',
            title: 'Invalid Scatter',
            chart_type: 'scatter',
            x_column: 'revenue',
            y_column: 'revenue',
            aggregation: 'sum',
            sort_by: 'value',
            sort_order: 'desc',
            limit: 100,
            width: 1,
          },
        ],
        active_filters: [],
      },
      columns
    );
    const payload = await computeDashboardPayload(singleTable, columns, spec);
    expect(payload.charts[0].validation_error).toMatch(/at least 2 numerical columns/i);
  });

  it('normalizes numeric epoch timestamps (e.g. DuckDB Arrow DATE_TRUNC) without NaN-NaN dates', async () => {
    const { normalizeDateIso } = await import('@/engines/tableTypes');
    const janEpoch = Date.UTC(2025, 0, 1);
    const febEpoch = Date.UTC(2025, 1, 1);

    expect(normalizeDateIso(janEpoch)).toBe('2025-01-01T00:00:00.000Z');
    expect(normalizeDateIso(febEpoch)).toBe('2025-02-01T00:00:00.000Z');
    expect(normalizeDateIso(Number.NaN)).toBeNull();

    // Verify strftime SQL query shape + simulated numeric-epoch in-memory fallback (regression guard for AUD-01)
    const table = await parseRawBytesToTable(encode(SAMPLE_CSV), 'sales.csv', 'csv');
    const numericEpochTable = {
      ...table,
      rows: table.rows.map((r) => ({
        ...r,
        order_date: Date.parse(String(r.order_date)),
      })),
    };
    const { columns } = profileTable(table);
    const spec: DashboardSpec = {
      title: 'Time Series Test',
      description: '',
      date_column: 'order_date',
      filter_columns: [],
      kpis: [],
      charts: [
        {
          id: 'ts1',
          title: 'Monthly Revenue',
          chart_type: 'line',
          x_column: 'order_date',
          y_column: 'revenue',
          aggregation: 'sum',
          time_grain: 'month',
          sort_by: 'label',
          sort_order: 'asc',
          limit: 12,
          width: 2,
        },
      ],
      active_filters: [],
    };
    // 1. In-memory computation when rows hold numeric epoch timestamps
    const memPayload = await computeDashboardPayload(numericEpochTable, columns, spec);
    expect(memPayload.charts[0].categories).toEqual(['2025-01', '2025-02']);
    expect(memPayload.charts[0].series[0].data).toEqual([2000, 3000]);

    // 2. SqlRunner query uses DuckDB strftime(DATE_TRUNC(...)) string bucket
    const mockSql = {
      tableName: 'dataset',
      query: async (sql: string) => {
        if (sql.includes('DATE_TRUNC')) {
          expect(sql).toContain("strftime(DATE_TRUNC('month'");
          return [
            { bucket: '2025-01', metric: 2000 },
            { bucket: '2025-02', metric: 3000 },
          ];
        }
        return [];
      },
    };
    const sqlPayload = await computeDashboardPayload(table, columns, spec, mockSql);
    expect(sqlPayload.charts[0].categories).toEqual(['2025-01', '2025-02']);
    expect(sqlPayload.charts[0].series[0].data).toEqual([2000, 3000]);
  });
});
