/**
 * IndexedDB cache for working Parquet buffers, raw uploaded files, report blobs,
 * and standalone local-mode records (used when Supabase is unconfigured).
 * Falls back transparently to an in-memory Map in environments without IndexedDB.
 */

const DB_NAME = 'vectalis_local_v1';
const DB_VERSION = 1;
const FILE_STORE = 'files';
const KV_STORE = 'records';

const memoryFiles = new Map<string, Uint8Array>();
const memoryRecords = new Map<string, unknown>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(FILE_STORE)) {
            db.createObjectStore(FILE_STORE);
          }
          if (!db.objectStoreNames.contains(KV_STORE)) {
            db.createObjectStore(KV_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function putCachedBytes(key: string, bytes: Uint8Array): Promise<void> {
  const copy = bytes.slice();
  memoryFiles.set(key, copy);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FILE_STORE, 'readwrite');
      tx.objectStore(FILE_STORE).put(copy, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedBytes(key: string): Promise<Uint8Array | null> {
  const mem = memoryFiles.get(key);
  if (mem) return mem;
  const db = await openDb();
  if (!db) return null;
  return new Promise<Uint8Array | null>((resolve) => {
    try {
      const tx = db.transaction(FILE_STORE, 'readonly');
      const req = tx.objectStore(FILE_STORE).get(key);
      req.onsuccess = () => {
        const res = req.result;
        if (res instanceof Uint8Array) {
          memoryFiles.set(key, res);
          resolve(res);
        } else if (res instanceof ArrayBuffer) {
          const view = new Uint8Array(res);
          memoryFiles.set(key, view);
          resolve(view);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteCachedBytes(key: string): Promise<void> {
  memoryFiles.delete(key);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FILE_STORE, 'readwrite');
      tx.objectStore(FILE_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getRecordStore<T>(key: string, fallback: T): Promise<T> {
  if (memoryRecords.has(key)) {
    return memoryRecords.get(key) as T;
  }
  const db = await openDb();
  if (!db) {
    try {
      const ls = localStorage.getItem(`vectalis_rec_${key}`);
      if (ls) {
        const parsed = JSON.parse(ls) as T;
        memoryRecords.set(key, parsed);
        return parsed;
      }
    } catch {
      // ignore
    }
    return fallback;
  }
  return new Promise<T>((resolve) => {
    try {
      const tx = db.transaction(KV_STORE, 'readonly');
      const req = tx.objectStore(KV_STORE).get(key);
      req.onsuccess = () => {
        if (req.result !== undefined) {
          memoryRecords.set(key, req.result);
          resolve(req.result as T);
        } else {
          resolve(fallback);
        }
      };
      req.onerror = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

export async function setRecordStore<T>(key: string, value: T): Promise<void> {
  memoryRecords.set(key, value);
  const db = await openDb();
  if (!db) {
    try {
      localStorage.setItem(`vectalis_rec_${key}`, JSON.stringify(value));
    } catch {
      // ignore quota
    }
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(KV_STORE, 'readwrite');
      tx.objectStore(KV_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
