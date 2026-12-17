/**
 * Secrets (tokens, the Ask API key) in IndexedDB of the extension origin.
 *
 * Content scripts run in the page origin, so they cannot open this database.
 * chrome.storage.local is different: content scripts can read it. Only the
 * service worker and the settings page (chrome-extension://<id>) use this file.
 * The data stays after a browser restart.
 */
const DB = 'palette-secrets';
const STORE = 'kv';

let db: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      db = undefined;
      reject(req.error ?? new Error('IndexedDB failed'));
    };
  });
  return db;
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await open();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = op(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB aborted'));
  });
}

export function getSecret<T>(key: string): Promise<T | undefined> {
  return run<T | undefined>('readonly', (s) => s.get(key));
}

export async function setSecret(key: string, value: unknown): Promise<void> {
  await run('readwrite', (s) => s.put(value, key));
}

export async function removeSecret(key: string): Promise<void> {
  await run('readwrite', (s) => s.delete(key));
}
