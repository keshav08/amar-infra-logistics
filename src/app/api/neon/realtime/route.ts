import { NextResponse } from 'next/server';
import { signRealtimeQuery } from '@/lib/neon-realtime';
import { requireUser } from '@/lib/server/request-auth';

/** A signed live-update subscription (record ids and times only, no record contents) for signed-in users. */
export async function GET(request: Request) {
  const signedIn = await requireUser(request);
  if (signedIn instanceof NextResponse) return signedIn;

  const realtimeUrl = process.env.NEON_REALTIME_URL;
  const secret = process.env.NEON_REALTIME_SECRET;
  if (!realtimeUrl || !secret) {
    return NextResponse.json({ enabled: false });
  }

  try {
    const token = signRealtimeQuery(
      'SELECT collection, record_id, updated_at FROM public.siteprocure_entities ORDER BY updated_at DESC LIMIT 20'
    );
    return NextResponse.json({ enabled: true, realtimeUrl, token });
  } catch {
    return NextResponse.json({ enabled: false });
  }
}
