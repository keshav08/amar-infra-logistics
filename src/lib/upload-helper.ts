'use client';

import { saveOfflineMedia, listOfflineMediaKeys, getOfflineMedia, deleteOfflineMedia } from './idb-storage';
import { apiFetch } from './api-client';
import { MAX_KEPT_OFFLINE_BYTES, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, dataUrlBytes } from './upload-limit';

/** A file that was not uploaded and cannot wait on the phone. Its message is written to be shown to the person. */
export class UploadError extends Error {}

/** What to show when attaching a file fails: why it was refused, or `fallback` for anything unforeseen. */
export const uploadProblem = (err: unknown, fallback: string): string => (err instanceof UploadError ? err.message : fallback);

/**
 * Uploads compressed data URLs (site indent slips, weighbridge parchi, tax invoices)
 * to Neon Object Storage via /api/neon/upload when online, persisting offline blobs in IndexedDB.
 * Throws an UploadError for a file above the limit, and for a large one that could not be sent now.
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

  const size = dataUrlBytes(dataUrl);
  if (size > MAX_UPLOAD_BYTES) throw new UploadError(`This file is larger than ${MAX_UPLOAD_MB} MB. Choose a smaller one.`);
  const keepForLater = async () => {
    if (size > MAX_KEPT_OFFLINE_BYTES) {
      throw new UploadError('This large file could not be uploaded. Check the internet connection and attach it again.');
    }
    await saveOfflineMedia(`pending-${Date.now()}-${fileName}`, JSON.stringify({ dataUrl, fileName, folder }));
    return dataUrl;
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return keepForLater();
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

    if (!res.ok) return await keepForLater();
    const json = await res.json();
    return typeof json.url === 'string' && json.url.length > 0 ? json.url : dataUrl;
  } catch (err) {
    if (err instanceof UploadError) throw err;
    return keepForLater();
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

