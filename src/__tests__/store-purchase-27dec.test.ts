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

import { readFileSync } from 'node:fs';
import { dbStore } from '@/lib/db-store';
import { getTabBadges } from '@/lib/badges';
import { isPOVisibleToUser } from '@/lib/access-scope';
import { isCommittedPO } from '@/lib/finance';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { STORE_SHORT } from '@/lib/head-office-stock';
import { DEFAULT_TERMS, draftTerms, standardTerms, STORE_TERMS } from '@/lib/po-drafts';
import { STORE_HINDI } from '@/lib/store-purchase-hindi';
import { siteOfStore, storeBuyer, storeDelivery, storeItemMaterial, storeItemUnit, storeMaterialProblem, withStoreMaterials } from '@/lib/store-purchase';
import type { StoreId } from '@/lib/head-office-stock';
import { TD_PERSON } from '@/lib/transport-dept';
import type { PurchaseOrder, UserProfile } from '@/types';

/** "Purchase for Store" (Karan, 27 Dec), approved by a Director before it is issued (Sunny, 27 Dec). */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let td: UserProfile;
let mess: UserProfile;
let main: UserProfile;
let buyer: UserProfile;

function person(name: string, phone: string, role: 'purchaser' | 'purchase_head' = 'purchaser') {
  const u = dbStore.registerUser({ name, phone, role, pin: '4821' });
  dbStore.approveUser(u.id, 'Karan', 'director');
  return u.id;
}
const userOf = (id: string) => dbStore.getUsers().find((u) => u.id === id)!;
const poOf = (id: string) => dbStore.getPOs().find((p) => p.id === id)!;
const notesFor = (user: Pick<UserProfile, 'id' | 'name' | 'role'>, poId: string) => dbStore.getNotifications().filter((n) => n.po_id === poId && shouldDeliverNotification(n, user));
const badge = (user: UserProfile) =>
  getTabBadges(user, { requirements: [], pos: dbStore.getPOs().filter((p) => p.stock_store), challans: [], payments: [], users: dbStore.getUsers() }).pos;

const ITEM = { id: 'l1', category: 'Mess Item', item_name: 'KHANDA RICE', specifications: '', quantity: 50, unit: 'Kg', rate: 40, gst_percent: 0, amount: 2000, freight_amount: 0 };
const buy = (store: StoreId, by: Pick<UserProfile, 'id' | 'name' | 'role'>, extra: Partial<PurchaseOrder> = {}) =>
  dbStore.createPO(
    {
      requirement_id: '',
      stock_store: store,
      site_id: siteOfStore(store, dbStore.getSites())!.id,
      site_name: siteOfStore(store, dbStore.getSites())!.name,
      site_address: 'Store gate 2',
      site_incharge_name: 'Anay Sir',
      site_incharge_mobile: '',
      vendor_id: 'vendor-1',
      vendor_name: 'Shree Traders',
      vendor_gstin: '',
      vendor_phone: '',
      vendor_address: '',
      items: [ITEM],
      total_base_amount: 2000,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: 2000,
      advance_amount_paid: 0,
      balance_payable: 2000,
      delivery_date: '',
      terms_and_conditions: '',
      // Whatever a device sends, the store PO waits for a Director
      status: 'Issued',
      created_by_id: by.id,
      created_by_name: by.name,
      ...extra,
    },
    by.name,
    by.role
  );

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  const ids = [person('Sandeep', '9826100021'), person('Anay Sir', '9826100022'), person('Piyush Sir', '9826100023'), person('Asha', '9826100024')];
  dbStore.setTransportSettings(
    [
      { userId: ids[0], transport_department: true, may_issue_from_stock: true },
      { userId: ids[1], transport_department: false, mess_store: true, may_issue_from_stock: true },
      { userId: ids[2], transport_department: false, may_issue_from_stock: true },
    ],
    karan
  );
  [td, mess, main, buyer] = ids.map(userOf);
});

describe('the Director approves it first', () => {
  it('waits for approval, whoever on the purchase team raises it, with no requirement and no challan', () => {
    const po = buy('Mess', buyer);
    expect(po).toMatchObject({ status: 'Pending Approval', stock_store: 'Mess', is_inhouse_store: true, challan_required: false, requirement_id: '' });
    expect(isCommittedPO(po)).toBe(false);
  });

  it("is issued straight away when a Director raises it", () => {
    expect(buy('Main', karan)).toMatchObject({ status: 'Issued', approving_director_name: 'Karan' });
  });

  it('asks only the Directors, and counts on their tab, not a Purchase Head\'s', () => {
    const head = userOf(person('Yogesh Two', '9826100025', 'purchase_head'));
    const po = buy('Mess', buyer);
    expect(notesFor(karan, po.id).map((n) => n.title)).toEqual([`Store purchase to approve: ${po.po_number}`]);
    expect(notesFor(head, po.id)).toEqual([]);
    expect([badge(userOf('user-karan')), badge(head)]).toEqual([1, 0]);
  });

  it('a Purchase Head cannot approve or reject it; the Director can, once', () => {
    const po = buy('Mess', buyer);
    expect(() => dbStore.approvePO(po.id, 'Yogesh Sir', 'purchase_head')).toThrow(/Only a Director approves/);
    expect(() => dbStore.rejectStorePO(po.id, 'No', { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' })).toThrow(/Only a Director rejects/);
    dbStore.approvePO(po.id, 'Karan', 'director');
    expect(poOf(po.id)).toMatchObject({ status: 'Issued', approved_by_name: 'Karan', approving_director_name: 'Karan', approved_grand_total: 2000 });
    expect(() => dbStore.approvePO(po.id, 'Karan', 'director')).toThrow(/not waiting/);
    expect(notesFor(buyer, po.id).some((n) => n.type === 'PO_APPROVED')).toBe(true);
    expect(notesFor(mess, po.id).map((n) => n.title)).toEqual([`Receive into store: ${po.po_number}`]);
    expect(notesFor(main, po.id)).toEqual([]);
  });

  it('a rejected one needs a reason, tells whoever raised it, and is not received or approved after', () => {
    const po = buy('Mess', buyer);
    expect(() => dbStore.rejectStorePO(po.id, '  ', karan)).toThrow(/Write why/);
    dbStore.rejectStorePO(po.id, 'We have enough rice', karan);
    expect(poOf(po.id)).toMatchObject({ status: 'Cancelled', rejected_by_name: 'Karan', rejection_reason: 'We have enough rice' });
    expect(notesFor(buyer, po.id).find((n) => n.type === 'PO_REJECTED')?.message).toContain('We have enough rice');
    expect(() => dbStore.approvePO(po.id, 'Karan', 'director')).toThrow(/not waiting/);
    expect(() => dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'l1', qty_received: 5 }] }, karan)).toThrow(/Cancelled/);
  });

  it('changed while it waits, it asks for no second approval', () => {
    const po = buy('Mess', buyer);
    const items = [{ ...ITEM, quantity: 100, amount: 4000 }];
    dbStore.editPO(po.id, { items, total_base_amount: 4000, grand_total: 4000 }, 'More rice', buyer.id, buyer.name, buyer.role);
    expect(poOf(po.id)).toMatchObject({ status: 'Pending Approval', requires_director_reapproval: false });
    dbStore.approvePO(po.id, 'Karan', 'director');
    expect(poOf(po.id)).toMatchObject({ approved_grand_total: 4000, requires_director_reapproval: false });
  });

  it('is refused with a requirement, or with no store incharge', () => {
    expect(() => buy('Mess', buyer, { requirement_id: 'REQ-1' })).toThrow(/no requirement/);
    expect(() => buy('Mess', buyer, { site_incharge_name: ' ' })).toThrow(/incharge/);
  });
});

describe('the server holds the same rule', () => {
  const write = (user: Pick<UserProfile, 'id'>, record: object, existing?: object) =>
    authorizeWrite(userOf(user.id) as PublicUser, { collection: 'siteprocure_pos', record: record as never }, existing as never).ok;

  it('nobody but a Director issues, approves or rejects one, or takes the store off it', () => {
    const waiting = structuredClone(buy('Mess', buyer));
    expect(write(buyer, waiting)).toBe(true);
    expect(write(buyer, { ...waiting, status: 'Issued' })).toBe(false);
    expect(write(buyer, { ...waiting, status: 'Issued' }, waiting)).toBe(false);
    expect(write(buyer, { ...waiting, status: 'Cancelled' }, waiting)).toBe(false);
    expect(write(buyer, { ...waiting, stock_store: undefined }, waiting)).toBe(false);
    expect(write(buyer, { ...waiting, approved_by_name: 'Karan' }, waiting)).toBe(false);
    expect(write(buyer, { ...waiting, remarks: 'Call first' }, waiting)).toBe(true);
    expect(write(karan, { ...waiting, status: 'Issued', approved_by_name: 'Karan' }, waiting)).toBe(true);
  });

  it('a device that has not heard of the approval does not undo it, and the store keeper can receive', () => {
    const waiting = structuredClone(buy('Mess', buyer));
    const issued = { ...waiting, status: 'Issued', approved_by_name: 'Karan' };
    expect(write(buyer, { ...waiting, remarks: 'late' }, issued)).toBe(false);
    expect(write(mess, { ...issued, status: 'Received' }, issued)).toBe(true);
  });
});

describe('the goods go into the store named on the PO', () => {
  it.each([
    ['Mess', () => mess, () => main],
    ['Main', () => main, () => mess],
    ['T.D', () => td, () => main],
  ] as const)('%s: its own keeper receives it, another store\'s does not', (store, keeper, other) => {
    // A cement bag is no mess or T.D item: the store on the PO decides, not the item
    const po = buy(store, buyer, { items: [{ ...ITEM, category: 'Cement', item_name: 'White cement' }] });
    expect(() => dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'l1', qty_received: 5 }] }, keeper())).toThrow(/Pending Approval/);
    dbStore.approvePO(po.id, 'Karan', 'director');
    expect(() => dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'l1', qty_received: 5 }] }, other())).toThrow(/whoever keeps/);
    const [grn] = dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'l1', qty_received: 20 }] }, keeper());
    expect(grn.stock_store).toBe(store);
    const held = dbStore.getHeadOfficeStock().filter((s) => s.item === 'White cement');
    expect(held.map((s) => [s.store, s.inHand])).toEqual([[store, 20]]);
    expect(poOf(po.id).status).toBe('Partially Received');
  });

  it('is paid with no override for a missing requirement: only the bill is waited for', () => {
    const po = buy('Main', buyer);
    expect(dbStore.getFinalChecklistStatus(po.id)).toMatchObject({ has_requirement: true, has_po: false });
    dbStore.approvePO(po.id, 'Karan', 'director');
    expect(dbStore.getFinalChecklistStatus(po.id)).toMatchObject({ has_requirement: true, has_approval: true, has_po: true, has_challan: true, has_invoice: false });
  });

  it('the store picked decides whose PO it is, not who raised it', () => {
    expect([dbStore.isTDPO(buy('Main', td, { purchase_person_id: TD_PERSON.id })), dbStore.isTDPO(buy('T.D', buyer))]).toEqual([false, true]);
  });

  it('its maker and its store keeper see it whatever their materials; another store keeper with other materials does not', () => {
    const po = buy('Mess', buyer, { purchase_person_id: 'someone-else' });
    const see = (u: UserProfile) => isPOVisibleToUser(po, u, dbStore.getUsers());
    expect([see(buyer), see(mess)]).toEqual([true, true]);
    expect(see({ ...main, role: 'purchase_head' })).toBe(false);
  });
});

describe('what the form fills in', () => {
  const data = () => ({ pos: dbStore.getPOs(), users: dbStore.getUsers(), sites: dbStore.getSites() });

  it("the store's keeper, then whatever its last PO had", () => {
    expect(storeDelivery('Mess', data())).toMatchObject({ incharge: 'Anay Sir', mobile: '9826100022' });
    expect(storeDelivery('Main', data()).incharge).toBe('Piyush Sir');
    buy('Mess', buyer, { site_incharge_name: 'Ravi', site_incharge_mobile: '98', site_address: 'New store' });
    expect(storeDelivery('Mess', data())).toEqual({ incharge: 'Ravi', mobile: '98', address: 'New store' });
  });

  it('leaves the T.D incharge empty while it cannot be told who it is', () => {
    dbStore.setTransportSettings([{ userId: buyer.id, transport_department: true, may_issue_from_stock: true }], karan);
    expect(storeDelivery('T.D', data()).incharge).toBe('');
  });

  it('gives each item its material and unit from the lists, with nothing to pick', () => {
    const items = [{ name: 'Khanda Rice', category: 'Mess Item', default_unit: 'Kg', is_active: true }, { name: 'OIL', category: 'Mess Item', default_unit: 'Unit', is_active: true }];
    expect(storeItemMaterial(' KHANDA  rice', 'Main', items)).toBe('Mess Item');
    expect([storeItemMaterial('Broom', 'Mess', items), storeItemMaterial('Broom', 'Main', items)]).toEqual(['Mess Item', 'Miscellaneous']);
    expect(storeItemUnit('khanda rice', [], items)).toBe('Kg');
    expect(storeItemUnit('khanda rice', [{ item: 'KHANDA RICE', unit: 'Bag' }], items)).toBe('Bag');
    expect(storeItemUnit('OIL', [], items)).toBeUndefined();
  });

  it("a Purchase Head buys their own materials, and a store's keeper anything for that store", () => {
    const head = { ...buyer, role: 'purchase_head' as const, assigned_materials: ['Cement'] };
    const rice = withStoreMaterials([{ ...ITEM, category: undefined } as never], 'Mess', dbStore.getItems());
    expect(storeMaterialProblem(rice, 'Mess', head)).toMatch(/not one of your materials/);
    expect(storeMaterialProblem([{ item_name: 'Broom', category: 'Miscellaneous' }], 'Main', head)).toBeNull();
    expect(storeMaterialProblem(rice, 'Mess', { ...head, mess_store: true, may_issue_from_stock: true })).toBeNull();
    expect(storeMaterialProblem(rice, 'Mess', buyer)).toBeNull();
  });

  it('goes to the head who raises it, or whose associate does, and to T.D for a T.D account', () => {
    const head = { ...buyer, id: 'h1', role: 'purchase_head' as const };
    expect(storeBuyer(head, [])?.id).toBe('h1');
    expect(storeBuyer({ ...buyer, reports_to_head_id: 'h1' }, [head])?.id).toBe('h1');
    expect(storeBuyer(td, [])?.name).toBe('Transport Department');
    expect(storeBuyer(userOf('user-karan'), [])).toBeUndefined();
  });
});

describe('found in the demo test, 27 Dec', () => {
  it('the terms of a store purchase name no challan and no site', () => {
    expect(STORE_TERMS).not.toMatch(/challan|site|GRN/i);
    expect(draftTerms({ terms: STORE_TERMS, lineItems: [ITEM] })).toBe(STORE_TERMS);
  });

  it('"Use the standard terms" on Edit PO gives the store its own, and a site PO the usual ones', () => {
    expect([standardTerms([ITEM], true), standardTerms([ITEM])]).toEqual([STORE_TERMS, DEFAULT_TERMS]);
    expect(readFileSync('src/components/po/POEditModal.tsx', 'utf8')).toContain('setTerms(standardTerms(allItems, isStorePurchase(po)))');
  });

  it('every word of its screens has its Hindi, with the same blanks, and none is left over', () => {
    const used = new Set<string>(Object.values(STORE_SHORT));
    for (const file of ['NewPurchaseOrder', 'StorePurchaseForm', 'StoreApprovals']) {
      const code = readFileSync(`src/components/po/${file}.tsx`, 'utf8');
      for (const call of code.matchAll(/say\((?:[^'()]*\? )?'([^']+)'(?: : '([^']+)')?/g)) for (const word of [call[1], call[2]]) if (word) used.add(word);
    }
    expect([...used].filter((w) => !(w in STORE_HINDI))).toEqual([]);
    expect(Object.keys(STORE_HINDI).filter((w) => !used.has(w))).toEqual([]);
    const blanks = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
    for (const [english, hindi] of Object.entries(STORE_HINDI)) expect([english, blanks(hindi)]).toEqual([english, blanks(english)]);
  });
});
