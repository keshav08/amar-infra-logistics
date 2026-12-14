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
import { canCreatePOForRequirement, isPOVisibleToUser, isRequirementVisibleToUser } from '@/lib/access-scope';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { purchasePersons, requirementSubject } from '@/lib/purchase-person';
import type { NotificationRecord, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/** Changes.pdf 1.1: the site sends a requirement to a purchase person, and the person routes it. */
let yogesh: UserProfile;
let piyush: UserProfile;
let piyushAssociate: UserProfile;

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

function raiseFor(person: UserProfile | null, material = ''): SiteRequirement {
  return dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: material,
    categories: material ? [material] : [],
    items: [],
    input_mode: 'photo',
    media_url: 'data:image/jpeg;base64,AAA',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
    ...(person ? { purchase_person_id: person.id, purchase_person_name: person.name } : {}),
  });
}

function issue(req: SiteRequirement, vendorIndex = 0) {
  const vendor = dbStore.getVendors()[vendorIndex];
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: req.site_id,
      site_name: req.site_name,
      site_address: 'Narbhangpur',
      site_incharge_name: 'Ravindra Ojha',
      site_incharge_mobile: '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: [{ id: 'l1', item_name: 'Shuttering plate', category: 'Site Maintenance Items', specifications: '', unit: 'Nos', quantity: 10, rate: 100, gst_percent: 18, amount: 1000, freight_amount: 0 }],
      total_base_amount: 1000,
      total_tax_amount: 180,
      total_freight: 0,
      grand_total: 1180,
      advance_amount_paid: 0,
      balance_payable: 1180,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: '',
      status: 'Issued',
      created_by_id: piyush.id,
      created_by_name: piyush.name,
    },
    piyush.name,
    'purchase_head'
  );
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
  piyush = dbStore.registerUser({ name: 'Piyush Sir', phone: '9826100011', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(piyush.id, 'Karan', 'director');
  piyushAssociate = dbStore.registerUser({
    name: 'Neha',
    phone: '9826100012',
    role: 'purchaser',
    pin: '4822',
    reports_to_head_id: piyush.id,
    reports_to_head_name: piyush.name,
  });
  dbStore.approveUser(piyushAssociate.id, 'Karan', 'director');
  piyush = dbStore.getUsers().find((u) => u.id === piyush.id)!;
  piyushAssociate = dbStore.getUsers().find((u) => u.id === piyushAssociate.id)!;
});

describe('the purchase person list', () => {
  it('holds the active Purchase Head accounts, A to Z', () => {
    expect(purchasePersons(dbStore.getUsers()).map((u) => u.name)).toEqual(['Piyush Sir', 'Yogesh Sir']);
    dbStore.registerUser({ name: 'Arvind Sir', phone: '9826100013', role: 'purchase_head', pin: '4823' });
    // Waiting for approval: not offered yet
    // (then the Transport Department, which is not an account)
    expect(dbStore.getPurchasePersons().map((u) => u.name)).toEqual(['Piyush Sir', 'Yogesh Sir', 'Transport Department']);
  });
});

describe('a requirement sent to a purchase person', () => {
  it('reads as "For <person>" when the site named no material', () => {
    expect(requirementSubject({ item_category: '', purchase_person_name: 'Piyush Sir' })).toBe('For Piyush Sir');
    expect(requirementSubject({ item_category: 'Cement', purchase_person_name: 'Piyush Sir' })).toBe('Cement');
    // QA 1313: a notice names the items, not the person
    const line = (item_name: string) => ({ id: item_name, category: '', item_name, quantity: 1, unit: 'Nos' });
    expect(requirementSubject({ item_category: '', purchase_person_name: 'Yogesh Sir', items: [line('Binding wire')] })).toBe('Binding wire');
    expect(requirementSubject({ item_category: '', purchase_person_name: 'Yogesh Sir', items: [line('A'), line('B'), line('C')] })).toBe('A and 2 more');
  });

  it('goes to that person only, not to the head of its material', () => {
    // Cement is Yogesh's on the client's sheet, but the site sent it to Piyush
    expect(told(() => raiseFor(piyush, 'Cement'))).toEqual(['Piyush Sir']);
    expect(told(() => raiseFor(null, 'Cement'))).toEqual(['Yogesh Sir']);
  });

  it('is seen and ordered by the person and their associates, not by another head', () => {
    const users = dbStore.getUsers();
    const req = raiseFor(piyush);
    expect(isRequirementVisibleToUser(req, piyush, users)).toBe(true);
    expect(isRequirementVisibleToUser(req, piyushAssociate, users)).toBe(true);
    expect(isRequirementVisibleToUser(req, yogesh, users)).toBe(false);
    expect(canCreatePOForRequirement(req, piyush)).toBe(true);
    expect(canCreatePOForRequirement(req, yogesh)).toBe(false);
  });

  it('tells the person when it is approved', () => {
    const req = raiseFor(piyush);
    expect(told(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }))).toContain('Piyush Sir');
    expect(told(() => undefined)).toEqual([]);
  });

  it('passes the person to its POs, and lists every PO, the first staying po_id', () => {
    const req = raiseFor(piyush);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' });
    const first = issue(req, 0);
    const second = issue(req, 1);
    expect(first.purchase_person_id).toBe(piyush.id);
    expect(second.purchase_person_name).toBe('Piyush Sir');
    const saved = dbStore.getRequirements().find((r) => r.id === req.id)!;
    expect(saved.po_id).toBe(first.id);
    expect(saved.po_ids).toEqual([first.id, second.id]);
    const users = dbStore.getUsers();
    expect(isPOVisibleToUser(second, piyush, users)).toBe(true);
    expect(isPOVisibleToUser(second, yogesh, users)).toBe(false);
  });
});
