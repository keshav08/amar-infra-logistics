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
import { dbStore } from '@/lib/db-store';
import {
  isSiteVisibleToUser,
  isRequirementVisibleToUser,
  isPOVisibleToUser,
} from '@/lib/access-scope';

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

  it('enforces PIN login and role-based approval for new Site Engineer, Purchase Head, and Purchase Associate accounts', () => {
    dbStore.resetToDefaults();

    // 1. New Site Engineer -> Pending, only Director can approve
    const seUser = dbStore.registerUser({
      name: 'Kiran Patel',
      phone: '9826177777',
      role: 'site_engineer',
      pin: '4321',
    });
    expect(seUser.account_status).toBe('Pending');
    expect(dbStore.verifyUserLogin('9826177777', 'site_engineer', '4321').reason).toBe('PENDING_APPROVAL');
    expect(() => dbStore.approveUser(seUser.id, 'Yogesh Sir', 'purchase_head')).toThrow(
      /Only Director can approve/
    );
    dbStore.approveUser(seUser.id, 'Amar Singhania', 'director');
    expect(dbStore.verifyUserLogin('9826177777', 'site_engineer', '9999').reason).toBe('INVALID_PIN');
    expect(dbStore.verifyUserLogin('9826177777', 'site_engineer', '4321').ok).toBe(true);

    // 2. New Purchase Head -> Pending, only Director can approve
    const phUser = dbStore.registerUser({
      name: 'Raghav Verma',
      phone: '9826166666',
      role: 'purchase_head',
      pin: '5678',
    });
    expect(phUser.account_status).toBe('Pending');
    expect(() => dbStore.approveUser(phUser.id, 'Yogesh Sir', 'purchase_head')).toThrow(
      /Only Director can approve/
    );
    dbStore.approveUser(phUser.id, 'Amar Singhania', 'director');
    expect(dbStore.verifyUserLogin('9826166666', 'purchase_head', '5678').ok).toBe(true);

    // 3. New Purchase Associate -> Pending, can be approved by Admin (Director) OR Purchase Head
    const paUser = dbStore.registerUser({
      name: 'Neha Sharma',
      phone: '9826155555',
      role: 'purchaser',
      pin: '2468',
    });
    expect(paUser.account_status).toBe('Pending');
    expect(dbStore.getPendingUsersForRole('purchase_head').some((u) => u.id === paUser.id)).toBe(true);
    expect(() => dbStore.approveUser(paUser.id, 'Ramesh', 'site_engineer')).toThrow(
      /Only Admin \(Director\) or Purchase Head/
    );
    dbStore.approveUser(paUser.id, 'Yogesh Sir', 'purchase_head');
    expect(dbStore.verifyUserLogin('9826155555', 'purchaser', '2468').ok).toBe(true);

    // 4. Only Admin (Director) can change any user's role
    expect(() => dbStore.updateUserRole(paUser.id, 'purchase_head', 'Yogesh Sir', 'purchase_head')).toThrow(
      /Only Admin \(Director\) can change user roles/
    );
    const updated = dbStore.updateUserRole(paUser.id, 'purchase_head', 'Karan', 'director');
    expect(updated?.role).toBe('purchase_head');
    expect(dbStore.verifyUserLogin('9826155555', 'purchase_head', '2468').ok).toBe(true);

    // 5. Rejected user can re-submit registration and transitions back to Pending
    const rejUser = dbStore.registerUser({
      name: 'Vikash Test',
      phone: '9826199999',
      role: 'site_engineer',
      pin: '1111',
    });
    dbStore.rejectUser(rejUser.id, 'Karan', 'director');
    expect(dbStore.verifyUserLogin('9826199999', 'site_engineer', '1111').reason).toBe('REJECTED');

    const resubmitted = dbStore.registerUser({
      name: 'Vikash Test Updated',
      phone: '9826199999',
      role: 'site_engineer',
      pin: '2222',
    });
    expect(resubmitted.account_status).toBe('Pending');
    expect(resubmitted.pin).toBe('2222');
  });

  it('segregates sites and materials per role while granting Admin full visibility', () => {
    const ph = dbStore.registerUser({
      name: 'Head Steel',
      phone: '9826170001',
      role: 'purchase_head',
      pin: '1234',
      assigned_materials: ['Steel'],
    });
    dbStore.approveUser(ph.id, 'Karan', 'director');

    const assoc = dbStore.registerUser({
      name: 'Assoc Steel',
      phone: '9826170002',
      role: 'purchaser',
      pin: '1234',
      reports_to_head_id: ph.id,
      reports_to_head_name: ph.name,
    });
    dbStore.approveUser(assoc.id, ph.name, 'purchase_head');

    const se = dbStore.registerUser({
      name: 'Eng Site A',
      phone: '9826170003',
      role: 'site_engineer',
      pin: '1234',
      assigned_site_ids: ['site-odi'],
    });
    dbStore.approveUser(se.id, 'Karan', 'director');

    const admin = {
      id: 'user-karan',
      name: 'Karan',
      phone: '9876543210',
      role: 'director' as const,
    };

    const allUsers = dbStore.getUsers();
    const steelReqOdi = {
      id: 'REQ-S1',
      site_id: 'site-odi',
      site_name: 'Odisha',
      project_manager_id: 'pm-1',
      project_manager_name: 'PM',
      item_category: 'Steel',
      categories: ['Steel'],
      items: [{ id: '1', category: 'Steel', item_name: 'TMT 12mm', quantity: 10, unit: 'MT' }],
      input_mode: 'typed' as const,
      priority: 'normal' as const,
      required_by_date: '2026-12-01',
      requested_by_id: se.id,
      requested_by_name: se.name,
      requested_by_phone: se.phone,
      status: 'Submitted' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const cementReqCg3 = {
      ...steelReqOdi,
      id: 'REQ-C1',
      site_id: 'site-cg3',
      item_category: 'Cement',
      categories: ['Cement'],
      items: [{ id: '2', category: 'Cement', item_name: 'OPC 53', quantity: 50, unit: 'Bags' }],
    };

    // Site Engineer sees only site-odi
    expect(isSiteVisibleToUser('site-odi', se)).toBe(true);
    expect(isSiteVisibleToUser('site-cg3', se)).toBe(false);
    expect(isRequirementVisibleToUser(steelReqOdi, se, allUsers)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, se, allUsers)).toBe(false);

    // Purchase Head & reporting Purchase Associate see only Steel
    expect(isRequirementVisibleToUser(steelReqOdi, ph, allUsers)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, ph, allUsers)).toBe(false);
    expect(isRequirementVisibleToUser(steelReqOdi, assoc, allUsers)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, assoc, allUsers)).toBe(false);

    // Admin sees everything
    expect(isSiteVisibleToUser('site-cg3', admin)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, admin, allUsers)).toBe(true);
    expect(
      isPOVisibleToUser(
        {
          id: 'PO-C1',
          po_number: 'PO-1',
          requirement_id: 'REQ-C1',
          site_id: 'site-cg3',
          site_name: 'CG-03',
          site_address: 'CG',
          site_incharge_name: 'Raju',
          site_incharge_mobile: '9826100000',
          vendor_id: 'v-1',
          vendor_name: 'Vendor',
          vendor_gstin: '',
          vendor_phone: '',
          vendor_address: '',
          items: [{ id: 'i1', category: 'Cement', item_name: 'OPC 53', specifications: '', quantity: 50, unit: 'Bags', rate: 350, gst_percent: 28, freight_amount: 0, amount: 17500 }],
          total_base_amount: 17500,
          total_tax_amount: 4900,
          total_freight: 0,
          grand_total: 22400,
          advance_amount_paid: 0,
          balance_payable: 22400,
          delivery_date: '2026-12-05',
          terms_and_conditions: '',
          status: 'Issued',
          created_by_id: assoc.id,
          created_by_name: assoc.name,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        assoc,
        allUsers
      )
    ).toBe(false);
  });
});

