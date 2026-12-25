import { isViewOnly } from '@/lib/view-only';
import { NextResponse } from 'next/server';
import { uploadToNeonStorage } from '@/lib/neon-storage';
import { jsonError, requireUser, serverError } from '@/lib/server/request-auth';
import { MAX_UPLOAD_REQUEST_BYTES, checkUpload, fileRouteUrl, storageKey } from '@/lib/server/upload-policy';

/**
 * Stores a photo or PDF in the private bucket. The returned url is this app's own file route, which serves the
 * file only to signed-in users; the bucket itself is never reachable from a browser.
 */
export async function POST(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;

    if (isViewOnly(signedIn.user)) return jsonError(403, 'This login is view only.');

    const length = Number(request.headers.get('content-length') || '0');
    if (length > MAX_UPLOAD_REQUEST_BYTES) return jsonError(413, 'The file is too large.');
    const raw = await request.text();
    if (raw.length > MAX_UPLOAD_REQUEST_BYTES) return jsonError(413, 'The file is too large.');

    let body: { dataUrl?: unknown; folder?: unknown };
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonError(400, 'The upload could not be read.');
    }

    const check = checkUpload(body.dataUrl);
    if (!check.ok) return jsonError(check.status, check.message);

    const key = storageKey(body.folder, check.type);
    try {
      await uploadToNeonStorage(key, check.bytes, check.type.mime, { uploaded_by: signedIn.user.id });
    } catch (error) {
      console.error('[neon/upload] storage', error instanceof Error ? error.message : error);
      return jsonError(502, 'The file could not be stored. It is kept on this phone and will be sent again.');
    }
    return NextResponse.json({ success: true, key, url: fileRouteUrl(key), storage: 'private' });
  } catch (error) {
    return serverError('neon/upload', error);
  }
}
