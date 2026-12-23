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
      /** Records the server refused, over all devices. */
      rejected: 0,
      /** Records the server kept back to send again (waiting on another), by id. */
      retried: [] as string[],
      /** A collection whose saves fail as if the connection dropped (the rest go through). */
      failing: null as string | null,
    },
  };
});

vi.mock('@/lib/neon-postgres', () => ({ getNeonSql: () => server.db.sql }));
vi.mock('@/lib/api-client', () => ({
  apiFetch: async (path: string, init: RequestInit = {}) => {
    if (server.offline) throw new TypeError('Failed to fetch');
    if (server.failing && typeof init.body === 'string' && init.body.includes(`"collection":"${server.failing}"`)) throw new TypeError('Failed to fetch');
    server.calls++;
    const sync = server.route;
    const request = new Request(`https://amarinfra.co.in${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), cookie: device.cookie },
    });
    if (!path.startsWith('/api/neon/sync')) return new Response('{}', { status: 404 });
    if (init.method !== 'POST') return sync.GET(request);
    const res = await sync.POST(request);
    const body = (await res.clone().json().catch(() => null)) as { rejected?: unknown[]; retry?: Array<{ id: string }> } | null;
    server.rejected += body?.rejected?.length ?? 0;
    server.retried.push(...(body?.retry ?? []).map((r) => r.id));
    return res;
  },
}));

import { fakeNeon } from './helpers/fake-neon';
import * as syncRoute from '@/app/api/neon/sync/route';
import { signSession } from '@/lib/server/session';
import { DEMO_USERS } from '@/lib/seed-data';
import type { PurchaseOrder, SiteRequirement, UserRole } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';
import { DEFAULT_APP_SETTINGS } from '@/lib/requirement-date';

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
  server.rejected = 0;
  server.retried = [];
  server.failing = null;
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

/** Ten tyres in hand at Head Office, and OD-01's requirement for ten; the Director's device has downloaded both. */
async function tyresInHand() {
  const at = '2026-12-03T08:00:00.000Z';
  server.db.put('siteprocure_stock', {
    id: 'HO-OPEN-TYRE', site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: 'QA Tyre 1112', unit: 'Nos',
    opening_stock: 10, received_qty: 0, issued_qty: 0, closing_stock: 10, minimum_threshold: 0, opening_date: '2026-12-01T00:00:00.000Z', updated_at: at,
  });
  server.db.put('siteprocure_requirements', {
    id: 'REQ-2026-090', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Spare Parts', categories: ['Spare Parts'],
    items: [{ id: 'REQ-2026-090-1', category: 'Spare Parts', item_name: 'QA Tyre 1112', quantity: 10, unit: 'Nos' }], input_mode: 'typed', priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7), requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
    purchase_person_id: 'transport-department', purchase_person_name: 'Transport Department', status: 'Approved', created_at: at, updated_at: at,
  });
  const owner = await openApp('user-karan');
  await on(owner, (s) => s.hydrateFromNeon());
  expect(owner.store.getHeadOfficeStock().find((i) => i.item === 'QA Tyre 1112')?.inHand).toBe(10);
  return owner;
}

const karanIssues = (owner: Device, qty: number) =>
  on(owner, (s) =>
    s.issueFromStock(
      { requirementId: 'REQ-2026-090', lines: [{ itemName: 'QA Tyre 1112', unit: 'Nos', qty }], vehicleNumber: 'CG04JB8821', date: '2026-12-03' },
      DEMO_USERS.find((u) => u.id === 'user-karan')!
    )
  );

/** What the server holds that tells of a challan, or was written beside it: its notice and history lines. */
const toldOfOnServer = (challanId: string) =>
  [...server.db.entities.values()]
    .filter((r) => (r.collection === 'siteprocure_app_notifications' || r.collection === 'siteprocure_audit') && (r.payload.entity_id === challanId || (r.payload.waits_for as { id?: string } | undefined)?.id === challanId))
    .map((r) => `${r.collection}: ${String(r.payload.title ?? r.payload.action)}`);

/** What the device holds that waits for a challan. */
const waitingOnDevice = (d: Device, challanId: string, keys = ['siteprocure_app_notifications', 'siteprocure_audit']) =>
  keys.flatMap((key) =>
    (JSON.parse(d.storage.get(key) ?? '[]') as Array<{ waits_for?: { id?: string } }>).filter((r) => r.waits_for?.id === challanId)
  );

/** The collections of what the server holds that waited for a challan. */
const waitingOnServer = (challanId: string) =>
  [...server.db.entities.values()].filter((r) => (r.payload.waits_for as { id?: string } | undefined)?.id === challanId).map((r) => r.collection);

/**
 * A T.D order (13 Dec): REQ-2026-091 asks OD-01 four tyres through the Transport Department, and the Director orders
 * ten from the vendor. REQ-2026-092 asks three more, to be sent from stock. Nothing is in Head Office stock.
 */
async function tdOrder() {
  const at = '2026-12-03T08:00:00.000Z';
  for (const [id, qty] of [['REQ-2026-091', 4], ['REQ-2026-092', 3]] as const) {
    server.db.put('siteprocure_requirements', {
      id, site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Spare Parts', categories: ['Spare Parts'],
      items: [{ id: `${id}-1`, category: 'Spare Parts', item_name: 'QA Tyre 1112', quantity: qty, unit: 'Nos' }], input_mode: 'typed', priority: 'normal',
      required_by_date: dateKeyDaysFromToday(7), requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
      purchase_person_id: 'transport-department', purchase_person_name: 'Transport Department', status: 'Approved', created_at: at, updated_at: at,
    });
  }
  const owner = await openApp('user-karan');
  await on(owner, (s) => s.hydrateFromNeon());
  const vendor = owner.store.getVendors()[0];
  const po = await on(owner, (s) =>
    s.createPO(
      {
        requirement_id: 'REQ-2026-091', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', site_address: '', site_incharge_name: 'Ravindra', site_incharge_mobile: '9000000000',
        vendor_id: vendor.id, vendor_name: vendor.name, vendor_gstin: vendor.gstin, vendor_phone: vendor.phone, vendor_address: vendor.address,
        items: [{ id: 'tyre', item_name: 'QA Tyre 1112', category: 'Spare Parts', specifications: '', unit: 'Nos', quantity: 10, rate: 100, gst_percent: 0, amount: 1000, freight_amount: 0 }],
        total_base_amount: 1000, total_tax_amount: 0, total_freight: 0, grand_total: 1000, advance_amount_paid: 0, balance_payable: 1000,
        delivery_date: dateKeyDaysFromToday(5), terms_and_conditions: '', status: 'Issued', challan_required: true, created_by_id: 'user-karan', created_by_name: 'Karan',
      } as Parameters<Store['createPO']>[0],
      'Karan',
      'director'
    )
  );
  expect(owner.store.isTDPO(po)).toBe(true);
  expect(server.db.payload('siteprocure_pos', po.id)).toBeDefined();
  return { owner, po };
}

/** The vendor's challan on the T.D order: so many from the vendor, so many on to the site, the rest kept at Head Office. */
const tdDispatch = (owner: Device, po: PurchaseOrder, fromVendor: number, toSite: number) =>
  on(owner, (s) =>
    s.addChallan(
      {
        challan_number: `CHAL/${po.po_number}/1`, po_id: po.id, po_number: po.po_number, requirement_id: po.requirement_id, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
        site_from_id: 'shop-vendor', site_from_name: po.vendor_name, site_to_id: po.site_id, site_to_name: po.site_name, date: dateKeyDaysFromToday(0), vehicle_number: 'CG-04-JB-8821',
        actual_qty: toSite, attachments: {}, created_by_id: 'user-karan', created_by_name: 'Karan',
        lines: [{ id: 'cl-1', challan_id: '', po_line_id: 'tyre', item_name: 'QA Tyre 1112', qty_received_shop: fromVendor, qty_required_po: 10, qty_sent_site: toSite, outstanding_qty: 0, stock_qty: fromVendor - toSite }],
      },
      'Karan',
      'director'
    )
  );

/**
 * The stock race (12 Dec): ten tyres in hand at Head Office; another device sends all ten before the Director's
 * device, not yet downloaded since, issues four. The server refuses that challan.
 */
async function stockRaceRefused() {
  const at = '2026-12-03T08:00:00.000Z';
  const owner = await tyresInHand();

  // Meanwhile all ten were sent out from another device, which this one has not downloaded yet
  server.db.put('siteprocure_challans', {
    id: 'CH-OTHER', challan_number: 'CHAL/HO/2026-089/1', stock_issue: true, requirement_id: 'REQ-2026-089', vendor_id: 'head-office-stock',
    site_from_id: 'site-head-office', site_from_name: 'Head Office (H.O.)', site_to_id: 'site-cg3', status: 'Dispatched', created_at: at, updated_at: at,
    lines: [{ id: 'CH-OTHER-1', challan_id: 'CH-OTHER', po_line_id: 'stock-qa tyre 1112', item_name: 'QA Tyre 1112', unit: 'Nos', qty_received_shop: 10, qty_sent_site: 10 }],
  });
  const challan = await karanIssues(owner, 4);
  await vi.advanceTimersByTimeAsync(1200);
  expect(server.db.payload('siteprocure_challans', challan.id)).toBeUndefined();
  return { owner, challan };
}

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

  it('what a phone sends again and the server refuses by design is never "Not saved": only what a person changed (12 Dec)', async () => {
    const phone = await openApp('user-engineer');
    await on(phone, (s) => s.hydrateFromNeon());
    const raised = await on(phone, (s) => raiseSlipRequirement(s));
    expect(stored(raised.id)).toBeDefined();
    // The built-in parties and item permissions the phone holds are refused for a Site Engineer, as before
    expect(server.rejected).toBeGreaterThan(0);
    expect(phone.store.getNotSaved()).toEqual([]);
  });

  it('a challan the server refuses is listed as not saved on the device that made it, until dismissed (12 Dec)', async () => {
    const { owner, challan } = await stockRaceRefused();
    const notes = owner.store.getNotSaved();
    expect(notes).toEqual([
      expect.objectContaining({ what: `Challan ${challan.challan_number}`, reason: 'QA Tyre 1112 is not in hand at Head Office (0 Nos): this sends 4.' }),
    ]);
    // What else this saved, the requirement among it, reached the server and is not listed
    expect(notes.map((n) => n.collection)).toEqual(['siteprocure_challans']);

    owner.store.dismissNotSaved([notes[0].key]);
    expect(owner.store.getNotSaved()).toEqual([]);
    // Opening the app again sends it once more: refused again, unchanged, it is not shown again
    const again = await openApp('user-karan', owner.storage);
    await on(again, (s) => s.hydrateFromNeon());
    expect(server.db.payload('siteprocure_challans', challan.id)).toBeUndefined();
    expect(again.store.getNotSaved()).toEqual([]);
  });

  it('a refused challan removed from the device goes from it, and the stock there is the server\'s again; nothing is sent (12 Dec)', async () => {
    const { owner, challan } = await stockRaceRefused();
    const [note] = owner.store.getNotSaved();
    expect(note).toMatchObject({ kind: 'new', serverCopy: null });
    // What the device shows until then: four sent, as if saved
    expect(owner.store.getChallans().some((c) => c.id === challan.id)).toBe(true);

    const calls = server.calls;
    expect(waitingOnDevice(owner, challan.id)).toHaveLength(3);
    expect(owner.store.removeNotSaved(note.key)).toBe(true);
    expect(owner.store.getNotSaved()).toEqual([]);
    expect(owner.store.getChallans().some((c) => c.id === challan.id)).toBe(false);
    // Its notice and history lines, held back for it, go with it
    expect(waitingOnDevice(owner, challan.id)).toEqual([]);
    expect(owner.store.getAuditLogs('requirement', 'REQ-2026-090').some((l) => l.comment?.includes(challan.challan_number))).toBe(false);
    expect(JSON.parse(owner.storage.get('siteprocure_challans') ?? '[]').some((c: { id: string }) => c.id === challan.id)).toBe(false);
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getHeadOfficeStock().find((i) => i.item === 'QA Tyre 1112')?.inHand).toBe(0);
    expect(server.db.payload('siteprocure_challans', challan.id)).toBeUndefined();

    // Opening the app again sends nothing of it: it is gone from the device
    const again = await openApp('user-karan', owner.storage);
    await on(again, (s) => s.hydrateFromNeon());
    expect(again.store.getChallans().some((c) => c.id === challan.id)).toBe(false);
    expect(again.store.getNotSaved()).toEqual([]);
    expect(toldOfOnServer(challan.id)).toEqual([]);
    expect(server.calls).toBeGreaterThan(calls);
  });

  it('a delete refused because the Director turned deleting off elsewhere can be undone on the device: the entry comes back as saved (12 Dec)', async () => {
    const at = '2026-12-03T08:00:00.000Z';
    server.db.put('siteprocure_settings', { ...DEFAULT_APP_SETTINGS, allow_deleting_entries: true, updated_at: at });
    const { owner } = await stockRaceRefused();
    owner.store.removeNotSaved(owner.store.getNotSaved()[0].key);
    await on(owner, (s) => s.hydrateFromNeon());
    const theirs = owner.store.getChallans().find((c) => c.id === 'CH-OTHER');
    expect(theirs).toBeDefined();

    // Turned off on another device; this one has not downloaded since and still offers Delete
    server.db.put('siteprocure_settings', { ...DEFAULT_APP_SETTINGS, allow_deleting_entries: false, updated_at: '2026-12-03T08:30:00.000Z' });
    const karan = DEMO_USERS.find((u) => u.id === 'user-karan')!;
    await on(owner, (s) => s.deleteEntry('challan', 'CH-OTHER', 'Sent twice by mistake', karan));
    expect(owner.store.getChallans().some((c) => c.id === 'CH-OTHER')).toBe(false);
    expect(server.db.payload('siteprocure_challans', 'CH-OTHER')?.deleted_at).toBeUndefined();
    const notes = owner.store.getNotSaved();
    const deleting = notes.find((n) => n.key === 'siteprocure_challans|CH-OTHER');
    expect(deleting).toMatchObject({ kind: 'delete', what: 'Deleting challan CHAL/HO/2026-089/1', reason: 'Deleting is off. The Director turns it on in Settings.' });

    owner.store.removeNotSaved(deleting!.key);
    const back = owner.store.getChallans().find((c) => c.id === 'CH-OTHER');
    expect(back).toEqual(server.db.payload('siteprocure_challans', 'CH-OTHER'));
    expect(owner.store.getNotSaved().some((n) => n.key === deleting!.key)).toBe(false);
    // Nothing more is sent for it: the device holds the server's copy
    const sent = server.rejected;
    await on(owner, (s) => s.pushCollectionToNeon('siteprocure_challans', s.getChallans()));
    expect(server.rejected).toBe(sent);
  });

  it('a stock challan the server saves tells the site engineer and keeps its history; one it refuses tells nobody and leaves no history there (12 Dec)', async () => {
    const owner = await tyresInHand();
    const sent = await karanIssues(owner, 4);
    // The notice and history lines go once the challan is saved, with the next send
    await vi.advanceTimersByTimeAsync(1200);
    expect(server.db.payload('siteprocure_challans', sent.id)).toBeDefined();
    expect(toldOfOnServer(sent.id).sort()).toEqual([
      `siteprocure_app_notifications: Challan dispatched: ${sent.challan_number}`,
      'siteprocure_audit: CHALLAN_DELIVERY_RECORDED',
      'siteprocure_audit: ISSUED_FROM_STOCK',
    ]);
    const engineer = await openApp('user-engineer');
    await on(engineer, (s) => s.hydrateFromNeon());
    expect(engineer.store.getNotifications().map((n) => n.title)).toContain(`Challan dispatched: ${sent.challan_number}`);

    // Six left; another device sends them, and this one, not downloaded since, issues four more: refused
    server.db.put('siteprocure_challans', {
      id: 'CH-OTHER', challan_number: 'CHAL/HO/2026-089/1', stock_issue: true, requirement_id: 'REQ-2026-089', vendor_id: 'head-office-stock',
      site_from_id: 'site-head-office', site_from_name: 'Head Office (H.O.)', site_to_id: 'site-cg3', status: 'Dispatched', created_at: sent.created_at, updated_at: sent.created_at,
      lines: [{ id: 'CH-OTHER-1', challan_id: 'CH-OTHER', po_line_id: 'stock-qa tyre 1112', item_name: 'QA Tyre 1112', unit: 'Nos', qty_received_shop: 6, qty_sent_site: 6 }],
    });
    const refused = await karanIssues(owner, 4);
    await vi.advanceTimersByTimeAsync(3000);
    expect(server.db.payload('siteprocure_challans', refused.id)).toBeUndefined();
    expect(owner.store.getNotSaved().map((n) => n.what)).toEqual([`Challan ${refused.challan_number}`]);
    expect(toldOfOnServer(refused.id)).toEqual([]);
    const later = await openApp('user-engineer', engineer.storage);
    await on(later, (s) => s.hydrateFromNeon());
    expect(later.store.getNotifications().map((n) => n.title)).not.toContain(`Challan dispatched: ${refused.challan_number}`);
    // Held on the Director's device, never sent (the server kept nothing back), even when the app opens again
    const held = waitingOnDevice(owner, refused.id) as Array<{ id: string }>;
    expect(held).toHaveLength(3);
    const again = await openApp('user-karan', owner.storage);
    await on(again, (s) => s.hydrateFromNeon());
    await vi.advanceTimersByTimeAsync(1200);
    expect(toldOfOnServer(refused.id)).toEqual([]);
    expect(server.retried.filter((id) => held.some((r) => r.id === id))).toEqual([]);
  });

  it("a T.D challan's balance kept at Head Office, its payment task, notices and history wait for the challan, and follow it once saved (13 Dec)", async () => {
    // Two tyres of opening stock, which receipts leave as entered, and a Head Office stock ledger row the kept balance adds to
    server.db.put('siteprocure_stock', {
      id: 'HO-OPEN-TYRE', site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: 'QA Tyre 1112', unit: 'Nos',
      opening_stock: 2, received_qty: 0, issued_qty: 0, closing_stock: 2, stock_group: 'T.D', minimum_threshold: 0, opening_date: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-03T08:00:00.000Z',
    });
    server.db.put('siteprocure_stock', {
      id: 'HO-LEDGER-TYRE', site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Spare Parts', item_name: 'QA Tyre 1112', unit: 'Nos',
      opening_stock: 0, received_qty: 0, issued_qty: 0, closing_stock: 0, minimum_threshold: 0, updated_at: '2026-12-03T08:00:00.000Z',
    });
    const { owner, po } = await tdOrder();
    server.failing = 'siteprocure_challans';
    const challan = await tdDispatch(owner, po, 10, 4);
    await vi.advanceTimersByTimeAsync(3000);
    const [kept] = owner.store.getGRNs().filter((g) => g.kept_from_challan_id === challan.id);
    expect(kept.qty_received).toBe(6);
    // The challan did not reach the server, so nothing kept from it did: no stock to issue, nothing to pay
    expect(server.db.payload('siteprocure_challans', challan.id)).toBeUndefined();
    expect(server.db.payload('siteprocure_grns', kept.id)).toBeUndefined();
    expect(server.db.entities.has(`siteprocure_payments|${owner.store.getPayments().find((p) => p.grn_ids.includes(kept.id))!.id}`)).toBe(false);
    // Nor did the PO's status move, nor the stock ledger: on the server or here
    expect(server.db.payload('siteprocure_pos', po.id)?.status).toBe('Issued');
    expect(owner.store.getPOById(po.id)!.status).toBe('Issued');
    expect(server.db.payload('siteprocure_stock', 'HO-LEDGER-TYRE')?.received_qty).toBe(0);
    expect(owner.store.getStockLedger().find((r) => r.id === 'HO-LEDGER-TYRE')?.received_qty).toBe(0);
    expect(waitingOnServer(challan.id)).toEqual([]);
    expect(waitingOnDevice(owner, challan.id, ['siteprocure_grns', 'siteprocure_payments']).length).toBe(2);

    // The connection is back; the app opens again and sends the challan, then what waited for it
    server.failing = null;
    const again = await openApp('user-karan', owner.storage);
    await on(again, (s) => s.hydrateFromNeon());
    await vi.advanceTimersByTimeAsync(3000);
    expect(server.db.payload('siteprocure_challans', challan.id)).toBeDefined();
    expect(server.db.payload('siteprocure_grns', kept.id)).toMatchObject({ qty_received: 6, kept_from_challan_id: challan.id });
    const told = waitingOnServer(challan.id);
    expect(told.filter((c) => c === 'siteprocure_grns' || c === 'siteprocure_payments').sort()).toEqual(['siteprocure_grns', 'siteprocure_payments']);
    expect(told).toContain('siteprocure_app_notifications');
    expect(told).toContain('siteprocure_audit');
    // The PO now shows what was received at Head Office, and the stock ledger counts it
    expect(server.db.payload('siteprocure_pos', po.id)?.status).toBe('Partially Received');
    expect(again.store.getPOById(po.id)!.status).toBe('Partially Received');
    expect(server.db.payload('siteprocure_stock', 'HO-LEDGER-TYRE')).toMatchObject({ received_qty: 6, closing_stock: 6 });
    expect(server.db.payload('siteprocure_stock', 'HO-OPEN-TYRE')).toMatchObject({ opening_stock: 2, received_qty: 0, closing_stock: 2 });
    expect(again.store.getNotSaved()).toEqual([]);
    // In that order: the challan, the kept balance, then the PO's status
    const row = (collection: string, id: string) => server.db.entities.get(`${collection}|${id}`)!.updated_at.getTime();
    expect(row('siteprocure_challans', challan.id)).toBeLessThan(row('siteprocure_grns', kept.id));
    expect(row('siteprocure_grns', kept.id)).toBeLessThan(row('siteprocure_pos', po.id));
    expect(row('siteprocure_grns', kept.id)).toBeLessThan(row('siteprocure_stock', 'HO-LEDGER-TYRE'));
  });

  it("a T.D challan and a stock issue out of its kept balance, both made offline, are both saved once back online (13 Dec)", async () => {
    const { owner, po } = await tdOrder();
    server.offline = true;
    const challan = await tdDispatch(owner, po, 10, 4);
    const issue = await on(owner, (s) =>
      s.issueFromStock(
        { requirementId: 'REQ-2026-092', lines: [{ itemName: 'QA Tyre 1112', unit: 'Nos', qty: 3 }], vehicleNumber: 'CG04JB8823', date: '2026-12-03' },
        DEMO_USERS.find((u) => u.id === 'user-karan')!
      )
    );
    server.offline = false;
    const again = await openApp('user-karan', owner.storage);
    await on(again, (s) => s.hydrateFromNeon());
    await vi.advanceTimersByTimeAsync(5000);
    // The stock issue went with the T.D challan, before the kept balance it takes from; it is tried again once the
    // balance is saved
    expect(server.db.payload('siteprocure_challans', challan.id)).toBeDefined();
    expect(server.db.payload('siteprocure_challans', issue.id)).toBeDefined();
    expect(again.store.getNotSaved()).toEqual([]);
    expect(server.db.payload('siteprocure_pos', po.id)?.status).toBe('Partially Received');
    const head = await openApp('user-karan');
    await on(head, (s) => s.hydrateFromNeon());
    expect(head.store.getHeadOfficeStock().find((i) => i.item === 'QA Tyre 1112')?.inHand).toBe(3);
  });

  it('the Transport Department keeping a balance of an item with opening stock sees no "Not saved": receipts leave the opening stock as the Director entered it (13 Dec)', async () => {
    const at = '2026-12-03T08:00:00.000Z';
    const yogesh = DEMO_USERS.find((u) => u.id === 'user-yogesh')!;
    server.db.put('siteprocure_users', { ...yogesh, pin: undefined, account_status: 'Approved', transport_department: true, may_issue_from_stock: true, updated_at: at });
    server.db.put('siteprocure_stock', {
      id: 'HO-OPEN-TYRE', site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: 'QA Tyre 1112', unit: 'Nos',
      opening_stock: 2, received_qty: 0, issued_qty: 0, closing_stock: 2, stock_group: 'T.D', minimum_threshold: 0, opening_date: '2026-12-01T00:00:00.000Z', updated_at: at,
    });
    server.db.put('siteprocure_requirements', {
      id: 'REQ-2026-091', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Spare Parts', categories: ['Spare Parts'],
      items: [{ id: 'REQ-2026-091-1', category: 'Spare Parts', item_name: 'QA Tyre 1112', quantity: 4, unit: 'Nos' }], input_mode: 'typed', priority: 'normal',
      required_by_date: dateKeyDaysFromToday(7), requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
      purchase_person_id: 'transport-department', purchase_person_name: 'Transport Department', status: 'Approved', created_at: at, updated_at: at,
    });
    const td = await openApp('user-yogesh');
    await on(td, (s) => s.hydrateFromNeon());
    const vendor = td.store.getVendors()[0];
    const po = await on(td, (s) =>
      s.createPO(
        {
          requirement_id: 'REQ-2026-091', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', site_address: '', site_incharge_name: 'Ravindra', site_incharge_mobile: '9000000000',
          vendor_id: vendor.id, vendor_name: vendor.name, vendor_gstin: vendor.gstin, vendor_phone: vendor.phone, vendor_address: vendor.address,
          items: [{ id: 'tyre', item_name: 'QA Tyre 1112', category: 'Spare Parts', specifications: '', unit: 'Nos', quantity: 10, rate: 100, gst_percent: 0, amount: 1000, freight_amount: 0 }],
          total_base_amount: 1000, total_tax_amount: 0, total_freight: 0, grand_total: 1000, advance_amount_paid: 0, balance_payable: 1000,
          delivery_date: dateKeyDaysFromToday(5), terms_and_conditions: '', status: 'Issued', challan_required: true, created_by_id: 'user-yogesh', created_by_name: 'Yogesh',
        } as Parameters<Store['createPO']>[0],
        'Yogesh',
        'purchase_head'
      )
    );
    const challan = await on(td, (s) =>
      s.addChallan(
        {
          challan_number: `CHAL/${po.po_number}/1`, po_id: po.id, po_number: po.po_number, requirement_id: po.requirement_id, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
          site_from_id: 'shop-vendor', site_from_name: po.vendor_name, site_to_id: po.site_id, site_to_name: po.site_name, date: dateKeyDaysFromToday(0), vehicle_number: 'CG-04-JB-8821',
          actual_qty: 4, attachments: {}, created_by_id: 'user-yogesh', created_by_name: 'Yogesh',
          lines: [{ id: 'cl-1', challan_id: '', po_line_id: 'tyre', item_name: 'QA Tyre 1112', qty_received_shop: 10, qty_required_po: 10, qty_sent_site: 4, outstanding_qty: 0, stock_qty: 6 }],
        },
        'Yogesh',
        'purchase_head'
      )
    );
    await vi.advanceTimersByTimeAsync(4000);
    expect([...server.db.entities.values()].filter((r) => r.collection === 'siteprocure_grns' && r.payload.kept_from_challan_id === challan.id)).toHaveLength(1);
    expect(td.store.getNotSaved()).toEqual([]);
    expect(server.db.payload('siteprocure_stock', 'HO-OPEN-TYRE')).toMatchObject({ opening_stock: 2, received_qty: 0, closing_stock: 2 });
    expect(td.store.getStockLedger().find((r) => r.id === 'HO-OPEN-TYRE')).toMatchObject({ received_qty: 0, closing_stock: 2 });
    // Head Office stock counts the opening two and the six kept, everywhere
    const head = await openApp('user-karan');
    await on(head, (s) => s.hydrateFromNeon());
    expect(head.store.getHeadOfficeStock().find((i) => i.item === 'QA Tyre 1112')?.inHand).toBe(8);
  });

  describe("a Site Engineer's short receipt on a PO with no challan reaches the server whole (QA 1312, defect 1)", () => {
    /** The Director's PO of 125 Bags at ₹354 for OD-01, with no challan; the engineer's phone has downloaded it. */
    async function noChallanPO() {
      const at = '2026-12-03T08:00:00.000Z';
      server.db.put('siteprocure_requirements', {
        id: 'REQ-2026-1312', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Cement', categories: ['Cement'], items: [], input_mode: 'photo',
        priority: 'normal', required_by_date: dateKeyDaysFromToday(7), requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
        status: 'Approved', created_at: at, updated_at: at,
      });
      const owner = await openApp('user-karan');
      await on(owner, (s) => s.hydrateFromNeon());
      const vendor = owner.store.getVendors()[0];
      const po = await on(owner, (s) =>
        s.createPO(
          {
            requirement_id: 'REQ-2026-1312', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', site_address: '', site_incharge_name: 'Ravindra', site_incharge_mobile: '9000000000',
            vendor_id: vendor.id, vendor_name: vendor.name, vendor_gstin: vendor.gstin, vendor_phone: vendor.phone, vendor_address: vendor.address,
            items: [{ id: 'cement-b', item_name: 'QA 1312 Cement B', category: 'Cement', specifications: '', unit: 'Bags', quantity: 125, rate: 354, gst_percent: 0, amount: 44250, freight_amount: 0 }],
            total_base_amount: 44250, total_tax_amount: 0, total_freight: 0, grand_total: 44250, advance_amount_paid: 0, balance_payable: 44250,
            delivery_date: dateKeyDaysFromToday(5), terms_and_conditions: '', status: 'Issued', challan_required: false, created_by_id: 'user-karan', created_by_name: 'Karan',
          } as Parameters<Store['createPO']>[0],
          'Karan',
          'director'
        )
      );
      const phone = await openApp('user-engineer');
      await on(phone, (s) => s.hydrateFromNeon());
      return { po, phone };
    }
    const receive = (phone: Device, poId: string, choice: 'more_to_come' | 'will_not_come') =>
      on(phone, (s) =>
        s.receivePODirect(poId, {
          vehicleNumber: 'CG04AB1312',
          lines: [{ line_id: 'cement-b', qty_received: 124.78, short_choice: choice }],
          remarks: 'Bags torn at the gate',
          proof: 'one_file',
          documentsFile: 'data:application/pdf;base64,AAA',
          receivedById: 'user-engineer',
          receivedByName: 'Ramesh Mohanty',
        } as Parameters<Store['receivePODirect']>[1])
      );

    it('124.78 of 125, "Short: will not come": the line closes short and the PO is Received, on the server too', async () => {
      const { po, phone } = await noChallanPO();
      const refusedBefore = server.rejected;
      const [grn] = await receive(phone, po.id, 'will_not_come');
      await vi.advanceTimersByTimeAsync(2000);
      expect(server.db.payload('siteprocure_grns', grn.id)).toMatchObject({ qty_received: 124.78, short_choice: 'will_not_come', short_qty: 0.22 });
      const onServer = server.db.payload('siteprocure_pos', po.id) as unknown as PurchaseOrder;
      expect(onServer.status).toBe('Received');
      expect(onServer.short_closures).toEqual([expect.objectContaining({ po_line_id: 'cement-b', qty: 0.22, value: 77.88, grn_id: grn.id })]);
      expect(phone.store.getNotSaved()).toEqual([]);
      expect(server.rejected).toBe(refusedBefore);
      // And another device sees it so
      const owner = await openApp('user-karan');
      await on(owner, (s) => s.hydrateFromNeon());
      expect(owner.store.getPOById(po.id)).toMatchObject({ status: 'Received', short_closures: [expect.objectContaining({ qty: 0.22 })] });
    });

    it('124.78 of 125, "More will come later": the PO is Partially Received on the server, nothing closed', async () => {
      const { po, phone } = await noChallanPO();
      const refusedBefore = server.rejected;
      await receive(phone, po.id, 'more_to_come');
      await vi.advanceTimersByTimeAsync(2000);
      const onServer = server.db.payload('siteprocure_pos', po.id) as unknown as PurchaseOrder;
      expect(onServer.status).toBe('Partially Received');
      expect(onServer.short_closures ?? []).toEqual([]);
      expect(phone.store.getNotSaved()).toEqual([]);
      expect(server.rejected).toBe(refusedBefore);
    });
  });
});

describe('What a device keeps in its storage (storage fix, 18 Dec)', () => {
  const at = '2026-12-01T00:00:00.000Z';
  const part = (n: number, over: Record<string, unknown> = {}) => ({
    id: `HO-OPEN-${n}`, site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: `PART ${n} ASSY`, unit: 'Nos',
    opening_stock: n, received_qty: 0, issued_qty: 0, closing_stock: n, minimum_threshold: 0, opening_rate: n * 2, opening_date: '2026-04-01T00:00:00.000Z',
    opening_entered_by: 'Karan', stock_group: 'T.D', updated_at: at, ...over,
  });
  const history = (n: number) => ({
    id: `aud-old-${String(n).padStart(4, '0')}`, entity_type: 'site', entity_id: 'site-head-office', action: n === 0 ? 'ENTRY_DELETED' : 'OPENING_STOCK_SET',
    actor_id: 'user-karan', actor_name: 'Karan', actor_role: 'director', comment: `Line ${n}`, created_at: new Date(Date.parse(at) + n * 1000).toISOString(),
  });
  const plainStock = (d: Device) => JSON.parse(d.storage.get('siteprocure_stock') ?? '[]') as Array<{ id: string }>;
  const kept = (d: Device) => JSON.parse(d.storage.get('siteprocure_audit') ?? '[]') as Array<{ id: string; action: string }>;
  const stockRow = (d: Device, id: string) => {
    device.storage = d.storage;
    return (d.store as unknown as { stockLedger: Array<{ id: string; opening_stock: number }> }).stockLedger.find((r) => r.id === id);
  };
  const correct = (d: Device, id: string, qty: number) =>
    on(d, (s) => {
      const inner = s as unknown as { stockLedger: Array<Record<string, unknown>>; save(key: string, data: unknown): void };
      inner.stockLedger = inner.stockLedger.map((r) => (r.id === id ? { ...r, opening_stock: qty, closing_stock: qty, updated_at: new Date().toISOString() } : r));
      inner.save('siteprocure_stock', inner.stockLedger);
    });

  it('keeps saved stock rows packed, and opens offline with every row the same', async () => {
    for (let n = 1; n <= 300; n++) server.db.put('siteprocure_stock', part(n, n % 7 === 0 ? { opening_rate: undefined } : {}));
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    const before = owner.store.getOpeningStock();
    expect(before.length).toBeGreaterThanOrEqual(300);
    expect(plainStock(owner)).toEqual([]);
    expect(owner.storage.get('siteprocure_stock_packed')!.length).toBeLessThan(JSON.stringify(before).length / 2);

    server.offline = true;
    const again = await openApp('user-karan', owner.storage);
    expect(JSON.stringify(again.store.getOpeningStock())).toBe(JSON.stringify(before));
    server.offline = false;
    const rejected = server.rejected;
    await on(again, (s) => s.hydrateFromNeon());
    expect(JSON.stringify(again.store.getOpeningStock())).toBe(JSON.stringify(before));
    expect(server.rejected).toBe(rejected);
  });

  it('a stock row changed offline stays on the device as a plain record through a restart, then reaches the server', async () => {
    for (let n = 1; n <= 20; n++) server.db.put('siteprocure_stock', part(n));
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    const order = owner.store.getOpeningStock().map((r) => r.id);
    server.offline = true;
    await correct(owner, 'HO-OPEN-5', 55);
    expect(plainStock(owner).map((r) => r.id)).toEqual(['HO-OPEN-5']);

    // Restarted twice while still offline, with another save between
    const second = await openApp('user-karan', owner.storage);
    expect(stockRow(second, 'HO-OPEN-5')?.opening_stock).toBe(55);
    expect(second.store.getOpeningStock().map((r) => r.id)).toEqual(order);
    await correct(second, 'HO-OPEN-6', 66);
    expect(plainStock(second).map((r) => r.id).sort()).toEqual(['HO-OPEN-5', 'HO-OPEN-6']);
    const third = await openApp('user-karan', second.storage);
    expect([stockRow(third, 'HO-OPEN-5')?.opening_stock, stockRow(third, 'HO-OPEN-6')?.opening_stock]).toEqual([55, 66]);

    server.offline = false;
    await on(third, (s) => s.hydrateFromNeon());
    expect(server.db.payload('siteprocure_stock', 'HO-OPEN-5')?.opening_stock).toBe(55);
    expect(server.db.payload('siteprocure_stock', 'HO-OPEN-6')?.opening_stock).toBe(66);
  });

  it('a list kept by the older version, with a change it had not saved, is taken over without losing the change', async () => {
    for (let n = 1; n <= 5; n++) server.db.put('siteprocure_stock', part(n));
    const storage = new Map<string, string>([
      ['siteprocure_device_owner', 'user-karan'],
      ['siteprocure_stock', JSON.stringify([1, 2, 3, 4, 5].map((n) => part(n, n === 3 ? { opening_stock: 33, updated_at: '2026-12-03T08:30:00.000Z' } : {})))],
    ]);
    const owner = await openApp('user-karan', storage);
    expect(stockRow(owner, 'HO-OPEN-3')?.opening_stock).toBe(33);
    await on(owner, (s) => s.hydrateFromNeon());
    expect(server.db.payload('siteprocure_stock', 'HO-OPEN-3')?.opening_stock).toBe(33);
  });

  it('when the storage has no room for the packed list, the unsaved rows are still kept', async () => {
    for (let n = 1; n <= 20; n++) server.db.put('siteprocure_stock', part(n));
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    server.offline = true;
    const real = localStorage.setItem;
    localStorage.setItem = (k: string, v: string) => {
      if (k === 'siteprocure_stock_packed') throw new Error('QuotaExceededError');
      real(k, v);
    };
    try {
      await correct(owner, 'HO-OPEN-5', 55);
    } finally {
      localStorage.setItem = real;
    }
    expect(owner.store.storageFullCollections()).toEqual(['siteprocure_stock']);
    const again = await openApp('user-karan', owner.storage);
    expect(stockRow(again, 'HO-OPEN-5')?.opening_stock).toBe(55);
  });

  it("never shows one account's packed rows to another", async () => {
    server.db.put('siteprocure_stock', part(1));
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    owner.storage.set('siteprocure_device_owner', 'user-engineer');
    const other = await openApp('user-engineer', owner.storage);
    expect(stockRow(other, 'HO-OPEN-1')).toBeUndefined();
  });

  it('keeps the newest 500 history lines and every unsaved one; the rest come back from the server', async () => {
    for (let n = 0; n < 700; n++) server.db.put('siteprocure_audit', history(n));
    const owner = await openApp('user-karan');
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getAuditLogs().length).toBeGreaterThanOrEqual(700);
    expect(kept(owner)).toHaveLength(500);
    expect(owner.store.getDeletedEntries().map((l) => l.id)).toContain('aud-old-0000');

    // Written offline, and dated before everything kept: still never dropped
    server.offline = true;
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'));
    const line = await on(owner, (s) => s.logAudit({ entity_type: 'site', entity_id: 'site-odi', action: 'OFFLINE_LINE', actor_id: 'user-karan', actor_name: 'Karan', actor_role: 'director' }));
    expect(kept(owner)).toHaveLength(501);
    const again = await openApp('user-karan', owner.storage);
    expect(again.store.olderHistoryToCome()).toBe(true);
    expect(again.store.getAuditLogs().map((l) => l.id)).toContain(line.id);
    server.offline = false;
    await on(again, (s) => s.hydrateFromNeon());
    expect(again.store.olderHistoryToCome()).toBe(false);
    expect(again.store.getAuditLogs().length).toBeGreaterThanOrEqual(701);
    const dates = again.store.getAuditLogs().map((l) => l.created_at);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(server.db.payload('siteprocure_audit', line.id)).toBeDefined();
  });
});
