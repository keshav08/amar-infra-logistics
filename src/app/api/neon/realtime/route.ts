import { NextResponse } from 'next/server';
import { sealChangeSignal } from '@/lib/neon-realtime';
import { requireUser, serverError } from '@/lib/server/request-auth';

/**
 * A sealed live-update subscription for signed-in users: it says when something changed, never what. The browser
 * calls this again about once a minute to renew it, so a signed-out page stops getting updates within a minute.
 */
export async function POST(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;

    const signal = await sealChangeSignal();
    if (!signal) return NextResponse.json({ enabled: false });
    return NextResponse.json({ enabled: true, url: signal.url, sealed: signal.sealed });
  } catch (error) {
    return serverError('neon/realtime POST', error);
  }
}
