import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage, writes } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const writes = new Map<string, number>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writes.set(k, (writes.get(k) ?? 0) + 1);
      store.set(k, String(v));
    },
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
  return { memoryStorage: store, writes };
});

import { dbStore } from '@/lib/db-store';
import { TD_STOCK_GROUP, headOfficeStock, type HeadOfficeItem } from '@/lib/head-office-stock';
import {
  belowZeroAt,
  currentStockRows,
  filterCounts,
  inStore,
  isLow,
  matchesSearch,
  newlyLow,
  passesFilter,
  stockListSheet,
} from '@/lib/stock-view';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import { dateKeyDaysFromToday, todayDateKey } from '@/lib/utils';
import type { GoodsReceiptNote, StockLedgerEntry, UserProfile } from '@/types';

/** The Stock page with T.D's 6,844 spare parts: one-go import, T.D's list, filters, search, minimum levels. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let sandeep: UserProfile;

beforeEach(() => {
  memoryStorage.clear();
  writes.clear();
  dbStore.resetToDefaults();
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
  sandeep = dbStore.getUsers().find((u) => u.id === sandeep.id)!;
});

const item = (over: Partial<HeadOfficeItem>): HeadOfficeItem => ({ key: 'x', nameKey: 'x', store: 'Main', item: 'X', unit: 'Nos', inHand: 0, movements: [], ...over });

describe('importing a file of thousands of items', () => {
  const bigFile = (n: number) => ['Item,Unit,Quantity,Rate', ...Array.from({ length: n }, (_, i) => `Spare part ${i + 1} PN ${100000 + i},Nos,${(i % 9) + 1},${i % 50 === 0 ? '' : 25}`)].join('\n');

  it('adds 7,000 rows in one go, saving the stock list once, under T.D', () => {
    const preview = dbStore.previewOpeningImport(bigFile(7000), dateKeyDaysFromToday(-5));
    expect(preview.added).toHaveLength(7000);
    writes.clear();
    const started = Date.now();
    const { saved, refused } = dbStore.importOpeningStock(preview.added, karan, { group: TD_STOCK_GROUP, fileName: 'td.csv' });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(refused).toEqual([]);
    expect(saved).toHaveLength(7000);
    expect(new Set(saved.map((r) => r.id)).size).toBe(7000);
    // One write of the stock list and one history line, not 7,000 of each
    const stockWrites = [...writes.entries()].filter(([k]) => /stock/i.test(k) && !/audit/i.test(k));
    expect(stockWrites.every(([, n]) => n === 1)).toBe(true);
    const audit = dbStore.getAuditLogs().filter((l) => l.action === 'OPENING_STOCK_SET');
    expect(audit).toHaveLength(1);
    expect(audit[0].comment).toMatch(/imported from td\.csv as T\.D: 7000 items .*and 6980 more/);
    const items = dbStore.getHeadOfficeStock();
    expect(items.filter((i) => i.td)).toHaveLength(7000);
    // Importing the same file again finds every row already entered, quickly
    const again = dbStore.previewOpeningImport(bigFile(7000), todayDateKey(), TD_STOCK_GROUP);
    expect(again.added).toHaveLength(0);
    expect(again.matches).toHaveLength(7000);
    expect(again.matches.every((m) => m.existingId)).toBe(true);
  });

  it('refuses a row already entered, and one twice in the same batch, as a hand entry would', () => {
    dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 6, date: todayDateKey() }, karan);
    const rows = [
      { line: 2, itemName: 'bolt', unit: 'PC', qty: 1, date: todayDateKey() },
      { line: 3, itemName: 'Nut', unit: 'pc', qty: 2, date: todayDateKey() },
      { line: 4, itemName: 'NUT ', unit: 'PC', qty: 2, date: todayDateKey() },
    ];
    const { saved, refused } = dbStore.importOpeningStock(rows, karan);
    expect(saved.map((r) => [r.item_name, r.unit])).toEqual([['Nut', 'PC']]);
    expect(refused.map((r) => r.row.line)).toEqual([2, 4]);
  });

  it('lets only whoever enters opening stock import it', () => {
    expect(() => dbStore.importOpeningStock([{ line: 2, itemName: 'Nut', unit: 'PC', qty: 2, date: todayDateKey() }], { name: 'Yogesh', role: 'purchaser' })).toThrow(
      /Only the Director/
    );
  });
});

describe("T.D's own list", () => {
  it('lists opening stock entered as T.D, and what T.D received at Transport Dept, under T.D; the rest under Head Office', () => {
    const sites = [{ id: 'site-head-office', code: 'HO', name: 'Head Office' }];
    const opening = (name: string, group?: string): StockLedgerEntry =>
      ({ id: `o-${name}`, site_id: 'site-head-office', item_category: 'Opening stock', item_name: name, unit: 'Nos', opening_stock: 2, updated_at: '2026-12-01', ...(group ? { stock_group: group } : {}) }) as StockLedgerEntry;
    const grn = { id: 'g1', po_id: 'p', po_number: 'PO-1', site_id: 'site-transport', item_name: 'Fan belt', qty_received: 3, unit: 'Nos', created_at: '2026-12-02T00:00:00Z' } as GoodsReceiptNote;
    const items = headOfficeStock({ sites, grns: [grn], pos: [], challans: [], stock: [opening('Brake liner', TD_STOCK_GROUP), opening('Cement')] });
    expect(items.filter((i) => inStore(i, 'td')).map((i) => i.item)).toEqual(['Brake liner', 'Fan belt']);
    expect(items.filter((i) => inStore(i, 'ho')).map((i) => i.item)).toEqual(['Cement']);
    expect(items.filter((i) => inStore(i, 'all'))).toHaveLength(3);
  });

  it('the Director moves items already entered onto T.D’s list; nobody else can', () => {
    const row = dbStore.addOpeningStock({ itemName: 'Brake liner', unit: 'Nos', qty: 4, date: todayDateKey(), group: TD_STOCK_GROUP }, karan);
    expect(() => dbStore.setOpeningGroup([row.id], TD_STOCK_GROUP, sandeep)).toThrow(/Only the Director/);
    dbStore.setOpeningGroup([row.id], '', karan);
    expect(dbStore.setOpeningGroup([row.id], TD_STOCK_GROUP, karan)).toBe(1);
    expect(dbStore.setOpeningGroup([row.id], TD_STOCK_GROUP, karan)).toBe(0);
    expect(dbStore.getHeadOfficeStock().find((i) => i.item === 'Brake liner')?.td).toBe(true);
    expect(dbStore.getOpeningStock().find((r) => r.id === row.id)).toMatchObject({ opening_stock: 4, stock_group: 'T.D' });
    dbStore.setOpeningGroup([row.id], '', karan);
    expect(dbStore.getOpeningStock().find((r) => r.id === row.id)?.stock_group).toBeUndefined();
  });
});

describe('search and quick filters', () => {
  it('matches every word typed, in any order, part numbers and spacing included', () => {
    const items = [item({ key: 'a', item: 'Oil Filter TATA 1613' }), item({ key: 'b', item: 'Cater piler braekliner PN 81008623' }), item({ key: 'c', item: 'Tyre 10.00-20' })];
    expect(currentStockRows(items, 'filter oil').map((i) => i.key)).toEqual(['a']);
    expect(currentStockRows(items, '81008623').map((i) => i.key)).toEqual(['b']);
    expect(currentStockRows(items, 'pn81008623').map((i) => i.key)).toEqual(['b']);
    expect(currentStockRows(items, 'tyre 10.00-20').map((i) => i.key)).toEqual(['c']);
    expect(currentStockRows(items, '  ').map((i) => i.key)).toEqual(['b', 'a', 'c']);
    expect(matchesSearch(item({ item: 'Grease' }), 'grease drum')).toBe(false);
  });

  it('picks out what is in hand, nil, low, went below 0, or has no rate', () => {
    const dipped = item({
      key: 'd',
      inHand: 2,
      movements: [
        { date: '2026-12-02T10:00:00Z', kind: 'out', qty: 3, ref: 'Challan 1', detail: '' },
        { date: '2026-12-03T10:00:00Z', kind: 'in', qty: 5, ref: 'GRN', detail: '' },
      ],
    });
    const items = [
      item({ key: 'a', inHand: 4, hasOpening: true, openingRate: 25 }),
      item({ key: 'n', inHand: 0, hasOpening: true }),
      item({ key: 'l', inHand: 2 }),
      dipped,
    ];
    const levels = { l: 2, a: 1 };
    expect(belowZeroAt(dipped)).toEqual({ date: '2026-12-02T10:00:00Z', lowest: -3 });
    expect(belowZeroAt(items[0])).toBeUndefined();
    expect(isLow(items[2], levels)).toBe(true);
    expect(isLow(items[0], levels)).toBe(false);
    expect(items.filter((i) => passesFilter(i, 'noRate', levels)).map((i) => i.key)).toEqual(['n']);
    expect(filterCounts(items, levels)).toEqual({ all: 4, inHand: 3, nil: 1, low: 1, belowZero: 1, noRate: 1 });
  });

  it('exports a Minimum and Low column once levels are set', () => {
    const sheet = stockListSheet([item({ key: 'l', item: 'Liner', inHand: 2 })], { levels: { l: 5 } });
    expect(sheet.rows[0]).toEqual(['Item', 'Unit', 'In hand', 'Minimum', 'Low', 'Last movement']);
    expect(sheet.rows[1].slice(0, 5)).toEqual(['Liner', 'Nos', 2, 5, 'Low']);
    expect(stockListSheet([item({ key: 'l', item: 'Liner', inHand: 2 })]).rows[0]).toEqual(['Item', 'Unit', 'In hand', 'Last movement']);
  });
});

describe('minimum levels and the low-stock notice', () => {
  it('only the Director sets a level; an issue taking the item to it tells the Director, once', () => {
    dbStore.addOpeningStock({ itemName: 'Brake liner', unit: 'Nos', qty: 6, date: dateKeyDaysFromToday(-2), group: TD_STOCK_GROUP }, karan);
    expect(() => dbStore.setStockMinLevel('Brake liner', 3, sandeep)).toThrow(/Only the Director/);
    dbStore.setStockMinLevel('brake  liner', 3, karan);
    expect(dbStore.stockMinLevels()).toEqual({ 'brake liner': 3 });

    const req = dbStore.createRequirement({
      site_id: 'site-odi',
      site_name: 'OD-01 Narbhangpur Odisha',
      item_category: '',
      categories: [],
      items: [{ id: 'l0', category: 'Spare Parts', item_name: 'Brake liner', quantity: 5, unit: 'Nos' }],
      input_mode: 'typed',
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(7),
      requested_by_id: 'user-engineer',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9826100099',
      status: 'Submitted',
      purchase_person_id: TD_PERSON_ID,
      purchase_person_name: TD_PERSON_NAME,
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }, 'user-karan');
    const issue = (qty: number) =>
      dbStore.issueFromStock(
        { requirementId: req.id, lines: [{ itemName: 'Brake liner', unit: 'Nos', qty }], vehicleNumber: 'CG-04-JB-8821', date: todayDateKey() },
        sandeep
      );
    const lowNotes = () => dbStore.getNotifications().filter((n) => n.type === 'STOCK_LOW');
    issue(2);
    expect(lowNotes()).toHaveLength(0);
    issue(1);
    expect(lowNotes().length).toBeGreaterThan(0);
    expect(lowNotes()[0]).toMatchObject({ title: 'Low stock: Brake liner' });
    expect(lowNotes()[0].message).toMatch(/Brake liner: 3 Nos in hand \(minimum 3\)/);
    // Already low: not told again with the next issue
    const told = lowNotes().length;
    issue(1);
    expect(lowNotes()).toHaveLength(told);
    // Taking the level off
    dbStore.setStockMinLevel('Brake liner', 0, karan);
    expect(dbStore.stockMinLevels()).toEqual({});
  });

  it('newlyLow names only items that were not low before', () => {
    const before = [item({ key: 'a', inHand: 5 }), item({ key: 'b', inHand: 1 })];
    const after = [item({ key: 'a', inHand: 2 }), item({ key: 'b', inHand: 0 })];
    expect(newlyLow(before, after, { a: 2, b: 2 }).map((i) => i.key)).toEqual(['a']);
  });
});
