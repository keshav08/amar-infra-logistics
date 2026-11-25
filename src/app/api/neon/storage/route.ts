import { NextResponse } from 'next/server';
import { uploadToNeonStorage, getFromNeonStorage, checkStorageHealth, DEFAULT_BUCKET } from '@/lib/neon-storage';

export async function GET() {
  const health = await checkStorageHealth();
  return NextResponse.json(health);
}

export async function POST(request: Request) {
  try {
    const { key, content, contentType } = await request.json().catch(() => ({}));
    const testKey = key || `test-evidence/grn-receipt-${Date.now()}.txt`;
    const bodyContent = content || `Amar Infra Site Procurement - GRN Verification Receipt at ${new Date().toISOString()}`;

    const uploadResult = await uploadToNeonStorage(
      testKey,
      Buffer.from(bodyContent),
      contentType || 'text/plain',
      {
        uploadedBy: 'SiteProcure-Neon',
        timestamp: new Date().toISOString(),
      }
    );

    // Verify immediate read-back from storage
    const downloaded = await getFromNeonStorage(testKey);
    const readText = downloaded.bytes ? new TextDecoder().decode(downloaded.bytes) : '';

    return NextResponse.json({
      success: true,
      message: 'Successfully written and read back from Neon Object Storage',
      bucket: DEFAULT_BUCKET,
      key: testKey,
      uploadResult,
      verifiedReadText: readText,
    });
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
