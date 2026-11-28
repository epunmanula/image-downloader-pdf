import { INDEXEDDB_CONFIG } from '@/shared/constants';
import type { SlideSummaryItem, StoredSlideImage } from '@/shared/types';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(INDEXEDDB_CONFIG.NAME, INDEXEDDB_CONFIG.VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(INDEXEDDB_CONFIG.STORE_SLIDES)) {
        const store = db.createObjectStore(INDEXEDDB_CONFIG.STORE_SLIDES, {
          keyPath: 'id',
        });
        store.createIndex('by_session', 'sessionId', { unique: false });
        store.createIndex('by_session_slide', ['sessionId', 'slideNumber'], { unique: true });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function runTx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(INDEXEDDB_CONFIG.STORE_SLIDES, mode);
        const store = tx.objectStore(INDEXEDDB_CONFIG.STORE_SLIDES);
        const req = fn(store);

        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB transaction failed'));
        };
      })
  );
}

export function makeSlideRecordId(sessionId: string, slideNumber: number): string {
  return `${sessionId}:${slideNumber}`;
}

export async function saveSlideImage(record: StoredSlideImage): Promise<void> {
  await runTx('readwrite', (store) => store.put(record));
}

export async function getSlideImage(
  sessionId: string,
  slideNumber: number
): Promise<StoredSlideImage | null> {
  const id = makeSlideRecordId(sessionId, slideNumber);
  const result = await runTx<StoredSlideImage | undefined>('readonly', (store) => store.get(id));
  return result ?? null;
}

export async function getSlidesBySession(
  sessionId: string,
  includeRemoved = false
): Promise<StoredSlideImage[]> {
  const records = await runTx<StoredSlideImage[]>('readonly', (store) => {
    const index = store.index('by_session');
    return index.getAll(IDBKeyRange.only(sessionId));
  });

  return records
    .filter((item) => includeRemoved || !item.removed)
    .sort((a, b) => a.slideNumber - b.slideNumber);
}

export async function getSlideSummariesBySession(
  sessionId: string,
  includeRemoved = false
): Promise<SlideSummaryItem[]> {
  const records = await getSlidesBySession(sessionId, includeRemoved);
  return records.map(({ blob: _blob, ...summary }) => summary);
}

export async function setSlideRemoved(
  sessionId: string,
  slideNumber: number,
  removed: boolean
): Promise<void> {
  const existing = await getSlideImage(sessionId, slideNumber);
  if (!existing) return;
  existing.removed = removed;
  await saveSlideImage(existing);
}

export async function deleteSlideImage(sessionId: string, slideNumber: number): Promise<void> {
  const id = makeSlideRecordId(sessionId, slideNumber);
  await runTx('readwrite', (store) => store.delete(id));
}

export async function deleteSessionSlides(sessionId: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INDEXEDDB_CONFIG.STORE_SLIDES, 'readwrite');
    const store = tx.objectStore(INDEXEDDB_CONFIG.STORE_SLIDES);
    const index = store.index('by_session');
    const req = index.openKeyCursor(IDBKeyRange.only(sessionId));

    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        store.delete(cursor.primaryKey);
        cursor.continue();
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to delete session slides'));
    };
  });
}

export async function clearAllSlides(): Promise<void> {
  await runTx('readwrite', (store) => store.clear());
}
