import { NextResponse } from 'next/server';
import type { UserRole } from '@/types';
import { neonAuthStore, type AuthStore } from './auth-store';
import { loadSessionUser, type AuthFailure, type PublicUser } from './login';
import { SessionConfigError, sessionFromRequest, type SessionClaims } from './session';

export interface SignedIn {
  user: PublicUser;
  claims: SessionClaims;
}

export function jsonError(status: number, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, error: message, ...extra }, { status });
}

export function failureResponse(failure: AuthFailure) {
  const response = jsonError(failure.status, failure.message, { code: failure.code });
  if (failure.retryAfterSeconds) response.headers.set('Retry-After', String(failure.retryAfterSeconds));
  return response;
}

// Google's load balancers and private networks: hops added by the hosting, not the visitor's address
function isInfrastructureAddress(ip: string): boolean {
  return (
    /^35\.191\./.test(ip) ||
    /^130\.211\.[0-3]\./.test(ip) ||
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    /^(127\.|::1$|fc|fd)/i.test(ip)
  );
}

/**
 * The network address rate limits are counted against. Each proxy appends the address it saw to
 * X-Forwarded-For, so reading from the right past the hosting's own hops gives the one a client cannot forge;
 * anything further left was written by the client.
 */
export function clientIp(request: Request): string {
  const hops = (request.headers.get('x-forwarded-for') || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    if (!isInfrastructureAddress(hops[i])) return hops[i];
  }
  return hops[0] || request.headers.get('x-real-ip') || 'unknown';
}

/** The signed-in user, or the response to send instead (401, or 503 when the server has no session secret). */
export async function requireUser(
  request: Request,
  roles?: readonly UserRole[],
  store: AuthStore = neonAuthStore
): Promise<SignedIn | NextResponse> {
  let claims: SessionClaims | null;
  try {
    claims = sessionFromRequest(request);
  } catch (error) {
    if (error instanceof SessionConfigError) return jsonError(503, 'Sign-in is not configured on the server.');
    throw error;
  }
  if (!claims) return jsonError(401, 'Sign in to continue.', { code: 'SIGNED_OUT' });

  const user = await loadSessionUser(store, claims);
  if (!user) return jsonError(401, 'Your session has ended. Sign in again.', { code: 'SIGNED_OUT' });
  if (roles && !roles.includes(user.role)) return jsonError(403, 'Your role cannot do this.');
  return { user, claims };
}

/** Logs the error on the server and gives the client a message without internals (no SQL, keys or stack). */
export function serverError(route: string, error: unknown) {
  console.error(`[${route}]`, error instanceof Error ? error.message : error);
  return jsonError(500, 'Something went wrong on the server. Try again.');
}
