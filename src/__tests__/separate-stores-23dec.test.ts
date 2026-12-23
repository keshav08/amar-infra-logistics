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
import { headOfficeStock } from '@/lib/head-office-stock';
import { visibleStock } from '@/lib/stock-rights';
import { authorizeWrite, type DeleteContext } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import type { Challan, SiteMaster, StockLedgerEntry, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/** Sunny, 23 Dec: T.D, the mess and Piyush's store each have their own stock. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let td: UserProfile;
let mess: UserProfile;
let main: UserProfile;
const day = dateKeyDaysFromToday(-3);
const inHand = (key: string) => dbStore.getHeadOfficeStock().find((i) => i.key === key)?.inHand;

function person(name: string, phone: string) {
  const u = dbStore.registerUser({ name, phone, role: 'purchaser', pin: '4821' });
  dbStore.approveUser(u.id, 'Karan', 'director');
  return u.id;
}
function requirement(item: string) {
  const req = dbStore.createRequirement({
    site_id: 'site-odi', site_name: 'OD-01', item_category: 'Mess', categories: ['Mess'], items: [{ id: 'l0', category: 'Mess', item_name: item, quantity: 50, unit: 'KG' }],
    input_mode: 'typed', priority: 'normal', required_by_date: dateKeyDaysFromToday(7), requested_by_id: 'user-engineer', requested_by_name: 'Ramesh', requested_by_phone: '9826100099', status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
  return req.id;
}
const issue = (requirementId: string, line: { itemName: string; qty: number; store?: 'T.D' | 'Mess' | 'Main' }, by: Pick<UserProfile, 'id' | 'name' | 'role'>) =>
  dbStore.issueFromStock({ requirementId, lines: [{ unit: 'KG', ...line }], vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0) }, by);

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  const ids = [person('Sandeep', '9826100021'), person('Mess keeper', '9826100022'), person('Piyush', '9826100023')];
  dbStore.setTransportSettings(
    [
      { userId: ids[0], transport_department: true, may_issue_from_stock: true, may_enter_opening_stock: true },
      { userId: ids[1], transport_department: false, mess_store: true, may_issue_from_stock: true, may_enter_opening_stock: true },
      { userId: ids[2], transport_department: false, may_issue_from_stock: true, may_enter_opening_stock: true },
    ],
    karan
  );
  [td, mess, main] = ids.map((id) => dbStore.getUsers().find((u) => u.id === id)!);
  dbStore.addOpeningStock({ itemName: 'Rice', unit: 'KG', qty: 100, date: day, group: 'Mess' }, karan);
  dbStore.addOpeningStock({ itemName: 'Rice', unit: 'KG', qty: 30, date: day }, karan);
  dbStore.addOpeningStock({ itemName: 'Fan belt', unit: 'Nos', qty: 5, date: day, group: 'T.D' }, karan);
});

describe('each store has its own stock', () => {
  it('counts the same item in two stores apart, and shows each account its own', () => {
    expect([inHand('rice@Mess'), inHand('rice'), inHand('fan belt@T.D')]).toEqual([100, 30, 5]);
    const seen = (u: UserProfile) => visibleStock(dbStore.getHeadOfficeStock(), u).map((i) => i.key);
    expect(seen(td)).toEqual(['fan belt@T.D']);
    expect(seen(mess)).toEqual(['rice@Mess']);
    expect(seen(main)).toEqual(['rice']);
    expect(seen(dbStore.getUsers().find((u) => u.id === 'user-karan')!)).toHaveLength(3);
  });

  it('issues from the account’s own store only, never more than that store holds', () => {
    const req = requirement('Rice');
    expect(() => issue(req, { itemName: 'Rice', qty: 31 }, main)).toThrow(/Only 30/);
    expect(() => issue(req, { itemName: 'Rice', qty: 5, store: 'Mess' }, main)).toThrow(/mess stock/);
    const challan = issue(req, { itemName: 'Rice', qty: 10 }, mess);
    expect(challan.lines[0].stock_store).toBe('Mess');
    issue(req, { itemName: 'Rice', qty: 4 }, main);
    expect([inHand('rice@Mess'), inHand('rice')]).toEqual([90, 26]);
  });

  it('lets the Director move part of an item to another store, once, and nobody else', () => {
    expect(() => dbStore.moveStock('rice@Mess', 'Main', 40, main)).toThrow(/Director/);
    expect(() => dbStore.moveStock('rice@Mess', 'Main', 101, karan)).toThrow();
    dbStore.moveStock('rice@Mess', 'Main', 40, karan);
    expect([inHand('rice@Mess'), inHand('rice')]).toEqual([60, 70]);
  });

  it('an account enters opening stock and counts in its own store only, on the server too', () => {
    expect(() => dbStore.addOpeningStock({ itemName: 'Dal', unit: 'KG', qty: 1, date: day, group: 'T.D' }, mess)).toThrow();
    dbStore.addOpeningStock({ itemName: 'Dal', unit: 'KG', qty: 1, date: day, group: 'Mess' }, mess);
    const ctx: DeleteContext = { deletingOn: false, rootCreators: new Map(), stockCountOn: true };
    const opening = (group?: string) => ({ collection: 'siteprocure_stock', record: { id: 'x', item_category: 'Opening stock', site_id: 'site-head-office', item_name: 'Dal', ...(group ? { stock_group: group } : {}) } });
    expect(authorizeWrite(mess as PublicUser, opening('Mess'), undefined, ctx).ok).toBe(true);
    expect(authorizeWrite(mess as PublicUser, opening('T.D'), undefined, ctx).ok).toBe(false);
    expect(authorizeWrite(mess as PublicUser, opening(), undefined, ctx).ok).toBe(false);
  });
});

describe('records from before each store had its own stock', () => {
  const sites = [{ id: 'site-head-office', code: 'HO', name: 'Head Office' }] as SiteMaster[];
  const row = (id: string, item: string, qty: number, over: Partial<StockLedgerEntry> = {}) =>
    ({ id, site_id: 'site-head-office', item_category: 'Opening stock', item_name: item, unit: 'Nos', opening_stock: qty, opening_date: '2026-12-01', updated_at: '2026-12-01', ...over }) as StockLedgerEntry;
  const old = { id: 'c1', challan_number: 'CHAL/HO/1', stock_issue: true, site_from_id: 'site-head-office', site_from_name: 'Head Office (H.O.)', site_to_id: 's', site_to_name: 'S', status: 'Dispatched', date: '2026-12-10', created_at: '2026-12-10', lines: [{ id: 'l', item_name: 'Tyre', unit: 'Nos', qty_sent_site: 3 }] } as unknown as Challan;

  it('an older challan, which names no store, comes off the store that held the item, not one filled later', () => {
    const items = headOfficeStock({ sites, pos: [], grns: [], challans: [old], stock: [row('a', 'Tyre', 8, { stock_group: 'T.D' }), row('b', 'Tyre', 20, { own_store: true })] });
    expect(Object.fromEntries(items.map((i) => [i.key, i.inHand]))).toEqual({ 'tyre@T.D': 5, tyre: 20 });
  });
});
