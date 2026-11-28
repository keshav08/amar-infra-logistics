import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  authorizeSyncMutation,
  getSessionFromRequest,
  parseCookieHeader,
  signOtpChallenge,
  signSessionToken,
  verifyOtpChallenge,
  verifySessionToken,
} from '@/lib/server-auth';

describe('Amar Infra SiteProcure — Auth, OTP & 4-Role RBAC Security', () => {
  const originalStrict = process.env.SITEPROCURE_STRICT_AUTH;

  beforeEach(() => {
    delete process.env.SITEPROCURE_STRICT_AUTH;
  });

  afterEach(() => {
    if (originalStrict === undefined) {
      delete process.env.SITEPROCURE_STRICT_AUTH;
    } else {
      process.env.SITEPROCURE_STRICT_AUTH = originalStrict;
    }
  });

  it('rejects missing, malformed, and signature-tampered session tokens', () => {
    expect(verifySessionToken(undefined)).toBeNull();
    expect(verifySessionToken(null)).toBeNull();
    expect(verifySessionToken('single-segment')).toBeNull();
    expect(verifySessionToken('.empty-payload')).toBeNull();

    const valid = signSessionToken({
      userId: 'user-director',
      role: 'director',
      name: 'Amar Singhania',
      issuedAt: Date.now(),
    });
    expect(verifySessionToken(valid)?.role).toBe('director');

    const [payload] = valid.split('.');
    expect(verifySessionToken(`${payload}.0000`)).toBeNull();

    const badPayload = Buffer.from(JSON.stringify({ hello: 'world' })).toString('base64url');
    const badSigned = `${badPayload}.${valid.split('.')[1]}`;
    expect(verifySessionToken(badSigned)).toBeNull();
  });

  it('validates phone matching and OTP mismatches in verifyOtpChallenge', () => {
    const challenge = signOtpChallenge('+91 98261 10001', '654321');
    expect(verifyOtpChallenge(challenge, '9826110001', ' 654321 ')).toBe(true);
    expect(verifyOtpChallenge(challenge, '9826110001', '000000')).toBe(false);
    expect(verifyOtpChallenge(challenge, '9999999999', '654321')).toBe(false);
    expect(verifyOtpChallenge('tampered.challenge', '9826110001', '654321')).toBe(false);
  });

  it('parses cookie headers and extracts session tokens from Request objects', () => {
    const token = signSessionToken({
      userId: 'user-yogesh',
      role: 'purchase_head',
      name: 'Yogesh Sir',
      issuedAt: Date.now(),
    });
    const header = `foo=bar; amar_siteprocure_session=${encodeURIComponent(token)}; theme=dark`;
    expect(parseCookieHeader(header, 'amar_siteprocure_session')).toBe(token);
    expect(parseCookieHeader(header, 'missing')).toBeNull();

    const req = new Request('https://example.test/api/neon/sync', {
      headers: { cookie: header },
    });
    const parsed = getSessionFromRequest(req);
    expect(parsed.present).toBe(true);
    expect(parsed.session?.role).toBe('purchase_head');

    const unauthReq = new Request('https://example.test/api/neon/sync');
    expect(getSessionFromRequest(unauthReq)).toEqual({ present: false, session: null });
  });

  it('enforces full RBAC matrix across director, site_engineer, purchase_head, and purchaser', () => {
    // 1. Strict mode blocks unauthenticated sync
    process.env.SITEPROCURE_STRICT_AUTH = 'true';
    expect(
      authorizeSyncMutation(null, [{ collection: 'siteprocure_requirements', record: { id: 'R1' } }])
    ).toMatchObject({ allowed: false, status: 401 });

    // 2. Site Engineer: blocked on payments & cross-site edits; allowed on own site requirements/grn
    const seSession = {
      userId: 'user-se-1',
      role: 'site_engineer' as const,
      name: 'Ramesh Mohanty',
      siteId: 'site-odi',
      issuedAt: Date.now(),
    };
    expect(
      authorizeSyncMutation(seSession, [{ collection: 'siteprocure_payments', record: { id: 'P1' } }])
    ).toMatchObject({ allowed: false, status: 403 });
    expect(
      authorizeSyncMutation(seSession, [
        { collection: 'siteprocure_requirements', record: { id: 'R1', site_id: 'site-cg3' } },
      ])
    ).toMatchObject({ allowed: false, status: 403 });
    expect(
      authorizeSyncMutation(seSession, [
        { collection: 'siteprocure_requirements', record: { id: 'R1', site_id: 'site-odi' } },
      ])
    ).toEqual({ allowed: true });

    // 3. Purchase Associate (purchaser): allowed on invoices/challans/POs, blocked on Paid settlement & site governance
    const purSession = {
      userId: 'user-purchaser',
      role: 'purchaser' as const,
      name: 'Alok Khandelwal',
      issuedAt: Date.now(),
    };
    expect(
      authorizeSyncMutation(purSession, [{ collection: 'siteprocure_invoices', record: { id: 'INV-1' } }])
    ).toEqual({ allowed: true });
    expect(
      authorizeSyncMutation(purSession, [
        { collection: 'siteprocure_payments', record: { id: 'PAY-1', status: 'Paid' } },
      ])
    ).toMatchObject({ allowed: false, status: 403 });
    expect(
      authorizeSyncMutation(purSession, [{ collection: 'siteprocure_sites', record: { id: 'S1' } }])
    ).toMatchObject({ allowed: false, status: 403 });

    // 4. Purchase Head: allowed on POs/payments, blocked on master company/site/perms governance
    const phSession = {
      userId: 'user-yogesh',
      role: 'purchase_head' as const,
      name: 'Yogesh Sir',
      issuedAt: Date.now(),
    };
    expect(
      authorizeSyncMutation(phSession, [{ collection: 'siteprocure_pos', record: { id: 'PO-1', status: 'Issued' } }])
    ).toEqual({ allowed: true });
    expect(
      authorizeSyncMutation(phSession, [{ collection: 'siteprocure_company', record: { id: 'C1' } }])
    ).toMatchObject({ allowed: false, status: 403 });

    // 5. Director / Admin: unrestricted across all collections
    const dirSession = {
      userId: 'user-director',
      role: 'director' as const,
      name: 'Amar Singhania',
      issuedAt: Date.now(),
    };
    expect(
      authorizeSyncMutation(dirSession, [
        { collection: 'siteprocure_company', record: { id: 'C1' } },
        { collection: 'siteprocure_payments', record: { id: 'PAY-1', status: 'Paid' } },
      ])
    ).toEqual({ allowed: true });
  });
});

