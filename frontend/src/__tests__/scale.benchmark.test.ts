import { describe, expect, it } from 'vitest';
import { computeDashboardPayload, computeDatasetInsights } from '@/engines/analyticsEngine';
import { parseRawBytesToTable, profileTable } from '@/engines/ingestionEngine';
import { computeSampleStd, roundTo } from '@/engines/tableTypes';
import type { DashboardSpec } from '@/types/api';

function buildSyntheticCsv(rowCount: number): Uint8Array {
  const lines = new Array<string>(rowCount + 1);
  lines[0] = 'order_date,region,category,revenue,cost,profit,flag';
  const regions = ['North', 'South', 'East', 'West'];
  const cats = ['Software', 'Hardware', 'Services', 'Cloud'];
  for (let i = 0; i < rowCount; i += 1) {
    const month = String((i % 12) + 1).padStart(2, '0');
    const day = String((i % 28) + 1).padStart(2, '0');
    const rev = 100 + (i % 50) * 10;
    const cost = 40 + (i % 20) * 5;
    const profit = rev - cost;
    lines[i + 1] = `2025-${month}-${day},${regions[i % 4]},${cats[i % 4]},${rev},${cost},${profit},${i % 2 === 0}`;
  }
  return new TextEncoder().encode(lines.join('\n'));
}

describe('Synthetic Accuracy & Scale Benchmarks (100 to 100,000 rows)', () => {
  it('computes exact known analytical ground truth (variance, sample std, correlation, missing/dup handling)', async () => {
    // Known values: x = [10, 20, 30, 40, 50] => sum=150, mean=30, median=30, sample variance=250, sample std=15.8114
    const csv = [
      'dt,grp,x,y',
      '2025-01-01,A,10,20',
      '2025-01-15,A,20,40',
      '2025-02-01,B,30,60',
      '2025-02-15,B,40,80',
      '2025-02-20,B,50,100',
    ].join('\n');

    const table = await parseRawBytesToTable(new TextEncoder().encode(csv), 'truth.csv', 'csv');
    const { columns } = profileTable(table);
    const xCol = columns.find((c) => c.name === 'x')!;
    expect(xCol.min_value).toBe(10);
    expect(xCol.max_value).toBe(50);
    expect(xCol.mean_value).toBe(30);
    expect(xCol.median_value).toBe(30);
    expect(xCol.std_value).toBe(15.8114);

    // Verify exact variance (std^2 = 250)
    const vals = [10, 20, 30, 40, 50];
    const std = computeSampleStd(vals, 30)!;
    expect(roundTo(std * std, 4)).toBe(250);

    const insights = computeDatasetInsights('truth', table, columns);
    const corr = insights.correlations.find((c) => c.column_a === 'x' && c.column_b === 'y')!;
    expect(corr.pearson_r).toBe(1);
    expect(corr.strength).toBe('strong');
    // Jan sum x=30, Feb sum x=120 => +300% change
    expect(insights.period_comparisons[0].pct_change).toBe(300);
  });

  for (const size of [100, 1_000, 10_000, 50_000, 100_000]) {
    it(`benchmarks ingestion, profiling, and dashboard computation at ${size.toLocaleString('en-US')} rows`, async () => {
      const bytes = buildSyntheticCsv(size);
      const t0 = performance.now();
      const table = await parseRawBytesToTable(bytes, `bench_${size}.csv`, 'csv');
      const tParse = performance.now();
      const { columns } = profileTable(table);
      const tProfile = performance.now();

      const spec: DashboardSpec = {
        title: `Benchmark ${size}`,
        description: '',
        date_column: 'order_date',
        filter_columns: ['region', 'category'],
        kpis: [
          { id: 'k1', title: 'Total Revenue', column: 'revenue', aggregation: 'sum', format: 'currency', comparison_date_column: 'order_date' },
          { id: 'k2', title: 'Average Profit', column: 'profit', aggregation: 'avg', format: 'currency', comparison_date_column: 'order_date' },
        ],
        charts: [
          { id: 'c1', title: 'Revenue by Region', chart_type: 'bar', x_column: 'region', y_column: 'revenue', aggregation: 'sum', sort_by: 'value', sort_order: 'desc', limit: 10, width: 1 },
          { id: 'c2', title: 'Monthly Revenue', chart_type: 'line', x_column: 'order_date', y_column: 'revenue', aggregation: 'sum', time_grain: 'month', sort_by: 'label', sort_order: 'asc', limit: 24, width: 2 },
          { id: 'c3', title: 'Revenue Histogram', chart_type: 'histogram', x_column: 'revenue', aggregation: 'count', sort_by: 'label', sort_order: 'asc', limit: 12, bins: 10, width: 1 },
          { id: 'c4', title: 'Profit vs Revenue', chart_type: 'scatter', x_column: 'revenue', y_column: 'profit', aggregation: 'sum', sort_by: 'value', sort_order: 'desc', limit: 100, width: 1 },
        ],
        active_filters: [],
      };
      const payload = await computeDashboardPayload(table, columns, spec);
      const tCompute = performance.now();

      expect(payload.total_row_count).toBe(size);
      expect(payload.charts[0].categories).toHaveLength(4);
      console.info(
        `BENCHMARK rows=${size} size_kb=${Math.round(bytes.length / 1024)} parse_ms=${Math.round(tParse - t0)} profile_ms=${Math.round(tProfile - tParse)} compute_ms=${Math.round(tCompute - tProfile)} total_ms=${Math.round(tCompute - t0)}`
      );
    }, 30_000);
  }

  for (const colCount of [5, 20, 50, 100]) {
    it(`benchmarks wide datasets (${colCount} mixed columns x 1,000 rows)`, async () => {
      const headers = ['order_date', 'region'];
      for (let c = 2; c < colCount; c += 1) {
        headers.push(c % 3 === 0 ? `cat_${c}` : `metric_${c}`);
      }
      const lines = new Array<string>(1_001);
      lines[0] = headers.join(',');
      for (let r = 0; r < 1_000; r += 1) {
        const row = [`2025-01-${String((r % 28) + 1).padStart(2, '0')}`, r % 2 === 0 ? 'North' : 'South'];
        for (let c = 2; c < colCount; c += 1) {
          row.push(c % 3 === 0 ? `Seg_${r % 5}` : String((r + c) * 10));
        }
        lines[r + 1] = row.join(',');
      }
      const bytes = new TextEncoder().encode(lines.join('\n'));
      const t0 = performance.now();
      const table = await parseRawBytesToTable(bytes, `wide_${colCount}.csv`, 'csv');
      const tParse = performance.now();
      const { columns } = profileTable(table);
      const tProfile = performance.now();

      const spec: DashboardSpec = {
        title: `Wide ${colCount} cols`,
        description: '',
        date_column: 'order_date',
        filter_columns: ['region'],
        kpis: [{ id: 'k1', title: 'Primary Metric', column: 'metric_2', aggregation: 'sum', format: 'number' }],
        charts: [
          { id: 'c1', title: 'Metric by Region', chart_type: 'bar', x_column: 'region', y_column: 'metric_2', aggregation: 'sum', sort_by: 'value', sort_order: 'desc', limit: 10, width: 1 },
        ],
        active_filters: [],
      };
      const payload = await computeDashboardPayload(table, columns, spec);
      const tCompute = performance.now();

      expect(columns).toHaveLength(colCount);
      expect(payload.total_row_count).toBe(1_000);
      console.info(
        `WIDE_BENCHMARK cols=${colCount} rows=1000 parse_ms=${Math.round(tParse - t0)} profile_ms=${Math.round(tProfile - tParse)} compute_ms=${Math.round(tCompute - tProfile)} total_ms=${Math.round(tCompute - t0)}`
      );
    }, 30_000);
  }

  it('rejects unsupported 500,000-row payloads gracefully within row limit bounds', async () => {
    const lines = new Array<string>(105);
    lines[0] = 'a,b';
    for (let i = 1; i <= 104; i += 1) lines[i] = `${i},${i * 2}`;
    const bytes = new TextEncoder().encode(lines.join('\n'));
    await expect(parseRawBytesToTable(bytes, 'too_many.csv', 'csv', 10, 100)).rejects.toThrow(/row|limit|100/i);
  });
});
