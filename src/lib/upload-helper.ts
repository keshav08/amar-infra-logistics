'use client';

import { saveOfflineMedia, listOfflineMediaKeys, getOfflineMedia, deleteOfflineMedia } from './idb-storage';
import { apiFetch } from './api-client';

/**
 * Uploads compressed data URLs (site indent slips, weighbridge parchi, tax invoices)
 * to Neon Object Storage via /api/neon/upload when online, persisting offline blobs in IndexedDB.
 */
export async function uploadDocumentToCloud(
  dataUrl: string,
  options?: { fileName?: string; folder?: string }
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:')) {
    return dataUrl;
  }

  const fileName = options?.fileName || `doc-${Date.now()}.jpg`;
  const folder = options?.folder || 'site-evidence';

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await saveOfflineMedia(`pending-${Date.now()}-${fileName}`, JSON.stringify({ dataUrl, fileName, folder }));
    return dataUrl;
  }

  try {
    const res = await apiFetch('/api/neon/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataUrl,
        fileName,
        folder,
      }),
    });

    if (!res.ok) {
      await saveOfflineMedia(`pending-${Date.now()}-${fileName}`, JSON.stringify({ dataUrl, fileName, folder }));
      return dataUrl;
    }
    const json = await res.json();
    return typeof json.url === 'string' && json.url.length > 0 ? json.url : dataUrl;
  } catch {
    await saveOfflineMedia(`pending-${Date.now()}-${fileName}`, JSON.stringify({ dataUrl, fileName, folder }));
    return dataUrl;
  }
}

export async function flushOfflineMediaUploads(): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  const keys = await listOfflineMediaKeys();
  let uploadedCount = 0;

  for (const key of keys) {
    if (!key.startsWith('pending-')) continue;
    const raw = await getOfflineMedia(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as { dataUrl?: string; fileName?: string; folder?: string };
      if (!parsed.dataUrl) {
        await deleteOfflineMedia(key);
        continue;
      }
      const res = await apiFetch('/api/neon/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (res.ok) {
        await deleteOfflineMedia(key);
        uploadedCount++;
      }
    } catch {
      // Retain in IndexedDB for next sync attempt
    }
  }
  return uploadedCount;
}

