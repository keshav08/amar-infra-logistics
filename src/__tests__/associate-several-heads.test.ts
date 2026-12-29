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
import { canCreatePOForRequirement, getEffectiveMaterialScope, headForMaterials, isPOVisibleToUser, isRequirementVisibleToUser } from '@/lib/access-scope';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { headIdsOf, headNamesOf, linkToHeads } from '@/lib/purchase-team';
import { creditorOwnerFor } from '@/lib/party-add';
import { storeBuyer } from '@/lib/store-purchase';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { NotificationRecord, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/** Sunny, 29 Dec: one Purchase Associate can work under several Purchase Heads. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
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


const neha = () => dbStore.getUsers().find((u) => u.id === piyushAssociate.id)!;
const both = () => dbStore.setPurchaseHeads(piyushAssociate.id, [piyush.id, yogesh.id], karan);

describe('an associate under several Purchase Heads', () => {
  it('sees and orders the requirements and POs sent to each of them, and nobody else\'s', () => {
    const forYogesh = raiseFor(yogesh);
    const forPiyush = raiseFor(piyush);
    dbStore.registerUser({ name: 'Arvind Sir', phone: '9826100013', role: 'purchase_head', pin: '4823' });
    const arvind = dbStore.getUsers().find((u) => u.name === 'Arvind Sir')!;
    const forArvind = raiseFor(arvind);
    const sees = (r: SiteRequirement) => [isRequirementVisibleToUser(r, neha(), dbStore.getUsers()), canCreatePOForRequirement(r, neha())];
    expect([sees(forYogesh), sees(forPiyush)]).toEqual([[false, false], [true, true]]);
    both();
    expect([sees(forYogesh), sees(forPiyush), sees(forArvind)]).toEqual([[true, true], [true, true], [false, false]]);
    dbStore.updateRequirementStatus(forYogesh.id, 'Approved', 'ok', karan.name, 'director', undefined, karan.id);
    expect(isPOVisibleToUser(issue(forYogesh), neha(), dbStore.getUsers())).toBe(true);
  });

  it('is told when either head approves', () => {
    both();
    for (const head of [yogesh, piyush]) {
      const req = raiseFor(head);
      expect(told(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', karan.name, 'director', undefined, karan.id))).toContain('Neha');
    }
  });

  it('covers the materials of all its heads, without limit when one of them has none', () => {
    dbStore.setItemHeads(piyush.id, ['Cement'], karan);
    dbStore.setItemHeads(yogesh.id, ['Steel', 'Cement'], karan);
    both();
    expect(getEffectiveMaterialScope(neha(), dbStore.getUsers())?.sort()).toEqual(['Cement', 'Steel']);
    dbStore.setItemHeads(yogesh.id, [], karan);
    expect(getEffectiveMaterialScope(neha(), dbStore.getUsers())).toBeNull();
  });

  it('is a diesel-only account no longer once a second head buys more than diesel', () => {
    dbStore.setItemHeads(piyush.id, ['Diesel'], karan);
    dbStore.setItemHeads(yogesh.id, ['Steel'], karan);
    dbStore.setPurchaseHeads(neha().id, [piyush.id], karan);
    expect(buysOnlyDiesel(neha())).toBe(true);
    both();
    expect(buysOnlyDiesel(neha())).toBe(false);
  });

  it('puts a store purchase under the head picked, else the one who buys the material; and asks whose a new party is', () => {
    dbStore.setItemHeads(piyush.id, ['Cement'], karan);
    dbStore.setItemHeads(yogesh.id, ['Steel'], karan);
    both();
    const users = dbStore.getUsers();
    expect(headForMaterials(neha(), users, ['Steel'])?.id).toBe(yogesh.id);
    expect(storeBuyer(neha(), users, ['Steel'])?.id).toBe(yogesh.id);
    expect(storeBuyer(neha(), users, [])?.id).toBe(piyush.id);
    expect(storeBuyer(neha(), users, ['Steel'], piyush.id)?.id).toBe(piyush.id);
    expect(creditorOwnerFor(neha(), users, ['Yogesh', 'Piyush'])).toBe('');
  });

  it('is set by the Director alone, on an associate, from active heads, and is in the audit log', () => {
    expect(() => dbStore.setPurchaseHeads(neha().id, [yogesh.id], { ...yogesh })).toThrow(/Only the Director/);
    expect(() => dbStore.setPurchaseHeads(yogesh.id, [piyush.id], karan)).toThrow(/Purchase Associate/);
    expect(() => dbStore.setPurchaseHeads(neha().id, ['gone'], karan)).toThrow(/no longer/);
    both();
    expect([headIdsOf(neha()), headNamesOf(neha()), neha().reports_to_head_id]).toEqual([[piyush.id, yogesh.id], ['Piyush Sir', 'Yogesh Sir'], piyush.id]);
    expect(dbStore.getAuditLogs().some((l) => l.action === 'PURCHASE_HEADS_SET' && l.comment?.includes('Piyush Sir, Yogesh Sir'))).toBe(true);
    dbStore.setPurchaseHeads(neha().id, [], karan);
    expect([headIdsOf(neha()), neha().reports_to_head_id]).toEqual([[], undefined]);
  });

  it('is refused by the server when the associate, or a head, writes it', () => {
    const before = { ...neha() } as unknown as Record<string, unknown>;
    const after = { ...before, ...linkToHeads([piyush, yogesh]) };
    for (const [who, ok] of [[neha(), false], [piyush, false], [dbStore.getUsers().find((u) => u.role === 'director')!, true]] as const) {
      expect(authorizeWrite(who, { collection: 'siteprocure_users', record: after }, before).ok).toBe(ok);
    }
  });

  it('leaves an account saved before, with one head, as it was', () => {
    const old = { reports_to_head_id: piyush.id, reports_to_head_name: piyush.name };
    expect([headIdsOf(old), headNamesOf(old), headIdsOf({})]).toEqual([[piyush.id], ['Piyush Sir'], []]);
  });
});
