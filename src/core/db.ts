/** 极简 IndexedDB 封装：方案库 schemes + 键值 kv（自动保存/设置） */

const DB_NAME = 'airfield-lighting-lab';
const DB_VERSION = 1;
const STORE_SCHEMES = 'schemes';
const STORE_KV = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCHEMES)) {
        const s = db.createObjectStore(STORE_SCHEMES, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export interface SchemeRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  project: unknown;
}

export const idb = {
  async putScheme(rec: SchemeRecord): Promise<void> {
    await tx(STORE_SCHEMES, 'readwrite', (s) => s.put(rec) as IDBRequest<IDBValidKey>);
  },
  async getAllSchemes(): Promise<SchemeRecord[]> {
    try {
      return await tx<SchemeRecord[]>(STORE_SCHEMES, 'readonly', (s) => s.getAll() as IDBRequest<SchemeRecord[]>);
    } catch {
      return [];
    }
  },
  async getScheme(id: string): Promise<SchemeRecord | undefined> {
    return tx<SchemeRecord | undefined>(STORE_SCHEMES, 'readonly', (s) => s.get(id) as IDBRequest<SchemeRecord | undefined>);
  },
  async deleteScheme(id: string): Promise<void> {
    await tx(STORE_SCHEMES, 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
  },
  async kvSet(key: string, value: unknown): Promise<void> {
    await tx(STORE_KV, 'readwrite', (s) => s.put(value, key) as IDBRequest<IDBValidKey>);
  },
  async kvGet<T>(key: string): Promise<T | undefined> {
    return tx<T | undefined>(STORE_KV, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  },
  async kvDelete(key: string): Promise<void> {
    await tx(STORE_KV, 'readwrite', (s) => s.delete(key) as IDBRequest<undefined>);
  },
};
