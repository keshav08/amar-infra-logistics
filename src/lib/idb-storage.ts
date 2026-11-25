const DB_NAME = 'amar_siteprocure_media';
const STORE_NAME = 'offline_blobs';
const memoryFallback = new Map<string, string>();

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOfflineMedia(key: string, dataUrl: string): Promise<void> {
  memoryFallback.set(key, dataUrl);
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getOfflineMedia(key: string): Promise<string | null> {
  const db = await openMediaDb();
  if (!db) return memoryFallback.get(key) ?? null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : memoryFallback.get(key) ?? null);
      req.onerror = () => resolve(memoryFallback.get(key) ?? null);
    } catch {
      resolve(memoryFallback.get(key) ?? null);
    }
  });
}

export async function deleteOfflineMedia(key: string): Promise<void> {
  memoryFallback.delete(key);
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listOfflineMediaKeys(): Promise<string[]> {
  const db = await openMediaDb();
  if (!db) return Array.from(memoryFallback.keys());
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve((req.result as string[]) || []);
      req.onerror = () => resolve(Array.from(memoryFallback.keys()));
    } catch {
      resolve(Array.from(memoryFallback.keys()));
    }
  });
}

