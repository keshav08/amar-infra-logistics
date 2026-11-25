import { NextResponse } from 'next/server';
import { uploadToNeonStorage } from '@/lib/neon-storage';
import { getSessionFromRequest, isStrictAuthEnabled } from '@/lib/server-auth';

export async function POST(request: Request) {
  try {
    const { present, session } = getSessionFromRequest(request);
    if ((present && !session) || (isStrictAuthEnabled() && !session)) {
      return NextResponse.json(
        { success: false, error: present ? 'Invalid session cookie.' : 'Authentication required.' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { dataUrl, fileName, contentType, folder } = body as {
      dataUrl?: string;
      fileName?: string;
      contentType?: string;
      folder?: string;
    };

    if (!dataUrl || typeof dataUrl !== 'string') {
      return NextResponse.json(
        { success: false, error: 'dataUrl is required' },
        { status: 400 }
      );
    }

    // Parse base64 data URL (e.g. data:image/jpeg;base64,...)
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) {
      // Already an HTTP/remote URL
      return NextResponse.json({
        success: true,
        url: dataUrl,
        storage: 'passthrough',
      });
    }

    const detectedType = contentType || match[1] || 'application/octet-stream';
    const buffer = Buffer.from(match[2], 'base64');
    const cleanFolder = (folder || 'site-evidence').replace(/[^a-zA-Z0-9_-]/g, '');
    const safeName = (fileName || `doc-${Date.now()}.jpg`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `${cleanFolder}/${Date.now()}-${safeName}`;

    try {
      const uploaded = await uploadToNeonStorage(objectKey, buffer, detectedType, {
        uploaded_by: 'siteprocure',
      });
      return NextResponse.json({
        success: true,
        key: uploaded.key,
        url: uploaded.url,
        etag: uploaded.etag,
        storage: 'neon-s3',
      });
    } catch (s3Err) {
      // Graceful fallback to embedded dataUrl so offline/sandbox usage never loses documents
      return NextResponse.json({
        success: true,
        url: dataUrl,
        storage: 'local-fallback',
        warning: s3Err instanceof Error ? s3Err.message : String(s3Err),
      });
    }
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

