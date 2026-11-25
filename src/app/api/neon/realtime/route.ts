import { NextResponse } from 'next/server';
import { signRealtimeQuery } from '@/lib/neon-realtime';

export async function GET() {
  const realtimeUrl = process.env.NEON_REALTIME_URL;
  const secret = process.env.NEON_REALTIME_SECRET;

  if (!realtimeUrl || !secret) {
    return NextResponse.json({ enabled: false });
  }

  try {
    const token = signRealtimeQuery(
      'SELECT collection, record_id, updated_at FROM public.siteprocure_entities ORDER BY updated_at DESC LIMIT 20'
    );
    return NextResponse.json({
      enabled: true,
      realtimeUrl,
      token,
    });
  } catch {
    return NextResponse.json({ enabled: false });
  }
}

