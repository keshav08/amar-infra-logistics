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
    // Issuing is offered only on T.D accounts
    expect(fresh(tdAssociate)).toMatchObject({ transport_department: false, may_issue_from_stock: false, approves_td_requirements: true });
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
