import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/*
 * Three devices (the Site Engineer's phone, the Purchase Head's iPad, the Owner's screen), each with its own storage,
 * its own copy of the store and its own signed-in user, syncing through the real /api/neon/sync route handlers over
 * one shared table. The server decides what each user may read and write.
 */
const { device, server } = vi.hoisted(() => {
  process.env.SESSION_SECRET = 'cross-device-secret-0123456789-abcdefgh';
  const device = { storage: new Map<string, string>(), cookie: '' };
  const storage = {
    getItem: (k: string) => device.storage.get(k) ?? null,
    setItem: (k: string, v: string) => void device.storage.set(k, String(v)),
    removeItem: (k: string) => void device.storage.delete(k),
    clear: () => device.storage.clear(),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', {
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: storage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return {
    device,
    server: {
      db: null as unknown as ReturnType<typeof import('./helpers/fake-neon').fakeNeon>,
      route: null as unknown as typeof import('@/app/api/neon/sync/route'),
      offline: false,
      calls: 0,
    },
  };
});

vi.mock('@/lib/neon-postgres', () => ({ getNeonSql: () => server.db.sql }));
vi.mock('@/lib/api-client', () => ({
  apiFetch: async (path: string, init: RequestInit = {}) => {
    if (server.offline) throw new TypeError('Failed to fetch');
    server.calls++;
    const sync = server.route;
    const request = new Request(`https://amarinfra.co.in${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), cookie: device.cookie },
    });
    if (!path.startsWith('/api/neon/sync')) return new Response('{}', { status: 404 });
    return init.method === 'POST' ? sync.POST(request) : sync.GET(request);
  },
}));

import { fakeNeon } from './helpers/fake-neon';
import * as syncRoute from '@/app/api/neon/sync/route';
import { signSession } from '@/lib/server/session';
import { DEMO_USERS } from '@/lib/seed-data';
import type { SiteRequirement, UserRole } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

type Store = (typeof import('@/lib/db-store'))['dbStore'];
type Device = { storage: Map<string, string>; store: Store; cookie: string; signedOut: number };

const cookieFor = (uid: string, role: UserRole, pv = 1) => `__session=${encodeURIComponent(signSession({ uid, role, pv }))}`;

/** Opens the app on a device and signs in, as the app does: a fresh store over that device's storage. */
async function openApp(uid: string, storage = new Map<string, string>()): Promise<Device> {
  const user = DEMO_USERS.find((u) => u.id === uid)!;
  device.storage = storage;
  device.cookie = cookieFor(uid, user.role);
  vi.resetModules();
  const { dbStore } = await import('@/lib/db-store');
  const d: Device = { storage, store: dbStore, cookie: device.cookie, signedOut: 0 };
  dbStore.beginSession(uid);
  dbStore.onSignedOut(() => d.signedOut++);
  return d;
}

/** Runs an action on a device and lets its saves reach the server (they are sent 500 ms after the change). */
async function on<T>(d: Device, action: (store: Store) => T | Promise<T>): Promise<T> {
  device.storage = d.storage;
  device.cookie = d.cookie;
  const result = await action(d.store);
  await vi.advanceTimersByTimeAsync(600);
  return result;
}

function raiseSlipRequirement(store: Store, category = 'Cement', siteId = 'site-odi'): SiteRequirement {
  return store.createRequirement({
    site_id: siteId,
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: category,
    categories: [category],
    items: [],
    input_mode: 'photo',
    media_url: 'data:image/jpeg;base64,AAA',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
  });
}

const stored = (id: string) => server.db.payload('siteprocure_requirements', id) as { id: string; status: string } | undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-03T09:00:00Z') });
  server.db = fakeNeon();
  server.route = syncRoute;
  server.offline = false;
  server.calls = 0;
  for (const u of DEMO_USERS) {
    server.db.put('siteprocure_users', { ...u, pin: undefined, account_status: 'Approved' });
    server.db.credentials.set(u.id, { user_id: u.id, pin_hash: 'scrypt$unused', pin_version: 1, failed_attempts: 0, locked_until: null });
  }
  server.db.put('siteprocure_payments', { id: 'PAY-SERVER-1', po_id: 'PO-X', site_id: 'site-odi', amount_to_pay: 9000, status: 'Pending', updated_at: '2026-12-01T00:00:00Z' });
  server.db.put('siteprocure_vendors', { id: 'vendor-x', name: 'Vendor X', account_number: '123456789012' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('devices syncing through the API', () => {
  it('requirements raised on the phone reach the Purchase Head and the Owner, with their notifications', async () => {
    const phone = await openApp('user-engineer');
    const first = await on(phone, (s) => raiseSlipRequirement(s));
    vi.advanceTimersByTime(5000);
    const second = await on(phone, (s) => raiseSlipRequirement(s));

    expect(stored(first.id)).toBeDefined();
    expect(stored(second.id)).toBeDefined();

    const ipad = await openApp('user-yogesh');
    await on(ipad, (s) => s.hydrateFromNeon());
    expect(ipad.store.getRequirements().map((r) => r.id)).toEqual(expect.arrayContaining([first.id, second.id]));
    const headNotes = ipad.store.getNotifications().filter((n) => n.type === 'NEW_REQUIREMENT');
    expect(headNotes.map((n) => n.entity_id)).toEqual(expect.arrayContaining([first.id, second.id]));

    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getRequirements().map((r) => r.id)).toEqual(expect.arrayContaining([first.id, second.id]));
  });

  it("the Site Engineer's phone receives only its own site's work, and no payments", async () => {
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    const elsewhere = await on(owner, (s) => raiseSlipRequirement(s, 'Steel', 'site-cg3'));
    expect(stored(elsewhere.id)).toBeDefined();
    expect(server.db.entities.size).toBeGreaterThan(0);
    expect([...server.db.entities.values()].some((r) => r.collection === 'siteprocure_payments')).toBe(true);

    const phone = await openApp('user-engineer');
    const own = await on(phone, (s) => raiseSlipRequirement(s));
    await on(phone, (s) => s.hydrateFromNeon());
    const ids = phone.store.getRequirements().map((r) => r.id);
    expect(ids).toContain(own.id);
    expect(ids).not.toContain(elsewhere.id);
    expect(phone.store.getRequirements().every((r) => r.site_id === 'site-odi')).toBe(true);
    expect(phone.store.getPayments()).toEqual([]);
    expect(phone.store.getVendors()).toEqual([]);
  });

  it('uploads requirements left on the phone while it was offline, the next time the app opens there', async () => {
    const phone = await openApp('user-engineer');
    server.offline = true;
    const stranded = await on(phone, (s) => raiseSlipRequirement(s));
    expect(stored(stranded.id)).toBeUndefined();

    server.offline = false;
    const reopened = await openApp('user-engineer', phone.storage);
    await on(reopened, (s) => s.hydrateFromNeon());
    expect(stored(stranded.id)).toBeDefined();

    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getRequirements().some((r) => r.id === stranded.id)).toBe(true);
  });

  it('a phone whose session has ended asks to sign in again and keeps what was raised, sending it after', async () => {
    const phone = await openApp('user-engineer');
    phone.cookie = cookieFor('user-engineer', 'site_engineer', 99); // PIN changed elsewhere: this session is over
    const kept = await on(phone, (s) => raiseSlipRequirement(s));
    expect(phone.signedOut).toBeGreaterThan(0);
    expect(stored(kept.id)).toBeUndefined();
    expect(phone.store.getRequirements().some((r) => r.id === kept.id)).toBe(true);

    phone.cookie = cookieFor('user-engineer', 'site_engineer'); // signed in again
    await on(phone, (s) => s.pushCollectionToNeon('siteprocure_requirements', s.getRequirements()));
    expect(stored(kept.id)).toBeDefined();
  });

  it('an approval on the iPad is not undone by the phone saving its older copy', async () => {
    const phone = await openApp('user-engineer');
    const req = await on(phone, (s) => raiseSlipRequirement(s));

    const ipad = await openApp('user-yogesh');
    await on(ipad, (s) => s.hydrateFromNeon());
    vi.advanceTimersByTime(60_000);
    await on(ipad, (s) => s.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(stored(req.id)?.status).toBe('Approved');

    // The phone has not synced since, and saves its whole requirement list (old copy of `req` included)
    await on(phone, async (s) => {
      raiseSlipRequirement(s);
      await s.pushCollectionToNeon('siteprocure_requirements', s.getRequirements());
    });
    expect(stored(req.id)?.status).toBe('Approved');

    // ...and the phone hears about the approval on its next sync
    await on(phone, (s) => s.hydrateFromNeon());
    expect(phone.store.getRequirements().find((r) => r.id === req.id)?.status).toBe('Approved');
  });

  it('two phones raising a requirement before syncing get different numbers, and both are kept', async () => {
    const phoneA = await openApp('user-engineer');
    const phoneB = await openApp('user-engineer');
    const a = await on(phoneA, (s) => raiseSlipRequirement(s));
    const b = await on(phoneB, (s) => raiseSlipRequirement(s, 'Steel'));

    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^REQ-2026-\d{3}-[A-Z0-9]{2}$/);
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getRequirements().map((r) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it('a phone that holds only its own site still numbers new records after those used at other sites', async () => {
    const elsewhere = { site_id: 'site-cg3', site_name: 'CG-03 (P1) Hatma Kondagaon', updated_at: '2026-12-02T00:00:00Z' };
    server.db.put('siteprocure_requirements', { ...elsewhere, id: 'REQ-2026-057-ZZ', status: 'Submitted' });
    server.db.put('siteprocure_payments', { ...elsewhere, id: 'PAY-2026-0141-ZZ', po_id: 'PO-Y', amount_to_pay: 1, status: 'Pending' });
    server.db.put('siteprocure_pos', { ...elsewhere, id: 'po-y', po_number: 'PO-2026-0230-ZZ', status: 'Issued' });

    const phone = await openApp('user-engineer');
    await on(phone, (s) => s.hydrateFromNeon());
    // The other site's records stay off the phone; only the numbers used come down
    expect(phone.store.getRequirements().some((r) => r.id === 'REQ-2026-057-ZZ')).toBe(false);
    expect(phone.store.getPayments()).toEqual([]);
    expect(JSON.parse(phone.storage.get('siteprocure_record_numbers') ?? '{}')).toMatchObject({
      'REQ-2026-': 57,
      'PAY-2026-': 141,
      'PO-2026-': 230,
    });

    const req = await on(phone, (s) => raiseSlipRequirement(s));
    expect(req.id).toMatch(/^REQ-2026-058-[A-Z0-9]{2}$/);

    // Every role gets them (Changes.pdf 3.1): a deleted record leaves every device, but its number is not used again
    const owner = await openApp('user-karan');
    const res = await server.route.GET(new Request('https://amarinfra.co.in/api/neon/sync', { headers: { cookie: owner.cookie } }));
    expect((await res.json()).numbering).toMatchObject({ 'REQ-2026-': 58 });
  });

  it('an invoice logged offline folds its deliveries into one row, and the server and other devices end up with one', async () => {
    const delivery = (id: string, grn: string, value: number, at: string) => ({
      id,
      po_id: 'PO-BPG',
      po_number: 'PO-2026-0084-6H',
      grn_ids: [grn],
      site_id: 'site-odi',
      site_name: 'OD-01 Narbhangpur Odisha',
      vendor_id: 'vendor-x',
      vendor_name: 'Vendor X',
      po_value: 3100,
      advance_adjusted: 0,
      net_payable: value,
      grn_quantity_verified: 1,
      bill_number: '',
      bill_amount: 0,
      three_way_match: { po_amount: 3100, grn_calculated_value: value, bill_amount: 0, variance_percentage: 0, is_matched: false, warnings: [] },
      status: 'Pending',
      amount_to_pay: value,
      amount_paid: 0,
      is_partial: false,
      created_at: at,
      updated_at: at,
    });
    server.db.put('siteprocure_payments', delivery('PAY-BPG-1', 'GRN-1', 600, '2026-12-01T11:18:24.800Z'));
    server.db.put('siteprocure_payments', delivery('PAY-BPG-2', 'GRN-2', 1500, '2026-12-01T11:18:24.831Z'));
    server.db.put('siteprocure_payments', delivery('PAY-BPG-3', 'GRN-3', 1000, '2026-12-01T11:19:15.295Z'));

    const ipad = await openApp('user-yogesh');
    await on(ipad, (s) => s.hydrateFromNeon());
    server.offline = true;
    await on(ipad, (s) =>
      s.addInvoice(
        { invoice_number: '54654', po_id: 'PO-BPG', po_number: 'PO-2026-0084-6H', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', vendor_id: 'vendor-x', vendor_name: 'Vendor X', date: '2026-12-08', amount: 3100, status: 'Payment Ready', files: [], uploaded_by_id: 'user-yogesh', uploaded_by_name: 'Yogesh' },
        'Yogesh',
        'purchase_head'
      )
    );
    const onIpad = () => ipad.store.getPayments().filter((p) => p.po_id === 'PO-BPG');
    expect(onIpad().map((p) => [p.id, p.amount_to_pay, p.bill_amount])).toEqual([['PAY-BPG-1', 3100, 3100]]);
    expect(server.db.payload('siteprocure_payments', 'PAY-BPG-2')?.deleted_at).toBeUndefined();

    // Back online, the app opens again: the removed tasks are not brought back, and the server is told
    server.offline = false;
    const reopened = await openApp('user-yogesh', ipad.storage);
    await on(reopened, (s) => s.hydrateFromNeon());
    expect(reopened.store.getPayments().filter((p) => p.po_id === 'PO-BPG').map((p) => p.id)).toEqual(['PAY-BPG-1']);
    expect(server.db.payload('siteprocure_payments', 'PAY-BPG-1')).toMatchObject({ amount_to_pay: 3100, bill_amount: 3100 });
    expect(server.db.payload('siteprocure_payments', 'PAY-BPG-2')?.deleted_at).toBeTruthy();
    expect(server.db.payload('siteprocure_payments', 'PAY-BPG-3')?.deleted_at).toBeTruthy();
    expect(JSON.parse(reopened.storage.get('siteprocure_pending_removals') ?? '{}').siteprocure_payments).toEqual([]);

    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getPayments().filter((p) => p.po_id === 'PO-BPG').map((p) => [p.id, p.amount_to_pay])).toEqual([['PAY-BPG-1', 3100]]);
  });

  it('another account signing in on a device does not see the previous account’s data', async () => {
    const shared = new Map<string, string>();
    const owner = await openApp('user-karan', shared);
    await on(owner, (s) => s.hydrateFromNeon());
    await on(owner, (s) => raiseSlipRequirement(s, 'Steel', 'site-cg3'));
    expect(owner.store.getPayments().length).toBeGreaterThan(0);

    const engineer = await openApp('user-engineer', shared);
    expect(engineer.store.getPayments()).toEqual([]);
    expect(engineer.store.getRequirements()).toEqual([]);
  });
});
