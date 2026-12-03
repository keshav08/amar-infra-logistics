import { NextResponse } from 'next/server';
import { getFromNeonStorage } from '@/lib/neon-storage';
import { jsonError, requireUser, serverError } from '@/lib/server/request-auth';
import { isServableKey, sniffFileType } from '@/lib/server/upload-policy';

/**
 * A stored photo or PDF, for signed-in users only. The type sent is the one read from the file's own bytes,
 * and the response cannot run scripts, so a file cannot pose as a page of this app.
 */
export async function GET(request: Request, ctx: RouteContext<'/api/files/[...key]'>) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;

    const { key: parts } = await ctx.params;
    const key = parts.join('/');
    if (!isServableKey(key)) return jsonError(404, 'File not found.');

    let file: Awaited<ReturnType<typeof getFromNeonStorage>>;
    try {
      file = await getFromNeonStorage(key);
    } catch {
      return jsonError(404, 'File not found.');
    }
    const bytes = file.bytes;
    const type = bytes ? sniffFileType(bytes) : null;
    if (!bytes || !type) return jsonError(404, 'File not found.');

    return new NextResponse(Buffer.from(bytes), {
      headers: {
        'Content-Type': type.mime,
        'Content-Length': String(bytes.length),
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (error) {
    return serverError('files', error);
  }
}
