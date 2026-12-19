import crypto from 'node:crypto';
import { MAX_UPLOAD_BYTES } from '@/lib/upload-limit';

/** Largest file accepted, after decoding. Photos are compressed on the phone well below this. */
export { MAX_UPLOAD_BYTES };
/** Largest request body: the file as base64 (4/3 larger) plus the JSON around it. */
export const MAX_UPLOAD_REQUEST_BYTES = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 64 * 1024;

export type AllowedFileType = { mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; ext: 'jpg' | 'png' | 'webp' | 'pdf' };

/**
 * The file's type from its first bytes, never from its name or the type the browser claims.
 * Only photos (JPEG, PNG, WebP) and PDFs are accepted; anything else (HTML, SVG, scripts) is refused.
 */
export function sniffFileType(bytes: Uint8Array): AllowedFileType | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (bytes.length >= 3 && starts(0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ext: 'jpg' };
  if (bytes.length >= 8 && starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: 'image/png', ext: 'png' };
  if (
    bytes.length >= 12 &&
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  if (bytes.length >= 5 && starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

export type UploadCheck =
  | { ok: true; bytes: Buffer; type: AllowedFileType }
  | { ok: false; status: 400 | 413 | 415; message: string };

export function checkUpload(dataUrl: unknown): UploadCheck {
  if (typeof dataUrl !== 'string') return { ok: false, status: 400, message: 'No file was sent.' };
  const match = /^data:[^;,]{0,100};base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return { ok: false, status: 400, message: 'The file could not be read.' };
  if ((match[1].length * 3) / 4 > MAX_UPLOAD_BYTES + 3) {
    return { ok: false, status: 413, message: `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` };
  }
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length === 0) return { ok: false, status: 400, message: 'The file is empty.' };
  if (bytes.length > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, message: `The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` };
  }
  const type = sniffFileType(bytes);
  if (!type) return { ok: false, status: 415, message: 'Only photos (JPEG, PNG, WebP) and PDFs can be uploaded.' };
  return { ok: true, bytes, type };
}

/** Where a file is stored: an unguessable name under its folder, so no one can list or guess another file. */
export function storageKey(folder: unknown, type: AllowedFileType, now = new Date()): string {
  const cleanFolder =
    (typeof folder === 'string' ? folder.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) : '') || 'site-evidence';
  const month = now.toISOString().slice(0, 7);
  return `${cleanFolder}/${month}/${crypto.randomUUID()}.${type.ext}`;
}

/** Keys the file route will serve: our own layout, or the older "<folder>/<time>-<name>" one. No paths outside. */
export function isServableKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{1,60}(\/[0-9]{4}-[0-9]{2})?\/[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(key) && !key.includes('..');
}

export const FILE_ROUTE_PREFIX = '/api/files/';

export function fileRouteUrl(key: string): string {
  return `${FILE_ROUTE_PREFIX}${key}`;
}
