/**
 * The device's database for the server's records (server-copy.ts): a few named texts. localStorage holds about 5 MB for
 * the whole site, less than all the records; IndexedDB has room for them. Every call settles, and a device without
 * IndexedDB, or with no room, simply keeps nothing.
 */
const DB_NAME = 'amar_siteprocure_server_copy';
const STORE_NAME = 'parts';

function open(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Every text kept, by name; empty when there are none or they cannot be read. */
export async function readParts(): Promise<Map<string, string>> {
  const db = await open();
  const out = new Map<string, string>();
  if (!db) return out;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        out.set(String(cursor.key), String(cursor.value));
        cursor.continue();
      };
      tx.oncomplete = () => resolve(out);
      tx.onabort = tx.onerror = () => resolve(new Map());
    } catch {
      resolve(new Map());
    } finally {
      closeAfter(db);
    }
  });
}

/**
 * Reads the named texts and writes what `change` makes of them, as one step: all of it is kept or none of it, and no
 * other tab writes in between. `change` returns null to leave everything as it is; `clear` empties the store first.
 */
export async function changeParts(
  names: string[],
  change: (held: Map<string, string>) => Map<string, string> | null,
  { clear = false }: { clear?: boolean } = {}
): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const held = new Map<string, string>();
      const write = () => {
        const next = change(held);
        if (!next) return;
        if (clear) store.clear();
        next.forEach((text, name) => store.put(text, name));
      };
      let left = names.length;
      if (left === 0) write();
      for (const name of names) {
        const req = store.get(name);
        req.onsuccess = () => {
          if (typeof req.result === 'string') held.set(name, req.result);
          if (--left === 0) write();
        };
      }
      tx.oncomplete = () => resolve(true);
      tx.onabort = tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      closeAfter(db);
    }
  });
}

/** Closing waits for the transaction under way, and lets another tab's version upgrade through. */
function closeAfter(db: IDBDatabase): void {
  try {
    db.close();
  } catch {
    // already closed
  }
}
