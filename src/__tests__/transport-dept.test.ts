import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { canCreatePOForRequirement, isRequirementVisibleToUser } from '@/lib/access-scope';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { TD_PERSON_ID, TD_PERSON_NAME, TRANSPORT_SITE_ID, mayIssueFromStock, tdApproverText } from '@/lib/transport-dept';
import type { NotificationRecord, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/**
 * The Transport Department, decision B of the client's note: the Director sets who is in T.D, who may issue from
 * stock, who approves T.D's own requirements and who enters opening stock. Nothing names a person; with nobody set,
 * the Director does every step.
 */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let sandeep: UserProfile;
let tdAssociate: UserProfile;
let yogesh: UserProfile;

const fresh = (u: UserProfile) => dbStore.getUsers().find((x) => x.id === u.id)!;

function told(action: () => unknown): string[] {
  const before = new Set(dbStore.getNotifications().map((n) => n.id));
  action();
  const notes: NotificationRecord[] = dbStore.getNotifications().filter((n) => !before.has(n.id));
  return dbStore
    .getUsers()
    .filter((u) => notes.some((n) => shouldDeliverNotification(n, u)))
    .map((u) => u.name)
    .sort();
}

function raise(over: Partial<SiteRequirement> = {}): SiteRequirement {
  return dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: '',
    categories: [],
    items: [{ id: 'l1', category: 'Spare Parts', item_name: 'Tyre 10.00-20', quantity: 4, unit: 'Nos' }],
    input_mode: 'typed',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
    purchase_person_id: TD_PERSON_ID,
    purchase_person_name: TD_PERSON_NAME,
    ...over,
  });
}

/** T.D's own requirement, raised at Transport Dept by a T.D account (case 4). */
const raiseForTD = (by: UserProfile) =>
  raise({ site_id: TRANSPORT_SITE_ID, site_name: 'Transport Dept', requested_by_id: by.id, requested_by_name: by.name, requested_by_phone: by.phone });

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  tdAssociate = dbStore.registerUser({ name: 'Manoj', phone: '9826100022', role: 'purchaser', pin: '4822' });
  dbStore.approveUser(tdAssociate.id, 'Karan', 'director');
  sandeep = fresh(sandeep);
  tdAssociate = fresh(tdAssociate);
});

describe("the Director's Transport Department settings", () => {
  it('are set by the Director only, each change in the audit log', () => {
    expect(() => dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true }], { ...yogesh })).toThrow(/Only the Director/);
    const changed = dbStore.setTransportSettings(
      [
        { userId: sandeep.id, transport_department: true, may_issue_from_stock: true },
        { userId: tdAssociate.id, transport_department: false, may_issue_from_stock: true, approves_td_requirements: true },
      ],
      karan
    );
    expect(changed.map((u) => u.name)).toEqual(['Sandeep', 'Manoj']);
    expect(fresh(sandeep)).toMatchObject({ transport_department: true, may_issue_from_stock: true });
    // Issuing is not only for T.D: a store like Piyush Sir's issues from stock too (client 14 Dec), and the tick is kept
    expect(fresh(tdAssociate)).toMatchObject({ transport_department: false, may_issue_from_stock: true, approves_td_requirements: true });
    const audit = dbStore.getAuditLogs().filter((l) => l.action === 'TRANSPORT_SETTINGS_SET');
    expect(audit.map((l) => l.comment)).toContain('Transport Department settings of Sandeep: in T.D, issues from stock (were none).');
    // Saving the same again changes nothing and logs nothing
    expect(dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan)).toEqual([]);
  });

  it('let only the Director and a T.D account given the switch issue from stock', () => {
    expect(mayIssueFromStock(karan)).toBe(true);
    expect(mayIssueFromStock(yogesh)).toBe(false);
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true }], karan);
    expect(mayIssueFromStock(fresh(sandeep))).toBe(false);
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
    expect(mayIssueFromStock(fresh(sandeep))).toBe(true);
  });

  it('are refused by the server to anyone but the Director, even on their own account', () => {
    const asSent = (u: UserProfile, change: Partial<UserProfile>) =>
      authorizeWrite(u as PublicUser, { collection: 'siteprocure_users', record: { ...u, ...change } }, { ...u }).ok;
    expect(asSent(sandeep, { may_issue_from_stock: true, transport_department: true })).toBe(false);
    expect(asSent(sandeep, { may_enter_opening_stock: true })).toBe(false);
    expect(asSent(sandeep, { phone: '9826100099' })).toBe(true);
    expect(authorizeWrite({ ...karan, phone: '' } as PublicUser, { collection: 'siteprocure_users', record: { ...sandeep, transport_department: true } }, { ...sandeep }).ok).toBe(true);
  });
});

describe('a requirement sent to the Transport Department', () => {
  it('is offered on the requirement form after the Purchase Heads', () => {
    expect(dbStore.getPurchasePersons().map((u) => u.name)).toEqual(['Sandeep', 'Yogesh Sir', TD_PERSON_NAME]);
  });

  it('goes to the Director while nobody is in T.D, then to the T.D accounts only', () => {
    expect(told(() => raise())).toEqual(['Karan']);
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true }, { userId: tdAssociate.id, transport_department: true }], karan);
    expect(told(() => raise())).toEqual(['Manoj', 'Sandeep']);
  });

  it('is seen and ordered by T.D accounts and the Director, not by another Purchase Head', () => {
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true }], karan);
    const req = raise();
    const users = dbStore.getUsers();
    expect(isRequirementVisibleToUser(req, fresh(sandeep), users)).toBe(true);
    expect(canCreatePOForRequirement(req, fresh(sandeep))).toBe(true);
    expect(isRequirementVisibleToUser(req, yogesh, users)).toBe(false);
    expect(canCreatePOForRequirement(req, yogesh)).toBe(false);
    expect(isRequirementVisibleToUser(req, users.find((u) => u.id === 'user-karan')!, users)).toBe(true);
  });
});

describe("T.D's own requirement, at Transport Dept (case 4)", () => {
  it('is approved by the Director while no approver is named, with no "which Director" question', () => {
    const req = raiseForTD(sandeep);
    expect(tdApproverText(dbStore.getUsers())).toBe('the Director');
    expect(() => dbStore.updateRequirementStatus(req.id, 'Approved', '', sandeep.name, 'purchase_head', undefined, sandeep.id)).toThrow(
      /approved by the Director/
    );
    const approved = dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan')!;
    expect(approved).toMatchObject({ status: 'Approved', td_approver_name: 'Karan' });
    expect(approved.confirmed_with_director_name).toBeUndefined();
  });

  it("is approved by T.D's approver, even an associate, and their approval is final", () => {
    dbStore.setTransportSettings(
      [
        { userId: sandeep.id, transport_department: true },
        { userId: tdAssociate.id, approves_td_requirements: true },
      ],
      karan
    );
    const req = raiseForTD(fresh(sandeep));
    // The approver is told, not the Director, not the other Purchase Heads
    expect(dbStore.getNotifications()[0].title).toMatch(/Approve T.D requirement/);
    expect(dbStore.getUsers().filter((u) => shouldDeliverNotification(dbStore.getNotifications()[0], u)).map((u) => u.name)).toEqual(['Manoj']);
    expect(isRequirementVisibleToUser(req, fresh(tdAssociate), dbStore.getUsers())).toBe(true);
    // A Purchase Head who is not the approver cannot
    expect(() => dbStore.updateRequirementStatus(req.id, 'Approved', '', yogesh.name, 'purchase_head', undefined, yogesh.id)).toThrow(/approved by Manoj/);
    const approved = dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved for T.D', 'Manoj', 'purchaser', undefined, tdAssociate.id)!;
    expect(approved).toMatchObject({ status: 'Approved', td_approver_id: tdAssociate.id, td_approver_name: 'Manoj' });
    const log = dbStore.getAuditLogs().find((l) => l.entity_id === req.id && l.action === 'STATUS_CHANGED')!;
    expect(log.comment).toBe('Approved for T.D (T.D approver: Manoj)');
  });

  it('goes to the Transport Department whoever the form named', () => {
    const req = raise({ site_id: TRANSPORT_SITE_ID, site_name: 'Transport Dept', purchase_person_id: yogesh.id, purchase_person_name: yogesh.name });
    expect(req).toMatchObject({ purchase_person_id: TD_PERSON_ID, purchase_person_name: TD_PERSON_NAME });
  });
});

const PHOTO = 'data:image/jpeg;base64,AAA';
const PHOTOS = { site_slip: PHOTO, bill: PHOTO, vehicle_photo_front: PHOTO };

/** A PO for a requirement, as the PO form sends it (challan_required left to the store unless given). */
function orderFor(req: SiteRequirement, by: UserProfile, lines: { id: string; item: string; qty: number; rate: number; unit?: string }[], over: Record<string, unknown> = {}) {
  const vendor = dbStore.getVendors()[0];
  const base = lines.reduce((sum, l) => sum + l.qty * l.rate, 0);
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: req.site_id,
      site_name: req.site_name,
      site_address: '',
      site_incharge_name: 'Store',
      site_incharge_mobile: '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: lines.map((l) => ({ id: l.id, item_name: l.item, category: 'Spare Parts', specifications: '', unit: l.unit ?? 'Nos', quantity: l.qty, rate: l.rate, gst_percent: 0, amount: l.qty * l.rate, freight_amount: 0 })),
      total_base_amount: base,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: base,
      advance_amount_paid: 0,
      balance_payable: base,
      delivery_date: dateKeyDaysFromToday(5),
      terms_and_conditions: '',
      status: 'Issued',
      created_by_id: by.id,
      created_by_name: by.name,
      ...over,
    } as Parameters<typeof dbStore.createPO>[0],
    by.name,
    by.role
  );
}

describe('T.D buys for itself (case 4)', () => {
  it('orders with no challan, receives at Transport Dept into Head Office stock, and the vendor is paid as usual', () => {
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true }, { userId: tdAssociate.id, approves_td_requirements: true }], karan);
    sandeep = fresh(sandeep);
    const req = raiseForTD(sandeep);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Manoj', 'purchaser', undefined, tdAssociate.id);
    const po = orderFor(dbStore.getRequirementById(req.id)!, sandeep, [{ id: 'tyre', item: 'Tyre 10.00-20', qty: 6, rate: 18000 }]);
    expect(po).toMatchObject({ challan_required: false, td_approver_name: 'Manoj', purchase_person_id: TD_PERSON_ID });
    expect(po.approving_director_name).toBeUndefined();

    // A Site Engineer of another site cannot receive it; T.D can, at Transport Dept
    expect(() =>
      dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'tyre', qty_received: 6 }], attachments: PHOTOS, receivedById: 'user-engineer', receivedByName: 'Ramesh Mohanty' })
    ).toThrow(/not assigned/);
    expect(() =>
      dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'tyre', qty_received: 6 }], attachments: PHOTOS, receivedById: yogesh.id, receivedByName: yogesh.name, actorRole: 'purchase_head' })
    ).toThrow(/Transport Dept receives its own material/);
    const [grn] = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'tyre', qty_received: 6 }],
      attachments: PHOTOS,
      receivedById: sandeep.id,
      receivedByName: sandeep.name,
      actorRole: 'purchase_head',
    });
    expect(grn).toMatchObject({ site_id: TRANSPORT_SITE_ID, qty_received: 6 });
    const tyre = dbStore.getHeadOfficeStock().find((i) => i.key === 'tyre 10.00-20@T.D')!;
    expect(tyre).toMatchObject({ inHand: 6, unit: 'Nos' });
    // Invoice and payment follow: the receipt raised the vendor's payment task
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(1);
  });

  it('may still take a challan if the PO form says so', () => {
    const req = raiseForTD(sandeep);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
    expect(orderFor(dbStore.getRequirementById(req.id)!, sandeep, [{ id: 'a', item: 'Oil', qty: 1, rate: 1 }], { challan_required: true }).challan_required).toBe(true);
  });
});
