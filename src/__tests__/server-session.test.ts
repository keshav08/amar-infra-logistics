import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  SESSION_TTL_SECONDS,
  SessionConfigError,
  clearedCookieOptions,
  sessionCookieOptions,
  sessionFromRequest,
  signSession,
  verifySession,
} from '@/lib/server/session';

const SECRET = 'test-secret-0123456789-abcdefghijklmnop';
const claims = { uid: 'user-ravi', role: 'site_engineer' as const, pv: 1 };

describe('the session cookie', () => {
  const original = process.env.SESSION_SECRET;
  beforeEach(() => {
    process.env.SESSION_SECRET = SECRET;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = original;
  });

  it('is signed: a changed role, user or signature is refused', () => {
    const token = signSession(claims);
    expect(verifySession(token)?.uid).toBe('user-ravi');

    const [payload, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), role: 'director' })).toString('base64url');
    expect(verifySession(`${forged}.${signature}`)).toBeNull();
    expect(verifySession(`${payload}.${signature.slice(0, -2)}xx`)).toBeNull();
    expect(verifySession('one-part')).toBeNull();
    expect(verifySession(undefined)).toBeNull();
  });

  it(`expires after ${SESSION_TTL_SECONDS / 3600} hours`, () => {
    const issued = new Date('2026-12-03T08:00:00Z').getTime();
    const token = signSession(claims, issued);
    expect(verifySession(token, issued + (SESSION_TTL_SECONDS - 60) * 1000)).not.toBeNull();
    expect(verifySession(token, issued + (SESSION_TTL_SECONDS + 1) * 1000)).toBeNull();
  });

  it('is signed with its own secret, with no fallback: another key cannot verify it, and none means no sign-in', () => {
    const token = signSession(claims);
    process.env.SESSION_SECRET = 'a-different-secret-0123456789-abcdefgh';
    expect(verifySession(token)).toBeNull();

    process.env.SESSION_SECRET = 'too-short';
    expect(() => signSession(claims)).toThrow(SessionConfigError);
    delete process.env.SESSION_SECRET;
    process.env.DATABASE_URL ??= 'postgresql://not-used-as-a-key';
    expect(() => signSession(claims)).toThrow(SessionConfigError);
  });

  it('is unreadable from scripts, HTTPS only, never sent from other sites, and expires with the session', () => {
    const live = sessionCookieOptions(new Request('https://amarinfra.co.in/api/auth/session'));
    expect(live).toEqual({ httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: SESSION_TTL_SECONDS });
    // Plain http is allowed for localhost development only
    expect(sessionCookieOptions(new Request('http://localhost:3000/api/auth/session')).secure).toBe(false);
    expect(sessionCookieOptions(new Request('http://amarinfra.co.in/api/auth/session')).secure).toBe(true);
    expect(clearedCookieOptions(new Request('https://amarinfra.co.in/')).maxAge).toBe(0);
  });

  it('is read from the request cookie header', () => {
    const token = signSession(claims);
    const request = new Request('https://amarinfra.co.in/api/neon/sync', {
      headers: { cookie: `theme=dark; amar_siteprocure_session=${encodeURIComponent(token)}` },
    });
    expect(sessionFromRequest(request)?.role).toBe('site_engineer');
    expect(sessionFromRequest(new Request('https://amarinfra.co.in/api/neon/sync'))).toBeNull();
  });
});
