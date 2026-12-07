import {
  computeDashboardPayload,
  computeDatasetInsights,
  type SqlRunner,
} from '@/engines/analyticsEngine';
import {
  createDuckDBSqlRunner,
  exportDuckTableToParquetBytes,
  getOrCreateDuckDB,
  loadParquetBytesIntoTabularDataset,
  registerTabularDatasetInDuckDB,
} from '@/engines/duckdbEngine';
import {
  applyCleaningActionToTable,
  getTablePreview,
  parseRawBytesToTable,
  profileTable,
} from '@/engines/ingestionEngine';
import type { TabularDataset } from '@/engines/tableTypes';
import type { ColumnProfile, DashboardSpec } from '@/types/api';

interface CachedDatasetEntry {
  table: TabularDataset;
  columns: ColumnProfile[];
  tableName: string;
  duckReady: boolean;
}

const MAX_CACHED_DATASETS = 6;
const datasetCache = new Map<string, CachedDatasetEntry>();

function safeTableIdent(datasetId: string): string {
  return `ds_${datasetId.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40)}`;
}

function setCacheEntry(datasetId: string, entry: CachedDatasetEntry): void {
  if (datasetCache.has(datasetId)) {
    datasetCache.delete(datasetId);
  }
  while (datasetCache.size >= MAX_CACHED_DATASETS) {
    const oldestKey = datasetCache.keys().next().value;
    if (!oldestKey) break;
    datasetCache.delete(oldestKey);
  }
  datasetCache.set(datasetId, entry);
}

function isParquetMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x41 &&
    bytes[2] === 0x52 &&
    bytes[3] === 0x31
  );
}

async function syncDuckTableAndExportParquet(
  tableName: string,
  table: TabularDataset
): Promise<{ duckReady: boolean; parquetBytes: Uint8Array }> {
  try {
    const db = await getOrCreateDuckDB();
    await registerTabularDatasetInDuckDB(db, tableName, table);
    const pq = await exportDuckTableToParquetBytes(db, tableName);
    return { duckReady: true, parquetBytes: pq };
  } catch {
    // Graceful JSON payload fallback if WASM fails in an unusually restricted runtime
    const encoded = new TextEncoder().encode(JSON.stringify(table));
    return { duckReady: false, parquetBytes: encoded };
  }
}

async function ensureDatasetLoaded(
  datasetId: string,
  storageBytes?: Uint8Array,
  rawFallback?: { bytes: Uint8Array; filename: string; fileFormat: 'csv' | 'xlsx' | 'json' }
): Promise<CachedDatasetEntry> {
  const existing = datasetCache.get(datasetId);
  if (existing) {
    // Refresh LRU order
    datasetCache.delete(datasetId);
    datasetCache.set(datasetId, existing);
    return existing;
  }

  const tableName = safeTableIdent(datasetId);

  if (storageBytes && storageBytes.length > 0) {
    if (isParquetMagic(storageBytes)) {
      const db = await getOrCreateDuckDB();
      const loaded = await loadParquetBytesIntoTabularDataset(db, tableName, storageBytes);
      const entry: CachedDatasetEntry = {
        table: loaded.dataset,
        columns: loaded.columns,
        tableName,
        duckReady: true,
      };
      setCacheEntry(datasetId, entry);
      return entry;
    }

    // Check serialized TabularDataset JSON fallback
    try {
      const parsed = JSON.parse(new TextDecoder().decode(storageBytes)) as TabularDataset;
      if (parsed && Array.isArray(parsed.columnNames) && Array.isArray(parsed.rows)) {
        const profiled = profileTable(parsed);
        let duckReady = false;
        try {
          const db = await getOrCreateDuckDB();
          await registerTabularDatasetInDuckDB(db, tableName, parsed);
          duckReady = true;
        } catch {
          duckReady = false;
        }
        const entry: CachedDatasetEntry = {
          table: parsed,
          columns: profiled.columns,
          tableName,
          duckReady,
        };
        setCacheEntry(datasetId, entry);
        return entry;
      }
    } catch {
      // Not serialized JSON; fall through to rawFallback
    }
  }

  if (rawFallback) {
    const table = await parseRawBytesToTable(
      rawFallback.bytes,
      rawFallback.filename,
      rawFallback.fileFormat
    );
    const profiled = profileTable(table);
    let duckReady = false;
    try {
      const db = await getOrCreateDuckDB();
      await registerTabularDatasetInDuckDB(db, tableName, table);
      duckReady = true;
    } catch {
      duckReady = false;
    }
    const entry: CachedDatasetEntry = {
      table,
      columns: profiled.columns,
      tableName,
      duckReady,
    };
    setCacheEntry(datasetId, entry);
    return entry;
  }

  throw new Error('Dataset bytes not available in worker cache.');
}

async function getRunnerForEntry(entry: CachedDatasetEntry): Promise<SqlRunner | undefined> {
  if (!entry.duckReady) return undefined;
  try {
    const db = await getOrCreateDuckDB();
    return createDuckDBSqlRunner(db, entry.tableName);
  } catch {
    return undefined;
  }
}

export type WorkerRequestMessage =
  | {
      requestId: string;
      type: 'ingestBytes';
      payload: {
        datasetId: string;
        bytes: Uint8Array;
        filename: string;
        fileFormat: 'csv' | 'xlsx' | 'json';
        maxUploadMb?: number;
        maxRows?: number;
      };
    }
  | {
      requestId: string;
      type: 'previewDataset';
      payload: {
        datasetId: string;
        storageBytes?: Uint8Array;
        page: number;
        pageSize: number;
      };
    }
  | {
      requestId: string;
      type: 'cleanDataset';
      payload: {
        datasetId: string;
        storageBytes?: Uint8Array;
        rawBytes?: Uint8Array;
        rawFilename?: string;
        rawFormat?: 'csv' | 'xlsx' | 'json';
        action:
          | 'drop_duplicates'
          | 'drop_missing_rows'
          | 'fill_missing_median'
          | 'fill_missing_mode'
          | 'revert_to_raw';
        column?: string | null;
      };
    }
  | {
      requestId: string;
      type: 'computeDashboard';
      payload: {
        datasetId: string;
        storageBytes?: Uint8Array;
        columns: ColumnProfile[];
        spec: DashboardSpec;
        dateFrom?: string | null;
        dateTo?: string | null;
      };
    }
  | {
      requestId: string;
      type: 'computeInsights';
      payload: {
        datasetId: string;
        storageBytes?: Uint8Array;
        columns?: ColumnProfile[];
      };
    }
  | {
      requestId: string;
      type: 'evictDataset';
      payload: { datasetId: string };
    };

async function handleMessage(msg: WorkerRequestMessage): Promise<{ result: unknown; transfer?: Transferable[] }> {
  switch (msg.type) {
    case 'ingestBytes': {
      const { datasetId, bytes, filename, fileFormat, maxUploadMb, maxRows } = msg.payload;
      const table = await parseRawBytesToTable(bytes, filename, fileFormat, maxUploadMb, maxRows);
      const { columns, quality } = profileTable(table);
      const tableName = safeTableIdent(datasetId);
      const { duckReady, parquetBytes } = await syncDuckTableAndExportParquet(tableName, table);
      setCacheEntry(datasetId, { table, columns, tableName, duckReady });
      return {
        result: {
          rowCount: table.rows.length,
          columnCount: columns.length,
          columns,
          quality,
          workingParquet: parquetBytes,
        },
        transfer: [parquetBytes.buffer],
      };
    }

    case 'previewDataset': {
      const { datasetId, storageBytes, page, pageSize } = msg.payload;
      const entry = await ensureDatasetLoaded(datasetId, storageBytes);
      return {
        result: getTablePreview(entry.table, datasetId, page, pageSize),
      };
    }

    case 'cleanDataset': {
      const {
        datasetId,
        storageBytes,
        rawBytes,
        rawFilename,
        rawFormat,
        action,
        column,
      } = msg.payload;

      let rawTable: TabularDataset | null = null;
      if (action === 'revert_to_raw') {
        if (!rawBytes || !rawFormat || !rawFilename) {
          throw new Error('Original raw file is required to revert dataset.');
        }
        rawTable = await parseRawBytesToTable(rawBytes, rawFilename, rawFormat);
      }

      const currentEntry =
        action === 'revert_to_raw' && rawTable
          ? {
              table: rawTable,
              columns: profileTable(rawTable).columns,
              tableName: safeTableIdent(datasetId),
              duckReady: false,
            }
          : await ensureDatasetLoaded(
              datasetId,
              storageBytes,
              rawBytes && rawFilename && rawFormat
                ? { bytes: rawBytes, filename: rawFilename, fileFormat: rawFormat }
                : undefined
            );

      const rowsBefore = currentEntry.table.rows.length;
      const cleanedTable = applyCleaningActionToTable(
        currentEntry.table,
        action,
        column,
        rawTable
      );
      const { columns, quality } = profileTable(cleanedTable);
      const tableName = safeTableIdent(datasetId);
      const { duckReady, parquetBytes } = await syncDuckTableAndExportParquet(
        tableName,
        cleanedTable
      );
      setCacheEntry(datasetId, { table: cleanedTable, columns, tableName, duckReady });

      return {
        result: {
          rowCount: cleanedTable.rows.length,
          columnCount: columns.length,
          rowsBefore,
          rowsAfter: cleanedTable.rows.length,
          columns,
          quality,
          workingParquet: parquetBytes,
        },
        transfer: [parquetBytes.buffer],
      };
    }

    case 'computeDashboard': {
      const { datasetId, storageBytes, columns, spec, dateFrom, dateTo } = msg.payload;
      const entry = await ensureDatasetLoaded(datasetId, storageBytes);
      const runner = await getRunnerForEntry(entry);
      const activeCols = columns.length > 0 ? columns : entry.columns;
      const computed = await computeDashboardPayload(
        entry.table,
        activeCols,
        spec,
        runner,
        dateFrom,
        dateTo
      );
      return { result: computed };
    }

    case 'computeInsights': {
      const { datasetId, storageBytes, columns } = msg.payload;
      const entry = await ensureDatasetLoaded(datasetId, storageBytes);
      const activeCols = columns && columns.length > 0 ? columns : entry.columns;
      return {
        result: computeDatasetInsights(datasetId, entry.table, activeCols),
      };
    }

    case 'evictDataset': {
      datasetCache.delete(msg.payload.datasetId);
      return { result: { evicted: true } };
    }
  }
}

type WorkerScope = {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerRequestMessage>) => void) | null;
};

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  const workerSelf = self as unknown as WorkerScope;
  workerSelf.onmessage = async (event: MessageEvent<WorkerRequestMessage>) => {
    const msg = event.data;
    if (!msg || !msg.requestId) return;
    try {
      const { result, transfer } = await handleMessage(msg);
      if (transfer && transfer.length > 0) {
        workerSelf.postMessage({ requestId: msg.requestId, ok: true, result }, transfer);
      } else {
        workerSelf.postMessage({ requestId: msg.requestId, ok: true, result });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Analytics worker execution failed';
      workerSelf.postMessage({ requestId: msg.requestId, ok: false, error: message });
    }
  };
}
