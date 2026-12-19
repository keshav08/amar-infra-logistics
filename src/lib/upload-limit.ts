/**
 * The largest file the app takes, on the phone and on the server (Karan, 19 Dec: 8 MB was too small for scanned PDFs).
 * A file travels as base64, a third larger, and the server's host refuses any request above 32 MB: 20 MB is about 27 MB
 * on the way. `proxyClientMaxBodySize` in next.config.ts must stay above that, or the file arrives cut short.
 */
export const MAX_UPLOAD_MB = 20;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/** A file above this is not kept on the phone to send later: inside a record it would stop that record syncing. */
export const MAX_KEPT_OFFLINE_BYTES = 8 * 1024 * 1024;

/** The size of the file a base64 data URL holds. */
export function dataUrlBytes(dataUrl: string): number {
  return ((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4;
}
