import { describe, it, expect, beforeEach, vi } from 'vitest';

const { neon, stored } = vi.hoisted(() => {
  process.env.SESSION_SECRET = 'route-test-secret-0123456789-abcdefghij';
  return { neon: { current: null as unknown as ReturnType<typeof import('./helpers/fake-neon').fakeNeon> }, stored: [] as string[] };
});

// Route handlers run here without Next's request scope, which connection() needs
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), connection: async () => {} }));
vi.mock('@/lib/neon-postgres', () => ({ getNeonSql: () => neon.current.sql }));
vi.mock('@/lib/server/push-sender', () => ({
  PUSH_SUBSCRIPTIONS_DDL: '',
  sendPushForNotifications: vi.fn(async () => ({ sent: 0, failed: 0, removed: 0 })),
}));
vi.mock('@/lib/neon-storage', () => ({
  uploadToNeonStorage: async (key: string) => {
    stored.push(key);
    return { key };
  },
  getFromNeonStorage: async () => {
    throw new Error('not found');
  },
}));

import { fakeNeon } from './helpers/fake-neon';
import { signSession } from '@/lib/server/session';
import { hashPin } from '@/lib/server/pin';
import { buildReceiptPayment } from '@/lib/receipt-payment';
import * as sync from '@/app/api/neon/sync/route';
import { sendPushForNotifications } from '@/lib/server/push-sender';
import * as session from '@/app/api/auth/session/route';
import * as register from '@/app/api/auth/register/route';
import * as directory from '@/app/api/auth/directory/route';
import * as upload from '@/app/api/neon/upload/route';
import * as files from '@/app/api/files/[...key]/route';
import * as status from '@/app/api/neon/status/route';
import * as realtime from '@/app/api/neon/realtime/route';
import type { PaymentRecord, PurchaseOrder, UserProfile, VendorMaster, Invoice, GoodsReceiptNote } from '@/types';

const BASE = 'https://amarinfra.co.in';
const people: Record<string, UserProfile> = {
  ravi: { id: 'user-ravi', name: 'Ravi Kumar', phone: '9826011122', role: 'site_engineer', account_status: 'Approved', site_id: 'site-odi', assigned_site_ids: ['site-odi'], pin: '1234' },
  karan: { id: 'user-karan', name: 'Karan', phone: '9826099999', role: 'director', account_status: 'Approved' },
  alok: { id: 'user-alok', name: 'Alok', phone: '9826044556', role: 'purchaser', account_status: 'Approved' },
  yogesh: { id: 'user-yogesh', name: 'Yogesh', phone: '9826000001', role: 'purchase_head', account_status: 'Approved', assigned_materials: ['Cement'] },
  santosh: { id: 'user-santosh', name: 'Santosh', phone: '9826033242', role: 'site_engineer', account_status: 'Pending', site_id: 'site-cg3' },
};

const t = '2026-12-01T10:00:00.000Z';
const vendor = { id: 'vendor-1', name: 'Shree Cement Traders', gstin: '22AAAAA0000A1Z5', phone: '9000000000', address: 'Raipur', account_number: '50100099887766', ifsc: 'HDFC0001234' } as unknown as VendorMaster;
const poOdi = {
  id: 'PO-ODI', po_number: 'PO/26/001', requirement_id: 'REQ-ODI', site_id: 'site-odi', site_name: 'OD-01', vendor_id: vendor.id, vendor_name: vendor.name,
  items: [{ id: 'l1', item_name: 'OPC 53 Cement', category: 'Cement', specifications: '', unit: 'Bags', quantity: 100, rate: 400, gst_percent: 18, amount: 40000, freight_amount: 0 }],
  total_base_amount: 40000, total_tax_amount: 7200, total_freight: 0, grand_total: 47200, advance_amount_paid: 10000, balance_payable: 37200,
  status: 'Issued', created_at: t, updated_at: t,
} as unknown as PurchaseOrder;

function seed() {
  const db = fakeNeon();
  neon.current = db;
  for (const u of Object.values(people)) {
    db.put('siteprocure_users', u as unknown as Record<string, unknown>);
    db.credentials.set(u.id, { user_id: u.id, pin_hash: 'scrypt$unused', pin_version: 1, failed_attempts: 0, locked_until: null });
  }
  db.put('siteprocure_sites', { id: 'site-odi', code: 'OD-01', name: 'Narbhangpur Odisha', active: true, incharge_phone: '7000000001' });
  db.put('siteprocure_sites', { id: 'site-cg3', code: 'CG-03', name: 'Raipur Bypass', active: true });
  db.put('siteprocure_requirements', { id: 'REQ-ODI', site_id: 'site-odi', item_category: 'Cement', updated_at: t });
  db.put('siteprocure_requirements', { id: 'REQ-CG3', site_id: 'site-cg3', item_category: 'Steel', updated_at: t });
  db.put('siteprocure_pos', poOdi as unknown as Record<string, unknown>);
  db.put('siteprocure_pos', { ...poOdi, id: 'PO-CG3', site_id: 'site-cg3' } as unknown as Record<string, unknown>);
  db.put('siteprocure_challans', { id: 'CH-ODI', site_to_id: 'site-odi', site_from_id: 'shop', po_id: 'PO-ODI', status: 'Dispatched', updated_at: t });
  db.put('siteprocure_challans', { id: 'CH-CG3', site_to_id: 'site-cg3', site_from_id: 'shop', updated_at: t });
  db.put('siteprocure_vendors', vendor as unknown as Record<string, unknown>);
  db.put('siteprocure_payments', { id: 'PAY-1', po_id: 'PO-ODI', site_id: 'site-odi', advance_adjusted: 4000, amount_to_pay: 9000, bill_amount: 0, bill_number: 'X', status: 'Pending', updated_at: t });
  db.put('siteprocure_invoices', { id: 'INV-1', po_id: 'PO-ODI', site_id: 'site-odi', invoice_number: 'SCT/77', amount: 23600, created_at: t, updated_at: t });
  db.put('siteprocure_advance', { id: 'ADV-1', po_id: 'PO-ODI', site_id: 'site-odi', amount: 10000 });
  db.put('siteprocure_permissions', { id: 'uip-1', user_id: 'user-alok', item_category: 'all', can_view_payment: true });
  db.put('siteprocure_diesel', { id: 'D-1', site_id: 'site-odi', litres: 200 });
  db.put('siteprocure_audit', { id: 'AUD-1', entity_type: 'requirement', entity_id: 'REQ-ODI', comment: 'Raised' });
  db.put('siteprocure_audit', { id: 'AUD-2', entity_type: 'requirement', entity_id: 'REQ-CG3', comment: 'Raised' });
  db.put('siteprocure_audit', { id: 'AUD-3', entity_type: 'payment', entity_id: 'PAY-1', comment: 'Payment approved ₹9,000' });
  db.put('siteprocure_app_notifications', { id: 'N-1', type: 'PO_ISSUED', title: 'PO for your site', targetRoles: ['site_engineer'], created_at: t, updated_at: t });
  db.put('siteprocure_app_notifications', { id: 'N-2', type: 'PAYMENT_DUE', title: 'Payment due ₹23,600', targetRoles: ['director'], created_at: t, updated_at: t });
  return db;
}

const cookieFor = (who: keyof typeof people) =>
  `__session=${encodeURIComponent(signSession({ uid: people[who].id, role: people[who].role, pv: 1 }))}`;
const get = (path: string, who?: keyof typeof people) =>
  new Request(`${BASE}${path}`, { headers: who ? { cookie: cookieFor(who) } : {} });
const post = (path: string, body: unknown, who?: keyof typeof people) =>
  new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(who ? { cookie: cookieFor(who) } : {}) },
    body: JSON.stringify(body),
  });

async function download(who: keyof typeof people, query = '') {
  const res = await sync.GET(get(`/api/neon/sync${query}`, who));
  const json = (await res.json()) as { collections: Record<string, Array<Record<string, unknown>>> };
  const ids = (c: string) => (json.collections[`siteprocure_${c}`] ?? []).map((r) => r.id);
  return { res, json, ids };
}

async function save(who: keyof typeof people, collection: string, record: Record<string, unknown>) {
  const res = await sync.POST(post('/api/neon/sync', { items: [{ collection, record }] }, who));
  return (await res.json()) as { success: boolean; syncedCount: number; rejected: Array<{ id: string; reason: string }>; retry: Array<{ id: string }> };
}

beforeEach(() => {
  seed();
  stored.length = 0;
});

describe('a Site Engineer signed in at OD-01', () => {
  it("cannot read another site's requirements, POs, challans or site record", async () => {
    const { res, ids } = await download('ravi');
    expect(res.status).toBe(200);
    expect(ids('requirements')).toEqual(['REQ-ODI']);
    expect(ids('pos')).toEqual(['PO-ODI']);
    expect(ids('challans')).toEqual(['CH-ODI']);
    expect(ids('sites')).toEqual(['site-odi']);
  });

  it('cannot read payments, invoices, advances, vendors (bank details), permissions or diesel', async () => {
    const { json } = await download('ravi');
    for (const c of ['payments', 'invoices', 'advance', 'vendors', 'permissions', 'diesel']) {
      expect(json.collections[`siteprocure_${c}`]).toBeUndefined();
    }
    const asked = await download('ravi', '?collection=siteprocure_payments');
    expect(asked.json.collections).toEqual({});
    const text = JSON.stringify(json);
    expect(text).not.toContain('50100099887766');
    expect(text).not.toContain('23,600');
  });

  it('sees audit entries and notifications only for their own work', async () => {
    const { ids } = await download('ravi');
    expect(ids('audit')).toEqual(['AUD-1']);
    expect(ids('app_notifications')).toEqual(['N-1']);
  });

  it("sees colleagues' names and roles for routing, but no phone numbers and nobody's PIN", async () => {
    const { json } = await download('ravi');
    const users = json.collections.siteprocure_users;
    expect(users.find((u) => u.id === 'user-ravi')?.phone).toBe('9826011122');
    expect(users.find((u) => u.id === 'user-karan')?.phone).toBeUndefined();
    expect(users.some((u) => u.id === 'user-santosh')).toBe(false); // pending accounts are not listed
    expect(JSON.stringify(users)).not.toContain('"pin"');
  });

  it("cannot write to another site, or move another site's record into theirs", async () => {
    expect((await save('ravi', 'siteprocure_requirements', { id: 'REQ-NEW', site_id: 'site-cg3', updated_at: '2026-12-02T00:00:00Z' })).rejected).toHaveLength(1);
    expect((await save('ravi', 'siteprocure_requirements', { id: 'REQ-CG3', site_id: 'site-odi', updated_at: '2026-12-02T00:00:00Z' })).rejected).toHaveLength(1);
    expect(neon.current.payload('siteprocure_requirements', 'REQ-CG3')?.site_id).toBe('site-cg3');
    const own = await save('ravi', 'siteprocure_requirements', { id: 'REQ-NEW', site_id: 'site-odi', updated_at: '2026-12-02T00:00:00Z' });
    expect(own).toMatchObject({ syncedCount: 1, rejected: [] });
  });

  it('cannot change payments, PO prices, or their own role', async () => {
    expect((await save('ravi', 'siteprocure_payments', { id: 'PAY-1', po_id: 'PO-ODI', site_id: 'site-odi', status: 'Paid', updated_at: '2026-12-09T00:00:00Z' })).rejected).toHaveLength(1);
    expect((await save('ravi', 'siteprocure_pos', { ...poOdi, grand_total: 1, updated_at: '2026-12-09T00:00:00Z' })).rejected).toHaveLength(1);
    expect((await save('ravi', 'siteprocure_users', { ...people.ravi, role: 'director', updated_at: '2026-12-09T00:00:00Z' })).rejected).toHaveLength(1);
    // A receipt moves the PO's status only as far as the receipts the server holds (QA 1312, defect 1): with no GRN
    // saved yet the change waits for it, and goes through once the GRN is there
    const early = await save('ravi', 'siteprocure_pos', { ...poOdi, status: 'Partially Received', updated_at: '2026-12-09T00:00:00Z' });
    expect(early).toMatchObject({ syncedCount: 0, rejected: [], retry: [{ id: 'PO-ODI' }] });
    neon.current.put('siteprocure_grns', { id: 'GRN-ODI-1', po_id: 'PO-ODI', po_line_id: 'l1', site_id: 'site-odi', item_name: 'OPC 53 Cement', qty_received: 40, updated_at: t });
    expect((await save('ravi', 'siteprocure_pos', { ...poOdi, status: 'Partially Received', updated_at: '2026-12-09T00:00:00Z' })).syncedCount).toBe(1);
  });

  it("raises the receipt's payment task, which the server rebuilds from records the engineer cannot see", async () => {
    const grn = { id: 'GRN-1', po_id: 'PO-ODI', site_id: 'site-odi', site_name: 'OD-01', item_name: 'OPC 53 Cement', qty_received: 50, unit: 'Bags', vehicle_number: 'OD-02-AB-1234', balance_remaining: 50, attachments: { bill: 'data:image/jpeg;base64,AAA' }, updated_at: '2026-12-02T00:00:00Z' };
    // What the engineer's phone computes without payments, invoices or the vendor: the whole advance again, no bank
    const fromPhone = { id: 'PAY-NEW', po_id: 'PO-ODI', grn_ids: ['GRN-1'], site_id: 'site-odi', advance_adjusted: 10000, amount_to_pay: 13600, bill_amount: 0, status: 'Approved', updated_at: '2026-12-02T00:00:00Z' };

    expect((await save('ravi', 'siteprocure_payments', fromPhone)).retry).toEqual([{ collection: 'siteprocure_payments', id: 'PAY-NEW' }]); // GRN not saved yet
    expect((await save('ravi', 'siteprocure_grns', grn)).syncedCount).toBe(1);
    expect((await save('ravi', 'siteprocure_payments', fromPhone)).syncedCount).toBe(1);

    const savedPayment = neon.current.payload('siteprocure_payments', 'PAY-NEW') as unknown as PaymentRecord;
    const expected = buildReceiptPayment({
      id: 'PAY-NEW',
      po: poOdi,
      grn: grn as unknown as GoodsReceiptNote,
      paymentsOfPO: [neon.current.payload('siteprocure_payments', 'PAY-1') as unknown as PaymentRecord],
      invoicesOfPO: [neon.current.payload('siteprocure_invoices', 'INV-1') as unknown as Invoice],
      vendor,
      now: savedPayment.created_at,
    });
    expect(savedPayment).toEqual(expected);
    expect(savedPayment.advance_adjusted).toBe(6000); // 10,000 advance less the 4,000 already used
    expect(savedPayment.vendor_bank_account).toBe('50100099887766');
    expect(savedPayment.bill_number).toBe('SCT/77');
    expect(savedPayment.status).toBe('Pending');
  });
});

describe('without a valid session', () => {
  it('nothing is readable or writable', async () => {
    expect((await sync.GET(get('/api/neon/sync'))).status).toBe(401);
    expect((await sync.POST(post('/api/neon/sync', { items: [{ collection: 'siteprocure_requirements', record: { id: 'R' } }] }))).status).toBe(401);
    const tampered = new Request(`${BASE}/api/neon/sync`, { headers: { cookie: cookieFor('ravi').replace(/.{4}$/, 'AAAA') } });
    expect((await sync.GET(tampered)).status).toBe(401);
    expect((await sync.GET(get('/api/neon/sync', 'santosh'))).status).toBe(401); // pending account
    expect((await upload.POST(post('/api/neon/upload', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' }))).status).toBe(401);
    expect((await files.GET(get('/api/files/site-evidence/a.jpg'), { params: Promise.resolve({ key: ['site-evidence', 'a.jpg'] }) })).status).toBe(401);
  });

  it('a revoked account is signed out at once, without waiting for the cookie to expire', async () => {
    expect((await sync.GET(get('/api/neon/sync', 'alok'))).status).toBe(200);
    neon.current.put('siteprocure_users', { ...people.alok, account_status: 'Rejected' } as unknown as Record<string, unknown>);
    expect((await sync.GET(get('/api/neon/sync', 'alok'))).status).toBe(401);
  });
});

describe('the purchase team and the Director', () => {
  it('the Director reads everything, with no PIN in any user record', async () => {
    const { json, ids } = await download('karan');
    expect(ids('requirements').sort()).toEqual(['REQ-CG3', 'REQ-ODI']);
    expect(ids('payments')).toEqual(['PAY-1']);
    expect(JSON.stringify(json.collections.siteprocure_users)).not.toContain('"pin"');
    expect(ids('app_notifications')).toEqual(['N-2']);
  });

  it('a Purchase Associate can settle a payment but cannot edit sites, permissions or anyone’s role', async () => {
    expect((await save('karan', 'siteprocure_payments', { id: 'PAY-1', po_id: 'PO-ODI', site_id: 'site-odi', status: 'Approved', approved_by: 'Karan', updated_at: '2026-12-09T00:00:00Z' })).syncedCount).toBe(1);
    expect((await save('alok', 'siteprocure_payments', { id: 'PAY-1', po_id: 'PO-ODI', site_id: 'site-odi', status: 'Paid', updated_at: '2026-12-09T00:00:01Z' })).syncedCount).toBe(1);
    const site = neon.current.payload('siteprocure_sites', 'site-odi')!;
    expect((await save('alok', 'siteprocure_sites', { ...site, spent_amount: 9000 })).syncedCount).toBe(1);
    expect((await save('alok', 'siteprocure_sites', { ...site, name: 'Renamed' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_permissions', { id: 'uip-1', user_id: 'user-alok', item_category: 'all' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_users', { ...people.alok, role: 'director' })).rejected).toHaveLength(1);
  });

  it('refuses money recorded on a bill above what it still owes, TDS and retention included (QA 1812)', async () => {
    expect((await save('karan', 'siteprocure_payments', { id: 'PAY-1', po_id: 'PO-ODI', site_id: 'site-odi', amount_to_pay: 9000, amount_paid: 0, status: 'Approved', approved_by: 'Karan', updated_at: '2026-12-09T00:00:00Z' })).syncedCount).toBe(1);
    const pay = (fields: Record<string, unknown>, at: string) =>
      save('alok', 'siteprocure_payments', { id: 'PAY-1', po_id: 'PO-ODI', site_id: 'site-odi', amount_to_pay: 9000, updated_at: at, ...fields });
    expect((await pay({ status: 'Paid', amount_paid: 12000, balance_outstanding: 0 }, '2026-12-09T00:00:01Z')).rejected).toHaveLength(1);
    expect((await pay({ status: 'Paid', amount_paid: 8900, tds_amount: 178, balance_outstanding: 0 }, '2026-12-09T00:00:02Z')).rejected).toHaveLength(1);
    expect((await pay({ status: 'Partially Paid', amount_paid: 5000, balance_outstanding: 4000 }, '2026-12-09T00:00:03Z')).syncedCount).toBe(1);
    expect((await pay({ status: 'Paid', amount_paid: 9500, balance_outstanding: 0 }, '2026-12-09T00:00:04Z')).rejected).toHaveLength(1);
    expect((await pay({ status: 'Paid', amount_paid: 9000, balance_outstanding: 0 }, '2026-12-09T00:00:05Z')).syncedCount).toBe(1);
  });

  it('a payment task, once billed by an invoice, is not unbilled by a device that had not seen the invoice yet', async () => {
    const unbilled = neon.current.payload('siteprocure_payments', 'PAY-1')!;
    const billing = { bill_number: 'SCT/77', invoice_number: 'SCT/77', bill_amount: 23600, three_way_match: { bill_amount: 23600 } };
    // The Purchase Associate uploads the invoice, billing the task
    expect((await save('alok', 'siteprocure_payments', { ...unbilled, ...billing, updated_at: '2026-12-09T00:00:00Z' })).syncedCount).toBe(1);
    // The Director approves from the copy he had before that: the approval is kept, and so is the bill
    expect((await save('karan', 'siteprocure_payments', { ...unbilled, status: 'Approved', approved_by: 'Karan', updated_at: '2026-12-09T00:01:00Z' })).syncedCount).toBe(1);
    expect(neon.current.payload('siteprocure_payments', 'PAY-1')).toMatchObject({ ...billing, status: 'Approved', approved_by: 'Karan' });
    // A newer bill still replaces it
    await save('alok', 'siteprocure_payments', { ...unbilled, ...billing, bill_amount: 20000, status: 'Approved', updated_at: '2026-12-09T00:02:00Z' });
    expect(neon.current.payload('siteprocure_payments', 'PAY-1')?.bill_amount).toBe(20000);
  });

  it("only the Director changes the settings for everyone, and every role can read them", async () => {
    const setting = { id: 'app-settings', allow_past_requirement_dates: true, updated_by: 'Someone', updated_at: '2026-12-09T00:00:00Z' };
    for (const who of ['ravi', 'alok', 'yogesh'] as const) {
      expect((await save(who, 'siteprocure_settings', setting)).rejected).toHaveLength(1);
    }
    expect(neon.current.payload('siteprocure_settings', 'app-settings')).toBeUndefined();
    expect((await save('karan', 'siteprocure_settings', { ...setting, updated_by: 'Karan' })).syncedCount).toBe(1);
    // A Site Engineer's phone needs it to know which requirement dates to offer
    const { json } = await download('ravi');
    expect(json.collections.siteprocure_settings).toEqual([expect.objectContaining({ allow_past_requirement_dates: true, updated_by: 'Karan' })]);
  });

  it('a Purchase Head approves Purchase Associates only, and nobody edits history', async () => {
    expect((await save('yogesh', 'siteprocure_users', { ...people.santosh, account_status: 'Approved' })).rejected).toHaveLength(1);
    neon.current.put('siteprocure_users', { id: 'user-neha', name: 'Neha', phone: '9826155555', role: 'purchaser', account_status: 'Pending' });
    expect((await save('yogesh', 'siteprocure_users', { id: 'user-neha', name: 'Neha', phone: '9826155555', role: 'purchaser', account_status: 'Approved', approved_by_name: 'Yogesh' })).syncedCount).toBe(1);
    expect((await save('karan', 'siteprocure_audit', { id: 'AUD-3', entity_type: 'payment', entity_id: 'PAY-1', comment: 'edited' })).rejected).toHaveLength(1);
  });

  it('the Director deletes an account: it is signed out, and leaves every phone, the engineers\' too; never their own', async () => {
    expect((await download('alok')).res.status).toBe(200);
    const when = '2026-12-09T00:00:00Z';
    // Nobody else deletes an account, their own included
    expect((await save('yogesh', 'siteprocure_users', { ...people.alok, deleted_at: when, updated_at: when })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_users', { ...people.alok, deleted_at: when, updated_at: when })).rejected).toHaveLength(1);
    expect((await save('karan', 'siteprocure_users', { ...people.karan, deleted_at: when, updated_at: when })).rejected).toMatchObject([
      { id: 'user-karan', reason: 'You cannot delete your own account.' },
    ]);

    expect((await save('karan', 'siteprocure_users', { ...people.alok, deleted_at: when, updated_at: when })).syncedCount).toBe(1);
    expect((await download('alok')).res.status).toBe(401);
    const engineer = await download('ravi');
    expect(engineer.json.collections.siteprocure_users.find((u) => u.id === 'user-alok')).toMatchObject({ deleted_at: when });
  });

  it('a user record sent with a PIN is stored without it', async () => {
    await save('karan', 'siteprocure_users', { id: 'user-new', name: 'New', phone: '9826100000', role: 'purchaser', pin: '4826', account_status: 'Approved' });
    expect(neon.current.payload('siteprocure_users', 'user-new')?.pin).toBeUndefined();
  });

  it('an advance asked for the old way: the Director approves it, and the purchase team pays it only once approved', async () => {
    const asked = { id: 'ADV-9', po_id: 'PO-ODI', site_id: 'site-odi', amount: 50000, status: 'Requested', utr_reference: '', updated_at: '2026-12-09T00:00:00Z' };
    // Not recorded as paid, or approved, without the Director who approved it
    expect((await save('alok', 'siteprocure_advance', { ...asked, status: 'Paid', utr_reference: 'UTR1' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_advance', { ...asked, status: 'Approved' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_advance', asked)).syncedCount).toBe(1);
    // Not paid, approved or made bigger while it waits for the Director
    expect((await save('alok', 'siteprocure_advance', { ...asked, status: 'Paid', utr_reference: 'UTR1', updated_at: '2026-12-09T00:01:00Z' })).rejected).toHaveLength(1);
    expect((await save('yogesh', 'siteprocure_advance', { ...asked, status: 'Approved', updated_at: '2026-12-09T00:01:00Z' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_advance', { ...asked, amount: 90000, updated_at: '2026-12-09T00:01:00Z' })).rejected).toHaveLength(1);
    // The Director approves; then it can be paid
    expect((await save('karan', 'siteprocure_advance', { ...asked, status: 'Approved', approved_by_name: 'Karan', updated_at: '2026-12-09T00:02:00Z' })).syncedCount).toBe(1);
    expect((await save('alok', 'siteprocure_advance', { ...asked, status: 'Paid', utr_reference: 'UTR1', updated_at: '2026-12-09T00:03:00Z' })).syncedCount).toBe(1);
    expect(neon.current.payload('siteprocure_advance', 'ADV-9')).toMatchObject({ status: 'Paid', utr_reference: 'UTR1' });
    // A paid advance does not close
    expect((await save('alok', 'siteprocure_advance', { ...asked, status: 'Closed', updated_at: '2026-12-09T00:04:00Z' })).rejected).toHaveLength(1);
  });

  it('an advance recorded once at the PO names its Director; a paid one has its mode, reference and a day not after today (client 11 Dec, item 1)', async () => {
    const day = (offset: number) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const paid = {
      id: 'ADV-10', po_id: 'PO-ODI', site_id: 'site-odi', amount: 20000, status: 'Paid', recorded_at_po: true, approved_by_name: 'Karan', approved_by_id: 'user-karan',
      payment_mode: 'Cash', utr_reference: '168196541', paid_on: day(-2), updated_at: '2026-12-11T00:00:00Z',
    };
    const without = (field: string) => Object.fromEntries(Object.entries(paid).filter(([k]) => k !== field));
    for (const field of ['approved_by_name', 'payment_mode', 'utr_reference', 'paid_on']) {
      expect((await save('alok', 'siteprocure_advance', without(field))).rejected, field).toHaveLength(1);
    }
    expect((await save('alok', 'siteprocure_advance', { ...paid, paid_on: day(1) })).rejected).toHaveLength(1);
    // The Director's own record is checked the same way
    expect((await save('karan', 'siteprocure_advance', without('utr_reference'))).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_advance', paid)).syncedCount).toBe(1);

    // To be paid: recorded as approved by the Director named, then paid with its day, or closed when the bill came first
    const toPay = { id: 'ADV-11', po_id: 'PO-ODI', site_id: 'site-odi', amount: 5000, status: 'Approved', recorded_at_po: true, approved_by_name: 'Karan', utr_reference: '', updated_at: '2026-12-11T00:00:00Z' };
    expect((await save('alok', 'siteprocure_advance', { ...toPay, approved_by_name: '' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_advance', toPay)).syncedCount).toBe(1);
    expect((await save('alok', 'siteprocure_advance', { ...toPay, status: 'Paid', utr_reference: 'UPI-1', paid_on: day(1), updated_at: '2026-12-11T00:01:00Z' })).rejected).toHaveLength(1);
    expect((await save('alok', 'siteprocure_advance', { ...toPay, status: 'Closed', closed_reason: 'Not paid when invoice X arrived', updated_at: '2026-12-11T00:02:00Z' })).syncedCount).toBe(1);
  });

  it('the Director approves every bill: the purchase team cannot approve one, or pay one before it is approved', async () => {
    const bill = { ...neon.current.payload('siteprocure_payments', 'PAY-1')!, bill_amount: 13000, status: 'Pending' };
    for (const who of ['alok', 'yogesh'] as const) {
      expect((await save(who, 'siteprocure_payments', { ...bill, status: 'Approved', approved_by: 'Yogesh', updated_at: '2026-12-09T00:01:00Z' })).rejected).toHaveLength(1);
      expect((await save(who, 'siteprocure_payments', { ...bill, status: 'Paid', amount_paid: 9000, updated_at: '2026-12-09T00:01:00Z' })).rejected).toHaveLength(1);
      expect((await save(who, 'siteprocure_payments', { ...bill, status: 'Partially Paid', amount_paid: 100, updated_at: '2026-12-09T00:01:00Z' })).rejected).toHaveLength(1);
    }
    expect(neon.current.payload('siteprocure_payments', 'PAY-1')?.status).toBe('Pending');
    // Approved by the Director: paid in part, then the rest
    expect((await save('karan', 'siteprocure_payments', { ...bill, status: 'Approved', approved_by: 'Karan', updated_at: '2026-12-09T00:02:00Z' })).syncedCount).toBe(1);
    expect((await save('alok', 'siteprocure_payments', { ...bill, status: 'Partially Paid', amount_paid: 4000, approved_by: 'Karan', updated_at: '2026-12-09T00:03:00Z' })).syncedCount).toBe(1);
    expect((await save('alok', 'siteprocure_payments', { ...bill, status: 'Paid', amount_paid: 9000, approved_by: 'Karan', updated_at: '2026-12-09T00:04:00Z' })).syncedCount).toBe(1);
    expect(neon.current.payload('siteprocure_payments', 'PAY-1')).toMatchObject({ status: 'Paid', amount_paid: 9000 });
  });

  it('only the Director sees service status', async () => {
    expect((await status.GET(get('/api/neon/status', 'ravi'))).status).toBe(403);
    expect((await status.GET(get('/api/neon/status', 'alok'))).status).toBe(403);
  });
});

describe('signing in and up through the API', () => {
  it('sets a session cookie that scripts cannot read, sent over HTTPS only, never from other sites, for 12 hours', async () => {
    neon.current.credentials.set('user-ravi', { user_id: 'user-ravi', pin_hash: await hashPin('4826'), pin_version: 1, failed_attempts: 0, locked_until: null });
    const res = await session.POST(post('/api/auth/session', { phone: '98260 11122', role: 'site_engineer', pin: '4826' }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/__session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=strict/i);
    expect(cookie).toMatch(/Max-Age=43200/);
    const body = await res.text();
    expect(body).not.toContain('4826');
    expect(body).not.toContain('"pin"');

    const wrong = await session.POST(post('/api/auth/session', { phone: '9826011122', role: 'site_engineer', pin: '1357' }));
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('signs up a new account as pending, and the sign-up form lists names only', async () => {
    const res = await register.POST(post('/api/auth/register', { name: 'Kiran', phone: '9826177777', role: 'site_engineer', pin: '4826', assigned_site_ids: ['site-odi'] }));
    expect(((await res.json()) as { user: UserProfile }).user.account_status).toBe('Pending');

    const list = await (await directory.GET()).json();
    expect(list.sites.map((s: { id: string }) => s.id).sort()).toEqual(['site-cg3', 'site-odi']);
    expect(list.purchaseHeads).toEqual([{ id: 'user-yogesh', name: 'Yogesh', assigned_materials: ['Cement'] }]);
    expect(JSON.stringify(list)).not.toMatch(/phone|pin|9826/);
    expect(list.signUpOpen).toBe(true);
  });

  it('lets only a signed-in Director make a login (Sunny, 23 Dec)', async () => {
    const accounts = await import('@/app/api/auth/accounts/route');
    const body = { name: 'Asha', phone: '9826177778', role: 'viewer', pin: '4826' };
    expect((await accounts.POST(post('/api/auth/accounts', body))).status).toBe(401);
  });
});

describe('uploads', () => {
  it('stores a real photo privately and returns a link that needs sign-in', async () => {
    const res = await upload.POST(post('/api/neon/upload', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ', folder: 'site-evidence' }, 'ravi'));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.url).toMatch(/^\/api\/files\/site-evidence\/\d{4}-\d{2}\/[0-9a-f-]{36}\.jpg$/);
    expect(stored).toHaveLength(1);
  });

  it('refuses a page disguised as a photo', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    const res = await upload.POST(post('/api/neon/upload', { dataUrl: `data:image/jpeg;base64,${html}` }, 'ravi'));
    expect(res.status).toBe(415);
    expect(stored).toHaveLength(0);
  });
});

describe('live updates', () => {
  it('seal a change signal only for signed-in users, and never put the secret or any record in it', async () => {
    // A made-up key in the format Neon issues (prefix + 32 random bytes, base64url)
    const secret = `nrt_live_1${Buffer.alloc(32, 7).toString('base64url')}`;
    vi.stubEnv('NEON_REALTIME_URL', 'wss://example.rt.neon.tech/');
    vi.stubEnv('NEON_REALTIME_SECRET', secret);
    vi.stubEnv('DATABASE_URL', 'postgresql://u:p@example.neon.tech/neondb');
    try {
      expect((await realtime.POST(post('/api/neon/realtime', {}))).status).toBe(401);

      const res = await realtime.POST(post('/api/neon/realtime', {}, 'ravi'));
      const body = (await res.json()) as { enabled: boolean; url: string; sealed: { capability: string; expiresAt: number; queryFingerprint: string } };
      expect(res.status).toBe(200);
      expect(body.enabled).toBe(true);
      expect(body.url).toBe('wss://example.rt.neon.tech/');
      expect(body.sealed.expiresAt).toBeGreaterThan(Date.now());
      const text = JSON.stringify(body);
      expect(text).not.toContain(secret);
      expect(text).not.toContain('siteprocure_entities');
      expect(text).not.toContain('REQ-ODI');

      // Everyone gets the same query, so renewals keep the same subscription
      const again = (await (await realtime.POST(post('/api/neon/realtime', {}, 'karan'))).json()) as typeof body;
      expect(again.sealed.queryFingerprint).toBe(body.sealed.queryFingerprint);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('report live updates as off when Realtime is not configured', async () => {
    vi.stubEnv('NEON_REALTIME_URL', '');
    try {
      const res = await realtime.POST(post('/api/neon/realtime', {}, 'ravi'));
      expect(await res.json()).toEqual({ enabled: false });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('push alerts from saved notifications', () => {
  const newNote = { id: 'N-NEW', type: 'NEW_REQUIREMENT', title: 'New Requirement: Cement', message: 'REQ for OD-01', targetRoles: ['purchase_head'], targetNames: ['Yogesh'], created_at: t, updated_at: t };

  it('sends a push for a notification saved for the first time, naming who caused it', async () => {
    vi.mocked(sendPushForNotifications).mockClear();
    const res = await sync.POST(post('/api/neon/sync', { items: [{ collection: 'siteprocure_app_notifications', record: newNote }] }, 'ravi'));
    expect(res.status).toBe(200);
    expect(sendPushForNotifications).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendPushForNotifications).mock.calls[0][0].map((n) => n.id)).toEqual(['N-NEW']);
    expect(vi.mocked(sendPushForNotifications).mock.calls[0][1]).toBe('user-ravi');
  });

  it('keeps back a notice and a history line that wait for a challan the server does not hold: nothing is stored or pushed until it is saved (12 Dec)', async () => {
    vi.mocked(sendPushForNotifications).mockClear();
    const waitsFor = { collection: 'siteprocure_challans', id: 'CHAL-WAIT' };
    const note = { ...newNote, id: 'N-WAIT', type: 'GRN_CREATED', title: 'Challan dispatched: CHAL/HO/2026-080/2', targetRoles: ['site_engineer'], waits_for: waitsFor };
    const line = { id: 'aud-wait', entity_type: 'requirement', entity_id: 'REQ-2026-080', action: 'ISSUED_FROM_STOCK', actor_id: 'user-karan', actor_name: 'Karan', actor_role: 'director', created_at: t, waits_for: waitsFor };
    const send = () =>
      sync.POST(post('/api/neon/sync', { items: [{ collection: 'siteprocure_app_notifications', record: note }, { collection: 'siteprocure_audit', record: line }] }, 'karan'));

    const first = (await (await send()).json()) as { retry: Array<{ id: string }>; rejected: unknown[] };
    expect(first.retry.map((r) => r.id)).toEqual(['N-WAIT', 'aud-wait']);
    expect(first.rejected).toEqual([]);
    expect(neon.current.payload('siteprocure_app_notifications', 'N-WAIT')).toBeUndefined();
    expect(neon.current.payload('siteprocure_audit', 'aud-wait')).toBeUndefined();
    expect(sendPushForNotifications).not.toHaveBeenCalled();

    // Once the challan is saved they go, and the engineers' phones are alerted
    neon.current.put('siteprocure_challans', { id: 'CHAL-WAIT', challan_number: 'CHAL/HO/2026-080/2', site_to_id: 'site-odi', status: 'Dispatched', lines: [], updated_at: t });
    const second = (await (await send()).json()) as { retry: unknown[] };
    expect(second.retry).toEqual([]);
    expect(neon.current.payload('siteprocure_app_notifications', 'N-WAIT')).toMatchObject({ waits_for: waitsFor });
    expect(neon.current.payload('siteprocure_audit', 'aud-wait')).toBeDefined();
    expect(vi.mocked(sendPushForNotifications).mock.calls.map((c) => c[0].map((n) => n.id))).toEqual([['N-WAIT']]);
  });

  it('sends nothing when the same notification is sent again, or when other records are saved', async () => {
    vi.mocked(sendPushForNotifications).mockClear();
    await sync.POST(post('/api/neon/sync', { items: [{ collection: 'siteprocure_app_notifications', record: { ...newNote, id: 'N-1' } }] }, 'ravi'));
    await sync.POST(post('/api/neon/sync', { items: [{ collection: 'siteprocure_vendors', record: { ...vendor, updated_at: '2026-12-02T00:00:00.000Z' } }] }, 'alok'));
    expect(sendPushForNotifications).not.toHaveBeenCalled();
  });
});

describe('two people verify the goods before the bill is paid (Sunny, 22 Dec)', () => {
  const later = '2026-12-22T12:00:00.000Z';
  const bill = { id: 'PAY-V', po_id: 'PO-ODI', site_id: 'site-odi', grn_ids: ['GRN-V'], amount_to_pay: 9000, amount_paid: 0, balance_outstanding: 9000, bill_amount: 9000, bill_number: 'V', status: 'Approved', updated_at: later };
  const grn = { id: 'GRN-V', po_id: 'PO-ODI', site_id: 'site-odi', created_at: later, qty_received: 5 };
  const own = (id: string) => ({ user_id: id, name: 'x', at: later });
  const paid = { ...bill, status: 'Paid', amount_paid: 9000, balance_outstanding: 0, updated_at: '2026-12-22T13:00:00.000Z' };
  beforeEach(() => {
    neon.current.put('siteprocure_settings', { id: 'app-settings', grn_verifier_ids: ['user-karan', 'user-yogesh'], grn_verify_from: '2026-12-22T10:00:00.000Z' });
    neon.current.put('siteprocure_grns', grn);
    neon.current.put('siteprocure_payments', bill);
  });
  const verifiedBy = () => ((neon.current.payload('siteprocure_grns', 'GRN-V')?.verifications ?? []) as { user_id: string }[]).map((v) => v.user_id);

  it('refuses the payment, from the Director too, until each has verified for themselves', async () => {
    expect((await save('karan', 'siteprocure_payments', paid)).rejected[0].reason).toMatch(/verified by Karan and Yogesh/);
    // Nobody verifies for the other, and someone who is not one of the two adds nothing
    await save('karan', 'siteprocure_grns', { ...grn, verifications: [own('user-karan'), own('user-yogesh')] });
    expect(verifiedBy()).toEqual(['user-karan']);
    await save('alok', 'siteprocure_grns', { ...grn, verifications: [own('user-alok'), own('user-yogesh')] });
    expect(verifiedBy()).toEqual(['user-karan']);
    expect((await save('alok', 'siteprocure_payments', { ...paid, grn_ids: [] })).rejected[0].reason).toMatch(/verified by Yogesh/);
    await save('yogesh', 'siteprocure_grns', { ...grn, verifications: [own('user-yogesh')] });
    expect(verifiedBy()).toEqual(['user-karan', 'user-yogesh']);
    expect((await save('alok', 'siteprocure_payments', paid)).rejected).toEqual([]);
    expect(neon.current.payload('siteprocure_payments', 'PAY-V')?.status).toBe('Paid');
  });

  it('still saves changes that record no money, and an older receipt does not wait', async () => {
    expect((await save('karan', 'siteprocure_payments', { ...bill, remarks: 'checked', updated_at: '2026-12-22T13:00:00.000Z' })).rejected).toEqual([]);
    neon.current.put('siteprocure_grns', { ...grn, created_at: '2026-12-20T12:00:00.000Z' });
    expect((await save('alok', 'siteprocure_payments', paid)).rejected).toEqual([]);
  });
});
