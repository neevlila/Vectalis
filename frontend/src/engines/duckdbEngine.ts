import * as duckdb from '@duckdb/duckdb-wasm';
import duckdbWasmEh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorkerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import type { ColumnProfile, ColumnSemanticType } from '@/types/api';
import { type CellValue, type TabularDataset, normalizeDateIso } from './tableTypes';
import type { SqlRunner } from './analyticsEngine';
import { profileTable } from './ingestionEngine';

let instancePromise: Promise<duckdb.AsyncDuckDB> | null = null;

/**
 * Lazily initialize a single-threaded DuckDB-WASM instance (`eh` self-hosted bundle,
 * with jsDelivr `mvp` fallback for older browsers) inside the Web Worker without requiring
 * COOP/COEP headers (preserving Google OAuth).
 */
export async function getOrCreateDuckDB(): Promise<duckdb.AsyncDuckDB> {
  if (!instancePromise) {
    instancePromise = (async () => {
      const cdnBundles = duckdb.getJsDelivrBundles();
      const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
        mvp: cdnBundles.mvp,
        eh: {
          mainModule: duckdbWasmEh,
          mainWorker: ehWorkerUrl,
        },
      };
      const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
      if (!bundle.mainWorker) {
        throw new Error('DuckDB-WASM worker bundle URL unavailable.');
      }
      const worker = new Worker(bundle.mainWorker);
      const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
      const db = new duckdb.AsyncDuckDB(logger, worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      return db;
    })();
  }
  return instancePromise;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function mapSemanticToDuckType(semantic: ColumnSemanticType, dtype: string): string {
  if (semantic === 'numeric') {
    return dtype === 'int64' ? 'BIGINT' : 'DOUBLE';
  }
  if (semantic === 'boolean') return 'BOOLEAN';
  if (semantic === 'datetime') return 'TIMESTAMP';
  return 'VARCHAR';
}

function duckTypeToSemantic(duckType: string): { semantic: ColumnSemanticType; dtype: string } {
  const upper = duckType.toUpperCase();
  if (/(INT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL|HUGEINT|BIGINT|SMALLINT|TINYINT)/.test(upper)) {
    const isInt = /(INT|BIGINT|SMALLINT|TINYINT|HUGEINT)/.test(upper) && !/(DOUBLE|FLOAT|DECIMAL|NUMERIC)/.test(upper);
    return { semantic: 'numeric', dtype: isInt ? 'int64' : 'float64' };
  }
  if (/BOOL/.test(upper)) {
    return { semantic: 'boolean', dtype: 'bool' };
  }
  if (/(DATE|TIME|TIMESTAMP)/.test(upper)) {
    return { semantic: 'datetime', dtype: 'datetime64[ns]' };
  }
  return { semantic: 'categorical', dtype: 'object' };
}

function normalizeArrowScalar(val: unknown, semantic: ColumnSemanticType): CellValue {
  if (val === null || val === undefined) return null;
  if (typeof val === 'bigint') return Number(val);
  if (semantic === 'numeric') {
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  if (semantic === 'boolean') {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    return String(val).toLowerCase() === 'true';
  }
  if (semantic === 'datetime') {
    if (typeof val === 'number') {
      const dt = new Date(val);
      return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
    }
    if (val instanceof Date) {
      return Number.isNaN(val.getTime()) ? null : val.toISOString();
    }
    return normalizeDateIso(val) ?? String(val);
  }
  return String(val);
}

export async function registerTabularDatasetInDuckDB(
  db: duckdb.AsyncDuckDB,
  tableName: string,
  dataset: TabularDataset
): Promise<void> {
  const conn = await db.connect();
  const tempJsonName = `${tableName}_${Date.now()}.json`;
  try {
    // Convert any bigint/Date safely and preserve column ordering/types explicitly
    await db.registerFileText(tempJsonName, JSON.stringify(dataset.rows));
    const projections = dataset.columnNames.map((col) => {
      const sqlType = mapSemanticToDuckType(
        dataset.semanticTypes[col] || 'categorical',
        dataset.dtypes[col] || 'object'
      );
      return `TRY_CAST(${quoteIdent(col)} AS ${sqlType}) AS ${quoteIdent(col)}`;
    });
    const tIdent = quoteIdent(tableName);
    await conn.query(`DROP TABLE IF EXISTS ${tIdent}`);
    await conn.query(
      `CREATE TABLE ${tIdent} AS SELECT ${projections.join(', ')} FROM read_json_auto('${tempJsonName}')`
    );
  } finally {
    await conn.close().catch(() => {});
    await db.dropFile(tempJsonName).catch(() => {});
  }
}

export async function exportDuckTableToParquetBytes(
  db: duckdb.AsyncDuckDB,
  tableName: string
): Promise<Uint8Array> {
  const conn = await db.connect();
  const outName = `${tableName}_${Date.now()}.parquet`;
  try {
    await conn.query(`COPY ${quoteIdent(tableName)} TO '${outName}' (FORMAT PARQUET)`);
    return await db.copyFileToBuffer(outName);
  } finally {
    await conn.close().catch(() => {});
    await db.dropFile(outName).catch(() => {});
  }
}

export async function loadParquetBytesIntoTabularDataset(
  db: duckdb.AsyncDuckDB,
  tableName: string,
  parquetBytes: Uint8Array
): Promise<{ dataset: TabularDataset; columns: ColumnProfile[]; quality: ReturnType<typeof profileTable>['quality'] }> {
  const conn = await db.connect();
  const fileName = `${tableName}_in_${Date.now()}.parquet`;
  try {
    await db.registerFileBuffer(fileName, parquetBytes);
    const tIdent = quoteIdent(tableName);
    await conn.query(`DROP TABLE IF EXISTS ${tIdent}`);
    await conn.query(`CREATE TABLE ${tIdent} AS SELECT * FROM read_parquet('${fileName}')`);

    const describeArrow = await conn.query(`DESCRIBE ${tIdent}`);
    const descRows = describeArrow.toArray().map((r) => r.toJSON() as Record<string, unknown>);
    const columnNames: string[] = [];
    const semanticTypes: Record<string, ColumnSemanticType> = {};
    const dtypes: Record<string, string> = {};

    for (const d of descRows) {
      const colName = String(d.column_name || '');
      if (!colName) continue;
      const mapped = duckTypeToSemantic(String(d.column_type || 'VARCHAR'));
      columnNames.push(colName);
      semanticTypes[colName] = mapped.semantic;
      dtypes[colName] = mapped.dtype;
    }

    const selectArrow = await conn.query(`SELECT * FROM ${tIdent}`);
    const rawJsonRows = selectArrow.toArray().map((r) => r.toJSON() as Record<string, unknown>);
    const rows = rawJsonRows.map((raw) => {
      const out: Record<string, CellValue> = {};
      for (const col of columnNames) {
        out[col] = normalizeArrowScalar(raw[col], semanticTypes[col]);
      }
      return out;
    });

    const dataset: TabularDataset = {
      columnNames,
      semanticTypes,
      dtypes,
      rows,
    };
    const profiled = profileTable(dataset);
    return { dataset, ...profiled };
  } finally {
    await conn.close().catch(() => {});
    await db.dropFile(fileName).catch(() => {});
  }
}

export function createDuckDBSqlRunner(
  db: duckdb.AsyncDuckDB,
  tableName: string
): SqlRunner {
  return {
    tableName,
    async query(sql: string): Promise<Record<string, unknown>[]> {
      const conn = await db.connect();
      try {
        const res = await conn.query(sql);
        return res.toArray().map((row) => {
          const obj = row.toJSON() as Record<string, unknown>;
          for (const k of Object.keys(obj)) {
            if (typeof obj[k] === 'bigint') {
              obj[k] = Number(obj[k]);
            }
          }
          return obj;
        });
      } finally {
        await conn.close().catch(() => {});
      }
    },
  };
}
