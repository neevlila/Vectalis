import type { TabularDataset } from '@/engines/tableTypes';
import type {
  ColumnProfile,
  ComputedDashboardPayload,
  DashboardSpec,
  DatasetInsightsResponse,
  DatasetPreviewResponse,
  DatasetQuality,
} from '@/types/api';
import type { WorkerRequestMessage } from './analytics.worker';

export interface IngestResult {
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  quality: DatasetQuality;
  workingParquet: Uint8Array;
}

export interface CleanResult extends IngestResult {
  rowsBefore: number;
  rowsAfter: number;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timeoutId: number;
}

const DEFAULT_TIMEOUT_MS = 90_000;

class AnalyticsWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingRequest>();
  private seq = 0;
  private fallbackTables = new Map<string, TabularDataset>();

  private isWorkerSupported(): boolean {
    return typeof Worker !== 'undefined';
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./analytics.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (evt: MessageEvent<{ requestId: string; ok: boolean; result?: unknown; error?: string }>) => {
        const { requestId, ok, result, error } = evt.data || {};
        const req = this.pending.get(requestId);
        if (!req) return;
        this.pending.delete(requestId);
        window.clearTimeout(req.timeoutId);
        if (ok) req.resolve(result);
        else req.reject(new Error(error || 'Analytics worker operation failed'));
      };
      this.worker.onerror = (evt) => {
        const errMsg = evt.message || 'Analytics worker crashed';
        for (const [id, req] of this.pending.entries()) {
          window.clearTimeout(req.timeoutId);
          req.reject(new Error(errMsg));
          this.pending.delete(id);
        }
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  private callWorker<T>(
    type: WorkerRequestMessage['type'],
    payload: Record<string, unknown>,
    transfer: Transferable[] = [],
    signal?: AbortSignal
  ): Promise<T> {
    if (!this.isWorkerSupported()) {
      return this.callInlineFallback<T>(type, payload);
    }

    const requestId = `req_${++this.seq}_${Date.now()}`;
    const worker = this.ensureWorker();

    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }

      const timeoutId = window.setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('Browser analytics computation timed out.'));
      }, DEFAULT_TIMEOUT_MS);

      const onAbort = () => {
        this.pending.delete(requestId);
        window.clearTimeout(timeoutId);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      this.pending.set(requestId, {
        resolve: (val) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(val as T);
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
        timeoutId,
      });

      worker.postMessage({ requestId, type, payload }, transfer);
    });
  }

  private async callInlineFallback<T>(
    type: WorkerRequestMessage['type'],
    payload: Record<string, unknown>
  ): Promise<T> {
    const [{ computeDashboardPayload, computeDatasetInsights }, { applyCleaningActionToTable, getTablePreview, parseRawBytesToTable, profileTable }] =
      await Promise.all([
        import('@/engines/analyticsEngine'),
        import('@/engines/ingestionEngine'),
      ]);

    if (type === 'ingestBytes') {
      const p = payload as {
        datasetId: string;
        bytes: Uint8Array;
        filename: string;
        fileFormat: 'csv' | 'xlsx' | 'json';
        maxUploadMb?: number;
        maxRows?: number;
      };
      const table = await parseRawBytesToTable(p.bytes, p.filename, p.fileFormat, p.maxUploadMb, p.maxRows);
      const { columns, quality } = profileTable(table);
      this.fallbackTables.set(p.datasetId, table);
      const workingParquet = new TextEncoder().encode(JSON.stringify(table));
      return {
        rowCount: table.rows.length,
        columnCount: columns.length,
        columns,
        quality,
        workingParquet,
      } as T;
    }

    const resolveFallbackTable = (datasetId: string, storageBytes?: Uint8Array): TabularDataset => {
      const cached = this.fallbackTables.get(datasetId);
      if (cached) return cached;
      if (storageBytes) {
        const parsed = JSON.parse(new TextDecoder().decode(storageBytes)) as TabularDataset;
        this.fallbackTables.set(datasetId, parsed);
        return parsed;
      }
      throw new Error('Dataset table not loaded in memory.');
    };

    if (type === 'previewDataset') {
      const p = payload as { datasetId: string; storageBytes?: Uint8Array; page: number; pageSize: number };
      const table = resolveFallbackTable(p.datasetId, p.storageBytes);
      return getTablePreview(table, p.datasetId, p.page, p.pageSize) as T;
    }

    if (type === 'cleanDataset') {
      const p = payload as {
        datasetId: string;
        storageBytes?: Uint8Array;
        rawBytes?: Uint8Array;
        rawFilename?: string;
        rawFormat?: 'csv' | 'xlsx' | 'json';
        action: 'drop_duplicates' | 'drop_missing_rows' | 'fill_missing_median' | 'fill_missing_mode' | 'revert_to_raw';
        column?: string | null;
      };
      let rawTable: TabularDataset | null = null;
      if (p.action === 'revert_to_raw' && p.rawBytes && p.rawFilename && p.rawFormat) {
        rawTable = await parseRawBytesToTable(p.rawBytes, p.rawFilename, p.rawFormat);
      }
      const base = rawTable || resolveFallbackTable(p.datasetId, p.storageBytes);
      const rowsBefore = base.rows.length;
      const cleaned = applyCleaningActionToTable(base, p.action, p.column, rawTable);
      const { columns, quality } = profileTable(cleaned);
      this.fallbackTables.set(p.datasetId, cleaned);
      const workingParquet = new TextEncoder().encode(JSON.stringify(cleaned));
      return {
        rowCount: cleaned.rows.length,
        columnCount: columns.length,
        rowsBefore,
        rowsAfter: cleaned.rows.length,
        columns,
        quality,
        workingParquet,
      } as T;
    }

    if (type === 'computeDashboard') {
      const p = payload as {
        datasetId: string;
        storageBytes?: Uint8Array;
        columns: ColumnProfile[];
        spec: DashboardSpec;
        dateFrom?: string | null;
        dateTo?: string | null;
      };
      const table = resolveFallbackTable(p.datasetId, p.storageBytes);
      const cols = p.columns.length > 0 ? p.columns : profileTable(table).columns;
      return (await computeDashboardPayload(table, cols, p.spec, undefined, p.dateFrom, p.dateTo)) as T;
    }

    if (type === 'computeInsights') {
      const p = payload as { datasetId: string; storageBytes?: Uint8Array; columns?: ColumnProfile[] };
      const table = resolveFallbackTable(p.datasetId, p.storageBytes);
      const cols = p.columns && p.columns.length > 0 ? p.columns : profileTable(table).columns;
      return computeDatasetInsights(p.datasetId, table, cols) as T;
    }

    if (type === 'evictDataset') {
      const p = payload as { datasetId: string };
      this.fallbackTables.delete(p.datasetId);
      return { evicted: true } as T;
    }

    throw new Error(`Unsupported operation '${type}'`);
  }

  ingestBytes(params: {
    datasetId: string;
    bytes: Uint8Array;
    filename: string;
    fileFormat: 'csv' | 'xlsx' | 'json';
    maxUploadMb?: number;
    maxRows?: number;
    signal?: AbortSignal;
  }): Promise<IngestResult> {
    const copy = params.bytes.slice();
    return this.callWorker<IngestResult>(
      'ingestBytes',
      {
        datasetId: params.datasetId,
        bytes: copy,
        filename: params.filename,
        fileFormat: params.fileFormat,
        maxUploadMb: params.maxUploadMb,
        maxRows: params.maxRows,
      },
      [copy.buffer],
      params.signal
    );
  }

  previewDataset(params: {
    datasetId: string;
    storageBytes?: Uint8Array;
    page: number;
    pageSize: number;
    signal?: AbortSignal;
  }): Promise<DatasetPreviewResponse> {
    const bytesCopy = params.storageBytes?.slice();
    return this.callWorker<DatasetPreviewResponse>(
      'previewDataset',
      {
        datasetId: params.datasetId,
        storageBytes: bytesCopy,
        page: params.page,
        pageSize: params.pageSize,
      },
      bytesCopy ? [bytesCopy.buffer] : [],
      params.signal
    );
  }

  cleanDataset(params: {
    datasetId: string;
    storageBytes?: Uint8Array;
    rawBytes?: Uint8Array;
    rawFilename?: string;
    rawFormat?: 'csv' | 'xlsx' | 'json';
    action: 'drop_duplicates' | 'drop_missing_rows' | 'fill_missing_median' | 'fill_missing_mode' | 'revert_to_raw';
    column?: string | null;
  }): Promise<CleanResult> {
    const storageCopy = params.storageBytes?.slice();
    const rawCopy = params.rawBytes?.slice();
    const transfers: Transferable[] = [];
    if (storageCopy) transfers.push(storageCopy.buffer);
    if (rawCopy) transfers.push(rawCopy.buffer);

    return this.callWorker<CleanResult>(
      'cleanDataset',
      {
        datasetId: params.datasetId,
        storageBytes: storageCopy,
        rawBytes: rawCopy,
        rawFilename: params.rawFilename,
        rawFormat: params.rawFormat,
        action: params.action,
        column: params.column ?? null,
      },
      transfers
    );
  }

  computeDashboard(params: {
    datasetId: string;
    storageBytes?: Uint8Array;
    columns: ColumnProfile[];
    spec: DashboardSpec;
    dateFrom?: string | null;
    dateTo?: string | null;
    signal?: AbortSignal;
  }): Promise<ComputedDashboardPayload> {
    const bytesCopy = params.storageBytes?.slice();
    return this.callWorker<ComputedDashboardPayload>(
      'computeDashboard',
      {
        datasetId: params.datasetId,
        storageBytes: bytesCopy,
        columns: params.columns,
        spec: params.spec,
        dateFrom: params.dateFrom ?? null,
        dateTo: params.dateTo ?? null,
      },
      bytesCopy ? [bytesCopy.buffer] : [],
      params.signal
    );
  }

  computeInsights(params: {
    datasetId: string;
    storageBytes?: Uint8Array;
    columns?: ColumnProfile[];
    signal?: AbortSignal;
  }): Promise<DatasetInsightsResponse> {
    const bytesCopy = params.storageBytes?.slice();
    return this.callWorker<DatasetInsightsResponse>(
      'computeInsights',
      {
        datasetId: params.datasetId,
        storageBytes: bytesCopy,
        columns: params.columns,
      },
      bytesCopy ? [bytesCopy.buffer] : [],
      params.signal
    );
  }

  evictDataset(datasetId: string): Promise<{ evicted: boolean }> {
    return this.callWorker<{ evicted: boolean }>('evictDataset', { datasetId });
  }

  dispose(): void {
    for (const req of this.pending.values()) {
      window.clearTimeout(req.timeoutId);
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}

export const analyticsWorker = new AnalyticsWorkerClient();
