import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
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
import { stockItemKey } from '@/lib/head-office-stock';
import { stockTrail } from '@/lib/stock-view';
import { stockCardCsv } from '@/lib/stock-card-export';
import { authorizeWrite, type DeleteContext } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { dateKeyDaysFromToday, todayDateKey } from '@/lib/utils';
import type { UserProfile } from '@/types';

/** Client 15 Dec, item 4: "it was 100, we counted 90", with the Director's permission. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let sandeep: UserProfile;
let yogesh: UserProfile;
const TYRE = 'Tyre 10.00-20';
const inHand = (name: string) => dbStore.getHeadOfficeStock().find((i) => i.nameKey === stockItemKey(name))?.inHand ?? 0;

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
  sandeep = dbStore.getUsers().find((u) => u.id === sandeep.id)!;
  dbStore.addOpeningStock({ itemName: TYRE, unit: 'Nos', qty: 100, date: dateKeyDaysFromToday(-3), group: 'T.D' }, karan);
});

describe('a stock count with the Director switch', () => {
  it('is refused while the switch is off', () => {
    expect(() => dbStore.recordStockCount([{ itemKey: `${stockItemKey(TYRE)}@T.D`, counted: 90 }], { reason: 'Damaged' }, sandeep)).toThrow(/off/);
  });

  it('adds counted − book as one adjustment, never editing the opening stock', () => {
    dbStore.setAllowStockCount(true, karan);
    expect(dbStore.getAppSettings().stock_count_turned_on_by).toBe('Karan');
    const [row] = dbStore.recordStockCount([{ itemKey: `${stockItemKey(TYRE)}@T.D`, counted: 90 }], { reason: 'Damaged', note: 'two burst' }, sandeep);
    expect(row).toMatchObject({ counted_qty: 90, book_qty: 100, adjustment_qty: -10, count_reason: 'Damaged', count_note: 'two burst', counted_by_name: 'Sandeep' });
    expect(inHand(TYRE)).toBe(90);
    expect(dbStore.getOpeningStock().find((r) => r.item_name === TYRE)?.opening_stock).toBe(100);
    const item = dbStore.getHeadOfficeStock().find((i) => i.nameKey === stockItemKey(TYRE))!;
    const trail = stockTrail(item, dateKeyDaysFromToday(-10), todayDateKey());
    expect(trail.rows.at(-1)).toMatchObject({ what: 'Count adjustment', in: 0, out: 10, balance: 90 });
    const csv = stockCardCsv([item]).rows;
    expect(csv.find((r) => r[3] === 'Count adjustment')).toEqual(expect.arrayContaining(['', 10, 90]));
    expect(dbStore.getAuditLogs().some((a) => a.action === 'STOCK_COUNT' && /counted 90, book 100/.test(a.comment ?? ''))).toBe(true);
  });

  it('adds up when more is found, and adds nothing when the count matches', () => {
    dbStore.setAllowStockCount(true, karan);
    expect(dbStore.recordStockCount([{ itemKey: `${stockItemKey(TYRE)}@T.D`, counted: 100 }], { reason: 'Count difference' }, karan)).toEqual([]);
    dbStore.recordStockCount([{ itemKey: `${stockItemKey(TYRE)}@T.D`, counted: 104 }], { reason: 'Found' }, karan);
    expect(inHand(TYRE)).toBe(104);
  });

  it('needs a reason, a note for Other, a count of 0 or more, and stock rights', () => {
    dbStore.setAllowStockCount(true, karan);
    const key = `${stockItemKey(TYRE)}@T.D`;
    expect(() => dbStore.recordStockCount([{ itemKey: key, counted: 90 }], { reason: '' }, karan)).toThrow(/Pick why/);
    expect(() => dbStore.recordStockCount([{ itemKey: key, counted: 90 }], { reason: 'Other' }, karan)).toThrow(/note/);
    expect(() => dbStore.recordStockCount([{ itemKey: key, counted: -1 }], { reason: 'Lost' }, karan)).toThrow(/below 0/);
    expect(() => dbStore.recordStockCount([{ itemKey: key, counted: 90 }], { reason: 'Lost' }, yogesh)).toThrow(/stock rights/);
  });

  it('a wrong count is deleted by the Director with deleting on, bringing the book back', () => {
    dbStore.setAllowStockCount(true, karan);
    const [row] = dbStore.recordStockCount([{ itemKey: `${stockItemKey(TYRE)}@T.D`, counted: 90 }], { reason: 'Lost' }, sandeep);
    expect(() => dbStore.deleteStockCount(row.id, 'typo', karan)).toThrow(/deleting/);
    dbStore.setAllowDeletingEntries(true, karan);
    expect(() => dbStore.deleteStockCount(row.id, 'typo', sandeep)).toThrow(/Director/);
    dbStore.deleteStockCount(row.id, 'typo', karan);
    expect(inHand(TYRE)).toBe(100);
    expect(dbStore.getStockCounts()).toEqual([]);
  });
});

describe('the server takes a stock count only while the switch is on', () => {
  const ctx = (on: boolean): DeleteContext => ({ deletingOn: false, rootCreators: new Map(), stockCountOn: on });
  const td = { id: 'u-td', name: 'TD', role: 'purchase_head', account_status: 'Approved', transport_department: true, may_issue_from_stock: true } as PublicUser;
  const plain = { id: 'u-ph', name: 'PH', role: 'purchase_head', account_status: 'Approved' } as PublicUser;
  const row = { id: 'HO-COUNT-1', item_category: 'Stock count', site_id: 'site-head-office', item_name: TYRE, adjustment_qty: -10, stock_group: 'T.D' };
  const write = { collection: 'siteprocure_stock', record: row };

  it('allows T.D with stock rights while on, refuses otherwise, and never lets one change', () => {
    expect(authorizeWrite(td, write, undefined, ctx(true)).ok).toBe(true);
    expect(authorizeWrite(td, write, undefined, ctx(false)).ok).toBe(false);
    expect(authorizeWrite(plain, write, undefined, ctx(true)).ok).toBe(false);
    expect(authorizeWrite(td, { ...write, record: { ...row, adjustment_qty: -20 } }, row, ctx(true)).ok).toBe(false);
  });
});
