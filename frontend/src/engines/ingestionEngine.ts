import Papa from 'papaparse';
import type {
  CleaningSuggestion,
  ColumnProfile,
  ColumnSemanticType,
  DatasetPreviewResponse,
  DatasetQuality,
} from '@/types/api';
import {
  type CellValue,
  DatasetValidationError,
  type TableRow,
  type TabularDataset,
  computeMedian,
  computeSampleStd,
  normalizeDateIso,
  roundTo,
} from './tableTypes';

import { DEFAULT_MAX_DATASET_ROWS, DEFAULT_MAX_UPLOAD_MB } from './constants';

export { DEFAULT_MAX_DATASET_ROWS, DEFAULT_MAX_UPLOAD_MB };

const NULL_TOKENS = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', 'nil', 'undefined']);
const BOOL_TRUE = new Set(['true', 'yes']);
const BOOL_FALSE = new Set(['false', 'no']);
const BOOL_ALL = new Set(['true', 'false', 'yes', 'no', '0', '1']);

function cleanColumnNames(rawNames: string[]): string[] {
  const seen = new Map<string, number>();
  return rawNames.map((raw, idx) => {
    let base = String(raw ?? '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 80);
    if (!base) {
      base = `column_${idx}`;
    }
    const key = base.toLowerCase();
    const prev = seen.get(key) ?? 0;
    if (prev > 0) {
      const nextCount = prev + 1;
      seen.set(key, nextCount);
      return `${base}_${nextCount}`;
    }
    seen.set(key, 1);
    return base;
  });
}

function decodeTextBytes(bytes: Uint8Array): string {
  // Strip UTF-8 BOM if present
  const content =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  for (const encoding of ['utf-8', 'windows-1252', 'iso-8859-1'] as const) {
    try {
      return new TextDecoder(encoding, { fatal: encoding === 'utf-8' }).decode(content);
    } catch {
      continue;
    }
  }
  return new TextDecoder('utf-8').decode(content);
}

function isNullishValue(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'number') return !Number.isFinite(val);
  if (typeof val === 'string') return NULL_TOKENS.has(val.trim().toLowerCase());
  return false;
}

function normalizeCellRaw(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'object' && !(val instanceof Date)) {
    // Handle ExcelJS rich text / formula / hyperlink cell shapes cleanly
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) return obj.result;
    if ('text' in obj && typeof obj.text === 'string') return obj.text;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => String((part as { text?: unknown }).text ?? '')).join('');
    }
    return JSON.stringify(obj);
  }
  return val;
}

function parseNumericToken(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'boolean') return null;
  const s = String(val ?? '')
    .trim()
    .replace(/[$,%\s,]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function normalizeColumnsAndInferTypes(
  rawColumns: string[],
  rawRows: unknown[][]
): TabularDataset {
  const columnNames = cleanColumnNames(rawColumns);
  // Filter completely empty rows and remap positionally to cleaned column names
  const nonEmptyRows: Record<string, unknown>[] = [];
  for (let rIdx = 0; rIdx < rawRows.length; rIdx += 1) {
    const src = rawRows[rIdx];
    const mapped: Record<string, unknown> = {};
    let hasValue = false;
    for (let cIdx = 0; cIdx < columnNames.length; cIdx += 1) {
      const val = normalizeCellRaw(src[cIdx]);
      if (!isNullishValue(val)) {
        hasValue = true;
        mapped[columnNames[cIdx]] = val;
      } else {
        mapped[columnNames[cIdx]] = null;
      }
    }
    if (hasValue) {
      nonEmptyRows.push(mapped);
    }
  }

  if (nonEmptyRows.length === 0) {
    throw new DatasetValidationError('Dataset contains no non-empty rows.');
  }

  const semanticTypes: Record<string, ColumnSemanticType> = {};
  const dtypes: Record<string, string> = {};
  const normalizedRows: TableRow[] = nonEmptyRows.map(() => ({}));

  for (const col of columnNames) {
    const nonNullValues: unknown[] = [];
    for (let i = 0; i < nonEmptyRows.length; i += 1) {
      const v = nonEmptyRows[i][col];
      if (v !== null && v !== undefined) {
        nonNullValues.push(v);
      }
    }

    if (nonNullValues.length === 0) {
      semanticTypes[col] = 'categorical';
      dtypes[col] = 'object';
      for (let i = 0; i < nonEmptyRows.length; i += 1) {
        normalizedRows[i][col] = null;
      }
      continue;
    }

    // 1. Boolean check (matches Python: native bools or all lowercased values in BOOL_ALL with >=1 true/false word or pure bool)
    const allNativeBool = nonNullValues.every((v) => typeof v === 'boolean');
    const allBoolWords = nonNullValues.every((v) => BOOL_ALL.has(String(v).trim().toLowerCase()));
    const hasExplicitBoolWord = nonNullValues.some((v) => {
      const lower = String(v).trim().toLowerCase();
      return BOOL_TRUE.has(lower) || BOOL_FALSE.has(lower);
    });

    if (allNativeBool || (allBoolWords && hasExplicitBoolWord)) {
      semanticTypes[col] = 'boolean';
      dtypes[col] = 'bool';
      for (let i = 0; i < nonEmptyRows.length; i += 1) {
        const v = nonEmptyRows[i][col];
        if (v === null || v === undefined) {
          normalizedRows[i][col] = null;
        } else if (typeof v === 'boolean') {
          normalizedRows[i][col] = v;
        } else {
          const lower = String(v).trim().toLowerCase();
          normalizedRows[i][col] = BOOL_TRUE.has(lower) || lower === '1';
        }
      }
      continue;
    }

    // 2. Numeric check (>= 85% parse cleanly after stripping $, %, commas, whitespace)
    let numericHits = 0;
    let allIntegers = true;
    const parsedNums: (number | null)[] = new Array(nonEmptyRows.length);
    for (let i = 0; i < nonEmptyRows.length; i += 1) {
      const v = nonEmptyRows[i][col];
      if (v === null || v === undefined) {
        parsedNums[i] = null;
        continue;
      }
      const n = parseNumericToken(v);
      if (n !== null) {
        numericHits += 1;
        if (!Number.isInteger(n)) allIntegers = false;
      }
      parsedNums[i] = n;
    }

    if (numericHits / nonNullValues.length >= 0.85) {
      semanticTypes[col] = 'numeric';
      dtypes[col] = allIntegers ? 'int64' : 'float64';
      for (let i = 0; i < nonEmptyRows.length; i += 1) {
        normalizedRows[i][col] = parsedNums[i];
      }
      continue;
    }

    // 3. Datetime check (>= 70% have date separators [-/T:] and >= 85% parse cleanly)
    const sample = nonNullValues.slice(0, 200);
    const looksLikeDateCount = sample.filter(
      (v) => v instanceof Date || /[-/T:]/.test(String(v))
    ).length;

    if (looksLikeDateCount / sample.length >= 0.7) {
      let dateHits = 0;
      const parsedDates: (string | null)[] = new Array(nonEmptyRows.length);
      for (let i = 0; i < nonEmptyRows.length; i += 1) {
        const v = nonEmptyRows[i][col];
        if (v === null || v === undefined) {
          parsedDates[i] = null;
          continue;
        }
        const iso = normalizeDateIso(v);
        if (iso !== null) dateHits += 1;
        parsedDates[i] = iso;
      }
      if (dateHits / nonNullValues.length >= 0.85) {
        semanticTypes[col] = 'datetime';
        dtypes[col] = 'datetime64[ns]';
        for (let i = 0; i < nonEmptyRows.length; i += 1) {
          normalizedRows[i][col] = parsedDates[i];
        }
        continue;
      }
    }

    // 4. Categorical / string
    semanticTypes[col] = 'categorical';
    dtypes[col] = 'object';
    for (let i = 0; i < nonEmptyRows.length; i += 1) {
      const v = nonEmptyRows[i][col];
      if (v === null || v === undefined) {
        normalizedRows[i][col] = null;
      } else {
        normalizedRows[i][col] = String(v).trim();
      }
    }
  }

  return {
    columnNames,
    semanticTypes,
    dtypes,
    rows: normalizedRows,
  };
}

async function parseXlsxBytes(bytes: Uint8Array): Promise<{ rawColumns: string[]; rawRows: unknown[][] }> {
  // Verify ZIP/PK signature for .xlsx before handing to ExcelJS
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    throw new DatasetValidationError('File extension is .xlsx but file signature is invalid.');
  }

  const mod = await import('exceljs/dist/exceljs.min.js');
  const ExcelJS = (mod as unknown as { default?: typeof import('exceljs') }).default ?? (mod as unknown as typeof import('exceljs'));
  const workbook = new ExcelJS.Workbook();
  const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  await workbook.xlsx.load(bufferCopy);

  const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0 && ws.columnCount > 0);
  if (!sheet) {
    throw new DatasetValidationError('Excel workbook contains no populated worksheets.');
  }

  let headerRowIndex = -1;
  let headers: string[] = [];
  const rawRows: unknown[][] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    if (headerRowIndex === -1) {
      const candidateHeaders = values.map((v, i) => {
        const clean = normalizeCellRaw(v);
        return clean === null || clean === undefined || String(clean).trim() === ''
          ? `column_${i}`
          : String(clean).trim();
      });
      if (candidateHeaders.some((h) => !h.startsWith('column_'))) {
        headerRowIndex = rowNum;
        headers = candidateHeaders;
      }
      return;
    }

    if (headers.length === 0) return;
    rawRows.push(headers.map((_, i) => values[i] ?? null));
  });

  if (headers.length === 0 || rawRows.length === 0) {
    throw new DatasetValidationError('Excel workbook contains no tabular rows.');
  }

  return { rawColumns: headers, rawRows };
}

export async function parseRawBytesToTable(
  bytes: Uint8Array,
  _filename: string,
  fileFormat: 'csv' | 'xlsx' | 'json',
  maxUploadMb = DEFAULT_MAX_UPLOAD_MB,
  maxRows = DEFAULT_MAX_DATASET_ROWS
): Promise<TabularDataset> {
  if (bytes.length === 0) {
    throw new DatasetValidationError('Uploaded file is empty.');
  }
  const maxBytes = maxUploadMb * 1024 * 1024;
  if (bytes.length > maxBytes) {
    throw new DatasetValidationError(`File exceeds the ${maxUploadMb} MB upload limit.`);
  }

  let rawColumns: string[] = [];
  let rawRows: unknown[][] = [];

  if (fileFormat === 'csv') {
    const text = decodeTextBytes(bytes);
    const trimmedStart = text.trimStart().slice(0, 200).toLowerCase();
    if (trimmedStart.startsWith('<!doctype html') || trimmedStart.startsWith('<html')) {
      throw new DatasetValidationError('File content appears to be HTML rather than CSV data.');
    }
    const parsed = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: 'greedy',
      dynamicTyping: false,
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new DatasetValidationError(`Unable to parse CSV: ${parsed.errors[0].message}`);
    }
    const allRows = parsed.data;
    if (allRows.length < 2) {
      throw new DatasetValidationError('CSV file contains no readable rows or columns.');
    }
    rawColumns = allRows[0].map((cell, idx) => {
      const s = String(cell ?? '').trim();
      return s || `column_${idx}`;
    });
    rawRows = allRows.slice(1).map((cells) => rawColumns.map((_, i) => cells[i] ?? null));
  } else if (fileFormat === 'xlsx') {
    const parsedXlsx = await parseXlsxBytes(bytes);
    rawColumns = parsedXlsx.rawColumns;
    rawRows = parsedXlsx.rawRows;
  } else if (fileFormat === 'json') {
    const text = decodeTextBytes(bytes);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new DatasetValidationError('Invalid JSON syntax.');
    }
    if (!Array.isArray(data) && data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      for (const key of ['data', 'records', 'rows', 'items']) {
        if (Array.isArray(obj[key])) {
          data = obj[key];
          break;
        }
      }
    }
    if (!Array.isArray(data) || data.length === 0 || typeof data[0] !== 'object' || data[0] === null) {
      throw new DatasetValidationError('JSON must be a non-empty array of row objects.');
    }
    const colSet = new Set<string>();
    for (const item of data) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        Object.keys(item as Record<string, unknown>).forEach((k) => colSet.add(k));
      }
    }
    rawColumns = Array.from(colSet);
    rawRows = (data as Record<string, unknown>[]).map((obj) => rawColumns.map((c) => obj?.[c] ?? null));
  } else {
    throw new DatasetValidationError(`Unsupported file format '${fileFormat}'.`);
  }

  if (rawRows.length > maxRows) {
    throw new DatasetValidationError(
      `Dataset contains ${rawRows.length.toLocaleString('en-US')} rows, exceeding the ${maxRows.toLocaleString('en-US')} row limit.`
    );
  }

  return normalizeColumnsAndInferTypes(rawColumns, rawRows);
}

export function profileTable(
  table: TabularDataset
): { columns: ColumnProfile[]; quality: DatasetQuality } {
  const totalRows = table.rows.length;
  const colCount = table.columnNames.length;
  const columns: ColumnProfile[] = [];
  const suggestions: CleaningSuggestion[] = [];
  const warnings: string[] = [];

  let numericCols = 0;
  let categoricalCols = 0;
  let datetimeCols = 0;
  let booleanCols = 0;
  let totalMissingCells = 0;

  for (const col of table.columnNames) {
    const semantic = table.semanticTypes[col] || 'categorical';
    if (semantic === 'numeric') numericCols += 1;
    else if (semantic === 'datetime') datetimeCols += 1;
    else if (semantic === 'boolean') booleanCols += 1;
    else categoricalCols += 1;

    let nullCount = 0;
    const nonNullValues: CellValue[] = [];
    const distinctSet = new Set<string>();

    for (let i = 0; i < totalRows; i += 1) {
      const val = table.rows[i][col];
      if (val === null || val === undefined || (typeof val === 'number' && !Number.isFinite(val))) {
        nullCount += 1;
      } else {
        nonNullValues.push(val);
        distinctSet.add(`${typeof val}:${String(val)}`);
      }
    }

    totalMissingCells += nullCount;
    const nonNullCount = totalRows - nullCount;
    const nullPct = totalRows > 0 ? roundTo((nullCount / totalRows) * 100, 2) : 0;

    // Preserve first 5 unique values safely
    const samples: unknown[] = [];
    const seenSample = new Set<string>();
    for (let i = 0; i < nonNullValues.length && samples.length < 5; i += 1) {
      const val = nonNullValues[i];
      const key = `${typeof val}:${String(val)}`;
      if (!seenSample.has(key)) {
        seenSample.add(key);
        samples.push(val);
      }
    }

    let minVal: unknown = null;
    let maxVal: unknown = null;
    let meanVal: number | null = null;
    let medianVal: number | null = null;
    let stdVal: number | null = null;

    if (semantic === 'numeric' && nonNullValues.length > 0) {
      const nums = nonNullValues.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (nums.length > 0) {
        let minN = nums[0];
        let maxN = nums[0];
        let sum = 0;
        for (const n of nums) {
          if (n < minN) minN = n;
          if (n > maxN) maxN = n;
          sum += n;
        }
        const mean = sum / nums.length;
        const med = computeMedian(nums);
        const std = computeSampleStd(nums, mean);
        minVal = roundTo(minN, 4);
        maxVal = roundTo(maxN, 4);
        meanVal = roundTo(mean, 4);
        medianVal = med !== null ? roundTo(med, 4) : null;
        stdVal = std !== null ? roundTo(std, 4) : null;
      }
    } else if (semantic === 'datetime' && nonNullValues.length > 0) {
      const sortedDates = nonNullValues
        .map((v) => String(v))
        .sort((a, b) => a.localeCompare(b));
      minVal = sortedDates[0];
      maxVal = sortedDates[sortedDates.length - 1];
    }

    if (nullCount > 0) {
      if (semantic === 'numeric') {
        suggestions.push({
          id: `fill_median_${col}`,
          action: 'fill_missing_median',
          column: col,
          severity: nullPct >= 20 ? 'high' : 'warning',
          description: `Column '${col}' has ${nullCount} missing value(s) (${nullPct}%). Impute with median.`,
          affected_rows: nullCount,
        });
      } else {
        suggestions.push({
          id: `fill_mode_${col}`,
          action: 'fill_missing_mode',
          column: col,
          severity: nullPct >= 20 ? 'high' : 'info',
          description: `Column '${col}' has ${nullCount} missing value(s) (${nullPct}%). Impute with most frequent value.`,
          affected_rows: nullCount,
        });
      }
      if (nullPct > 30) {
        warnings.push(`High missing rate in '${col}' (${nullPct}% null).`);
      }
    }

    columns.push({
      name: col,
      dtype: table.dtypes[col] || 'object',
      semantic_type: semantic,
      non_null_count: nonNullCount,
      null_count: nullCount,
      null_percentage: nullPct,
      unique_count: distinctSet.size,
      sample_values: samples,
      min_value: minVal,
      max_value: maxVal,
      mean_value: meanVal,
      median_value: medianVal,
      std_value: stdVal,
    });
  }

  // Exact full-row duplicate count
  const seenRows = new Set<string>();
  let duplicateRows = 0;
  for (let i = 0; i < totalRows; i += 1) {
    const row = table.rows[i];
    const sig = JSON.stringify(table.columnNames.map((c) => row[c] ?? null));
    if (seenRows.has(sig)) {
      duplicateRows += 1;
    } else {
      seenRows.add(sig);
    }
  }

  if (duplicateRows > 0) {
    suggestions.unshift({
      id: 'drop_duplicates',
      action: 'drop_duplicates',
      column: null,
      severity: duplicateRows > Math.max(5, Math.floor(totalRows * 0.05)) ? 'high' : 'warning',
      description: `Detected ${duplicateRows} duplicate row(s) that may inflate KPI totals.`,
      affected_rows: duplicateRows,
    });
    warnings.push(`${duplicateRows} exact duplicate row(s) found.`);
  }

  if (totalRows < 10) {
    warnings.push('Dataset has fewer than 10 rows; statistical correlations and trends may be limited.');
  }
  if (numericCols === 0) {
    warnings.push('No numeric columns detected; KPI charts will focus on record counts.');
  }

  const totalCells = Math.max(totalRows * colCount, 1);
  const completenessScore = roundTo((1.0 - totalMissingCells / totalCells) * 100.0, 2);

  return {
    columns,
    quality: {
      completeness_score: completenessScore,
      total_missing_cells: totalMissingCells,
      duplicate_rows: duplicateRows,
      numeric_columns: numericCols,
      categorical_columns: categoricalCols,
      datetime_columns: datetimeCols,
      boolean_columns: booleanCols,
      warnings,
      suggestions,
    },
  };
}

export function applyCleaningActionToTable(
  table: TabularDataset,
  action: 'drop_duplicates' | 'drop_missing_rows' | 'fill_missing_median' | 'fill_missing_mode' | 'revert_to_raw',
  column?: string | null,
  rawTable?: TabularDataset | null
): TabularDataset {
  if (action === 'revert_to_raw') {
    if (!rawTable) {
      throw new DatasetValidationError('Original raw dataset is unavailable to revert.');
    }
    return {
      columnNames: [...rawTable.columnNames],
      semanticTypes: { ...rawTable.semanticTypes },
      dtypes: { ...rawTable.dtypes },
      rows: rawTable.rows.map((r) => ({ ...r })),
    };
  }

  if (column && !table.columnNames.includes(column)) {
    throw new DatasetValidationError(`Column '${column}' does not exist in dataset.`);
  }

  if (action === 'drop_duplicates') {
    const seen = new Set<string>();
    const deduped: TableRow[] = [];
    for (const row of table.rows) {
      const sig = JSON.stringify(table.columnNames.map((c) => row[c] ?? null));
      if (!seen.has(sig)) {
        seen.add(sig);
        deduped.push({ ...row });
      }
    }
    return { ...table, rows: deduped };
  }

  if (action === 'drop_missing_rows') {
    const colsToCheck = column ? [column] : table.columnNames;
    const filtered = table.rows
      .filter((row) => colsToCheck.every((c) => row[c] !== null && row[c] !== undefined))
      .map((r) => ({ ...r }));
    if (filtered.length === 0) {
      throw new DatasetValidationError('Action would remove all rows from dataset.');
    }
    return { ...table, rows: filtered };
  }

  if (action === 'fill_missing_median') {
    const targets = column
      ? [column]
      : table.columnNames.filter((c) => table.semanticTypes[c] === 'numeric');
    const nextRows = table.rows.map((r) => ({ ...r }));
    for (const targetCol of targets) {
      if (table.semanticTypes[targetCol] !== 'numeric') {
        throw new DatasetValidationError(`Column '${targetCol}' is not numeric.`);
      }
      const nums = nextRows
        .map((r) => r[targetCol])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const med = computeMedian(nums);
      if (med !== null) {
        for (const r of nextRows) {
          if (r[targetCol] === null || r[targetCol] === undefined) {
            r[targetCol] = med;
          }
        }
      }
    }
    return { ...table, rows: nextRows };
  }

  if (action === 'fill_missing_mode') {
    const targets = column ? [column] : table.columnNames;
    const nextRows = table.rows.map((r) => ({ ...r }));
    for (const targetCol of targets) {
      const freq = new Map<string, { val: CellValue; count: number }>();
      for (const r of nextRows) {
        const v = r[targetCol];
        if (v === null || v === undefined) continue;
        const k = `${typeof v}:${String(v)}`;
        const entry = freq.get(k);
        if (entry) entry.count += 1;
        else freq.set(k, { val: v, count: 1 });
      }
      let modeVal: CellValue | undefined;
      let maxCount = -1;
      for (const entry of freq.values()) {
        if (entry.count > maxCount) {
          maxCount = entry.count;
          modeVal = entry.val;
        }
      }
      if (modeVal !== undefined) {
        for (const r of nextRows) {
          if (r[targetCol] === null || r[targetCol] === undefined) {
            r[targetCol] = modeVal;
          }
        }
      }
    }
    return { ...table, rows: nextRows };
  }

  throw new DatasetValidationError(`Unsupported cleaning action '${action}'.`);
}

export function getTablePreview(
  table: TabularDataset,
  datasetId: string,
  page = 1,
  pageSize = 25
): DatasetPreviewResponse {
  const totalRows = table.rows.length;
  const safePageSize = Math.max(1, Math.min(pageSize, 100));
  const totalPages = Math.max(1, Math.ceil(totalRows / safePageSize));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const start = (safePage - 1) * safePageSize;
  const end = start + safePageSize;

  return {
    dataset_id: datasetId,
    page: safePage,
    page_size: safePageSize,
    total_rows: totalRows,
    total_pages: totalPages,
    columns: [...table.columnNames],
    rows: table.rows.slice(start, end),
  };
}
