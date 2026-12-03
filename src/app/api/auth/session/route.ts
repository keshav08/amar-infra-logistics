import { NextResponse } from 'next/server';
import { neonAuthStore } from '@/lib/server/auth-store';
import { attemptLogin } from '@/lib/server/login';
import { clientIp, failureResponse, jsonError, requireUser, serverError } from '@/lib/server/request-auth';
import {
  SESSION_COOKIE_NAME,
  SessionConfigError,
  clearedCookieOptions,
  readCookie,
  sessionCookieOptions,
  signSession,
} from '@/lib/server/session';

/** Who is signed in on this browser, from the session cookie. */
export async function GET(request: Request) {
  try {
    if (!readCookie(request.headers.get('cookie'), SESSION_COOKIE_NAME)) {
      return NextResponse.json({ authenticated: false });
    }
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) {
      if (signedIn.status !== 401) return signedIn;
      const response = NextResponse.json({ authenticated: false });
      response.cookies.set(SESSION_COOKIE_NAME, '', clearedCookieOptions(request));
      return response;
    }
    return NextResponse.json({ authenticated: true, user: signedIn.user, expiresAt: signedIn.claims.exp });
  } catch (error) {
    return serverError('auth/session GET', error);
  }
}

/** Sign in with phone number, role and PIN. */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { phone?: unknown; role?: unknown; pin?: unknown };
    const outcome = await attemptLogin(neonAuthStore, { phone: body.phone, role: body.role, pin: body.pin, ip: clientIp(request) });
    if (!outcome.ok) return failureResponse(outcome);

    const token = signSession({ uid: outcome.user.id, role: outcome.user.role, pv: outcome.pinVersion });
    const response = NextResponse.json({ success: true, user: outcome.user });
    response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(request));
    return response;
  } catch (error) {
    if (error instanceof SessionConfigError) return jsonError(503, 'Sign-in is not configured on the server.');
    return serverError('auth/session POST', error);
  }
}

/** Sign out: the cookie is cleared. */
export async function DELETE(request: Request) {
  const response = NextResponse.json({ success: true });
  response.cookies.set(SESSION_COOKIE_NAME, '', clearedCookieOptions(request));
  return response;
}
