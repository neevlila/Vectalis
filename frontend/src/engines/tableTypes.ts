import type { ColumnSemanticType, ValueFormat } from '@/types/api';

export type CellValue = string | number | boolean | null;
export type TableRow = Record<string, CellValue>;

export interface TabularDataset {
  columnNames: string[];
  semanticTypes: Record<string, ColumnSemanticType>;
  dtypes: Record<string, string>;
  rows: TableRow[];
}

export class DatasetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatasetValidationError';
  }
}

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function formatEnUsNumber(value: number, decimals: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatMetricValue(val: number | null | undefined, fmt: ValueFormat): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return '—';
  }
  if (fmt === 'currency') {
    if (Math.abs(val) >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
    if (Math.abs(val) >= 10_000) return `$${(val / 1_000).toFixed(1)}K`;
    return `$${formatEnUsNumber(val, 2)}`;
  }
  if (fmt === 'percent') {
    return `${val.toFixed(1)}%`;
  }
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (Number.isInteger(val)) return formatEnUsNumber(val, 0);
  return formatEnUsNumber(val, 2);
}

/**
 * Linear interpolation quantile matching NumPy / Pandas default (`method="linear"`).
 */
export function quantileLinear(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const pos = (sortedAsc.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sortedAsc[base + 1];
  if (next !== undefined) {
    return sortedAsc[base] + rest * (next - sortedAsc[base]);
  }
  return sortedAsc[base];
}

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return quantileLinear(sorted, 0.5);
}

/**
 * Sample standard deviation (ddof=1) matching pandas Series.std().
 */
export function computeSampleStd(values: number[], mean: number): number | null {
  if (values.length < 2) return null;
  let sumSq = 0;
  for (let i = 0; i < values.length; i += 1) {
    const diff = values[i] - mean;
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq / (values.length - 1));
}

export function computePearsonCorrelation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom === 0 || !Number.isFinite(denom)) return null;
  return num / denom;
}

export function guessValueFormat(columnName: string): ValueFormat {
  const n = columnName.toLowerCase();
  if (/(rate|pct|percent|margin|ratio|share)/.test(n)) return 'percent';
  if (/(rev|revenue|sales|profit|cost|price|amount|budget|income|spend|usd|value|mrr|arr)/.test(n)) {
    return 'currency';
  }
  return 'number';
}

export function normalizeDateIso(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    const dt = new Date(raw);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const s = String(raw).trim();
  if (!s) return null;

  // Match strict ISO date YYYY-MM-DD directly as UTC midnight to avoid local TZ day-shift bugs
  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoDateOnly) {
    const y = Number(isoDateOnly[1]);
    const m = Number(isoDateOnly[2]);
    const d = Number(isoDateOnly[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const dt = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
      if (!Number.isNaN(dt.getTime()) && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
        return dt.toISOString();
      }
    }
    return null;
  }

  // Match US/slash dates MM/DD/YYYY or YYYY/MM/DD
  const slashYmd = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (slashYmd) {
    const y = Number(slashYmd[1]);
    const m = Number(slashYmd[2]);
    const d = Number(slashYmd[3]);
    const dt = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    if (!Number.isNaN(dt.getTime()) && dt.getUTCMonth() === m - 1) return dt.toISOString();
    return null;
  }

  const slashMdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (slashMdy) {
    const m = Number(slashMdy[1]);
    const d = Number(slashMdy[2]);
    const y = Number(slashMdy[3]);
    const dt = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    if (!Number.isNaN(dt.getTime()) && dt.getUTCMonth() === m - 1) return dt.toISOString();
    return null;
  }

  // ISO datetime or RFC string with separator (-, /, T, :)
  if (!/[-/T:]/.test(s)) return null;
  const parsed = Date.parse(s);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}
