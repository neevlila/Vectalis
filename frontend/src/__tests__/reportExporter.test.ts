import { describe, expect, it } from 'vitest';
import { exportReportBytes } from '@/engines/reportExporter';
import type { ComputedDashboardPayload, DashboardSpec, DatasetInsightsResponse } from '@/types/api';

const SPEC: DashboardSpec = {
  title: 'Executive Sales Report',
  description: 'Quarterly breakdown',
  date_column: 'order_date',
  filter_columns: ['region'],
  kpis: [
    {
      id: 'k1',
      title: 'Total Revenue',
      column: 'revenue',
      aggregation: 'sum',
      format: 'currency',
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
  ],
  active_filters: [],
};

const PAYLOAD: ComputedDashboardPayload = {
  kpis: [
    {
      id: 'k1',
      title: 'Total Revenue',
      value: 5000,
      formatted_value: '$5,000.00',
      format: 'currency',
      delta_pct: 50,
      delta_label: 'vs prior month',
      column: 'revenue',
      aggregation: 'sum',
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
      width: 1,
      description: '',
      categories: ['West', 'East'],
      series: [{ name: 'SUM(revenue)', data: [4200, 800] }],
      rows: [
        { region: 'West', 'SUM(revenue)': 4200 },
        { region: 'East', 'SUM(revenue)': 800 },
      ],
      columns: ['region', 'SUM(revenue)'],
      total_points: 2,
    },
  ],
  filter_options: [],
  filtered_row_count: 6,
  total_row_count: 6,
  executive_summary: 'Analyzed 6 of 6 records | Key metrics: Total Revenue: $5,000.00.',
};

const INSIGHTS: DatasetInsightsResponse = {
  dataset_id: 'ds-1',
  key_findings: ["Top performer by 'revenue' in 'region' is 'West' (4,200.00)."],
  outliers: [],
  correlations: [],
  period_comparisons: [],
  reranked_by_nvidia: false,
};

describe('Client-Side Report Exporters (CSV, XLSX, PDF)', () => {
  it('exports valid UTF-8 BOM CSV bytes with KPIs and chart data', async () => {
    const out = await exportReportBytes({
      title: 'Sales Summary',
      format: 'csv',
      spec: SPEC,
      payload: PAYLOAD,
      insights: INSIGHTS,
    });
    expect(out.bytes[0]).toBe(0xef);
    expect(out.bytes[1]).toBe(0xbb);
    expect(out.bytes[2]).toBe(0xbf);
    const text = new TextDecoder().decode(out.bytes.subarray(3));
    expect(text).toContain('Total Revenue,"$5,000.00",5000,+50%');
    expect(text).toContain('West,4200');
  });

  it('exports valid XLSX OOXML workbook bytes (PK zip signature)', async () => {
    const out = await exportReportBytes({
      title: 'Sales Workbook',
      format: 'xlsx',
      spec: SPEC,
      payload: PAYLOAD,
      insights: INSIGHTS,
    });
    expect(out.bytes[0]).toBe(0x50);
    expect(out.bytes[1]).toBe(0x4b);
    expect(out.bytes.length).toBeGreaterThan(2000);
  });

  it('exports valid PDF bytes (%PDF header)', async () => {
    const out = await exportReportBytes({
      title: 'Sales Brief',
      format: 'pdf',
      spec: SPEC,
      payload: PAYLOAD,
      insights: INSIGHTS,
    });
    const header = new TextDecoder().decode(out.bytes.subarray(0, 5));
    expect(header).toBe('%PDF-');
    expect(out.bytes.length).toBeGreaterThan(1500);
  });
});
