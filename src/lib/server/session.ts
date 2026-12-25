import crypto from 'node:crypto';
import type { UserRole } from '@/types';

/** Named __session because Firebase Hosting passes only a cookie of that name through to the app behind amar-infra-ltd.web.app. */
export const SESSION_COOKIE_NAME = '__session';

/** How long a sign-in lasts. After this the person signs in again with their PIN. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

const ROLES: readonly UserRole[] = ['director', 'purchase_head', 'purchaser', 'site_engineer', 'viewer', 'explorer'];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** What the signed cookie carries. Scope (sites, materials) is read fresh from the database on every request. */
export interface SessionClaims {
  /** User id */
  uid: string;
  role: UserRole;
  /** PIN version when the session was issued; a PIN change or reset ends older sessions. */
  pv: number;
  /** Issued at, epoch seconds */
  iat: number;
  /** Expires at, epoch seconds */
  exp: number;
}

export class SessionConfigError extends Error {}

/**
 * The key that signs sessions. It must be its own random secret (Secret Manager in production),
 * at least 32 characters, never derived from another credential.
 */
function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32) {
    throw new SessionConfigError('SESSION_SECRET is not set (or shorter than 32 characters).');
  }
  return secret;
}

function sign(encoded: string): string {
  return crypto.createHmac('sha256', sessionSecret()).update(`session:${encoded}`).digest('base64url');
}

export function signSession(claims: Omit<SessionClaims, 'iat' | 'exp'>, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const full: SessionClaims = { ...claims, iat, exp: iat + SESSION_TTL_SECONDS };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  return `${encoded}.${sign(encoded)}`;
}

export function verifySession(token: string | null | undefined, now = Date.now()): SessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encoded, signature] = parts;

  const expected = Buffer.from(sign(encoded));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  try {
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SessionClaims>;
    if (
      typeof claims.uid !== 'string' ||
      !isUserRole(claims.role) ||
      typeof claims.pv !== 'number' ||
      typeof claims.iat !== 'number' ||
      typeof claims.exp !== 'number'
    ) {
      return null;
    }
    if (claims.exp <= Math.floor(now / 1000)) return null;
    return claims as SessionClaims;
  } catch {
    return null;
  }
}

export function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function sessionFromRequest(request: Request): SessionClaims | null {
  return verifySession(readCookie(request.headers.get('cookie'), SESSION_COOKIE_NAME));
}

function isLocalHttp(request: Request): boolean {
  const url = new URL(request.url);
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
}

/**
 * Session cookie: unreadable from scripts, sent only over HTTPS (plain http is allowed for localhost
 * development only), never sent on requests from other sites, and expiring with the session.
 */
export function sessionCookieOptions(request: Request) {
  return {
    httpOnly: true,
    secure: !isLocalHttp(request),
    sameSite: 'strict' as const,
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  };
}

export function clearedCookieOptions(request: Request) {
  return { ...sessionCookieOptions(request), maxAge: 0 };
}
