import crypto from 'node:crypto';
import type { UserRole } from '@/types';

export const SESSION_COOKIE_NAME = 'amar_siteprocure_session';
export const OTP_CHALLENGE_COOKIE = 'amar_siteprocure_otp';

export interface VerifiedSession {
  userId: string;
  role: UserRole;
  name: string;
  siteId?: string;
  issuedAt: number;
}

export function isStrictAuthEnabled(): boolean {
  return process.env.SITEPROCURE_STRICT_AUTH === 'true';
}

function getSessionSecret(): string {
  return process.env.NEON_REALTIME_SECRET || process.env.DATABASE_URL || 'amar-infra-dev-session-key';
}

export function signOtpChallenge(phone: string, otp: string): string {
  const payload = { phone: phone.replace(/[^0-9]/g, '').slice(-10), otp, issuedAt: Date.now() };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const hmac = crypto.createHmac('sha256', getSessionSecret());
  hmac.update(`otp:${encoded}`);
  return `${encoded}.${hmac.digest('hex')}`;
}

export function verifyOtpChallenge(token: string | null | undefined, phone: string, enteredOtp: string): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const hmac = crypto.createHmac('sha256', getSessionSecret());
  hmac.update(`otp:${encoded}`);
  const expected = hmac.digest('hex');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      phone?: string;
      otp?: string;
      issuedAt?: number;
    };
    const expired = !parsed.issuedAt || Date.now() - parsed.issuedAt > 5 * 60 * 1000;
    const cleanPhone = phone.replace(/[^0-9]/g, '').slice(-10);
    const phoneMatch = !cleanPhone || !parsed.phone || parsed.phone === cleanPhone;
    return !expired && phoneMatch && parsed.otp === enteredOtp.trim();
  } catch {
    return false;
  }
}

export function authorizeSyncMutation(
  session: VerifiedSession | null,
  items: Array<{ collection: string; record: Record<string, unknown> }>
): { allowed: true } | { allowed: false; status: number; error: string } {
  if (isStrictAuthEnabled() && !session) {
    return { allowed: false, status: 401, error: 'Authentication required for sync mutations.' };
  }
  if (!session) return { allowed: true };

  if (session.role === 'site_engineer') {
    const forbiddenCollections = new Set([
      'siteprocure_payments',
      'siteprocure_advance_payments',
      'siteprocure_sites',
      'siteprocure_vendors',
      'siteprocure_items',
      'siteprocure_company',
      'siteprocure_user_perms',
      'siteprocure_invoices',
    ]);
    const restricted = items.some((it) => forbiddenCollections.has(it.collection));
    if (restricted) {
      return {
        allowed: false,
        status: 403,
        error: 'Role site_engineer is not permitted to mutate financial, vendor, or site master collections.',
      };
    }
    if (session.siteId) {
      const crossSite = items.some((it) => {
        const recSite = (it.record.site_id || it.record.site_to_id) as string | undefined;
        return Boolean(recSite && recSite !== session.siteId);
      });
      if (crossSite) {
        return {
          allowed: false,
          status: 403,
          error: `Role site_engineer can only mutate records for assigned site (${session.siteId}).`,
        };
      }
    }
  }

  if (session.role === 'purchaser') {
    const settledPayment = items.some(
      (it) => it.collection === 'siteprocure_payments' && it.record.status === 'Paid'
    );
    const masterEdit = items.some(
      (it) =>
        it.collection === 'siteprocure_sites' ||
        it.collection === 'siteprocure_company' ||
        it.collection === 'siteprocure_user_perms'
    );
    if (settledPayment || masterEdit) {
      return {
        allowed: false,
        status: 403,
        error: 'Role purchaser cannot settle payments or modify master site/company governance.',
      };
    }
  }

  if (session.role === 'store_accounts') {
    const governanceEdit = items.some(
      (it) =>
        it.collection === 'siteprocure_sites' ||
        it.collection === 'siteprocure_company' ||
        it.collection === 'siteprocure_user_perms'
    );
    if (governanceEdit) {
      return {
        allowed: false,
        status: 403,
        error: 'Role store_accounts cannot modify master site or company configuration.',
      };
    }
  }

  return { allowed: true };
}

export function signSessionToken(payloadObj: VerifiedSession): string {
  const encoded = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const hmac = crypto.createHmac('sha256', getSessionSecret());
  hmac.update(encoded);
  return `${encoded}.${hmac.digest('hex')}`;
}

export function verifySessionToken(token: string | undefined | null): VerifiedSession | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const hmac = crypto.createHmac('sha256', getSessionSecret());
  hmac.update(encoded);
  const expectedSig = hmac.digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as VerifiedSession;
    if (!decoded?.userId || !decoded?.role) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';');
  for (const part of cookies) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

export function getSessionFromRequest(request: Request): {
  present: boolean;
  session: VerifiedSession | null;
} {
  const token = parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (!token) {
    return { present: false, session: null };
  }
  return { present: true, session: verifySessionToken(token) };
}

