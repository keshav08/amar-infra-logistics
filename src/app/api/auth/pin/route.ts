import { NextResponse } from 'next/server';
import { neonAuthStore } from '@/lib/server/auth-store';
import { attemptLogin, setPin } from '@/lib/server/login';
import { clientIp, failureResponse, jsonError, requireUser, serverError } from '@/lib/server/request-auth';
import { SESSION_COOKIE_NAME, sessionCookieOptions, signSession } from '@/lib/server/session';

/**
 * change: the signed-in person sets a new PIN, giving their current one. Their other sessions end.
 * reset:  the Director sets a new PIN for someone else (a forgotten PIN, or an account still on the old demo PIN).
 *         That person's sessions end.
 */
export async function POST(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;
    const { user } = signedIn;
    const body = (await request.json().catch(() => ({}))) as {
      action?: unknown;
      currentPin?: unknown;
      newPin?: unknown;
      userId?: unknown;
    };

    if (body.action === 'change') {
      const check = await attemptLogin(neonAuthStore, { phone: user.phone, role: user.role, pin: body.currentPin, ip: clientIp(request) });
      if (!check.ok) return failureResponse(check);
      const result = await setPin(neonAuthStore, user.id, body.newPin);
      if (!result.ok) return failureResponse(result);
      const response = NextResponse.json({ success: true });
      response.cookies.set(
        SESSION_COOKIE_NAME,
        signSession({ uid: user.id, role: user.role, pv: result.pinVersion }),
        sessionCookieOptions(request)
      );
      return response;
    }

    if (body.action === 'reset') {
      if (user.role !== 'director') return jsonError(403, 'Only the Director can reset a PIN.');
      if (typeof body.userId !== 'string' || body.userId === user.id) {
        return jsonError(400, 'Choose whose PIN to reset. To change your own, use Change PIN.');
      }
      const result = await setPin(neonAuthStore, body.userId, body.newPin);
      if (!result.ok) return failureResponse(result);
      return NextResponse.json({ success: true });
    }

    return jsonError(400, 'Unknown action.');
  } catch (error) {
    return serverError('auth/pin', error);
  }
}
