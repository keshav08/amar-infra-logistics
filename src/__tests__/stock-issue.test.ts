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
import { stockItemKey } from '@/lib/head-office-stock';
import { stillToFind, stockPickList } from '@/lib/stock-issue';
import { authorizeWrite, filterForRead } from '@/lib/server/access-policy';
import { stockRefusals } from '@/lib/server/stock-check';
import type { PublicUser } from '@/lib/server/login';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import type { Challan, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/**
 * T.D issues a requirement from Head Office stock (T.D note, case 1): a challan from Head Office with no PO, stock
 * falls on save, the site receives it with a GRN, and nothing goes to Payments, Creditors or the invoice list.
 */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const PHOTO = 'data:image/jpeg;base64,AAA';
const PHOTOS = { site_slip: PHOTO, bill: PHOTO, vehicle_photo_front: PHOTO };
let sandeep: UserProfile;
let yogesh: UserProfile;

function raise(items: { name: string; qty: number; unit?: string }[] = [{ name: 'Tyre 10.00-20', qty: 4 }]): SiteRequirement {
  const req = dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: '',
    categories: [],
    items: items.map((it, i) => ({ id: `l${i}`, category: 'Spare Parts', item_name: it.name, quantity: it.qty, unit: it.unit ?? 'Nos' })),
    input_mode: items.length ? 'typed' : 'photo',
    ...(items.length ? {} : { media_url: PHOTO }),
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
    purchase_person_id: TD_PERSON_ID,
    purchase_person_name: TD_PERSON_NAME,
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
  return dbStore.getRequirementById(req.id)!;
}

const issue = (req: SiteRequirement, lines: { itemName: string; unit?: string; qty: number }[], over: Partial<Parameters<typeof dbStore.issueFromStock>[0]> = {}, by: Pick<UserProfile, 'id' | 'name' | 'role'> = sandeep) =>
  dbStore.issueFromStock(
    { requirementId: req.id, lines: lines.map((l) => ({ unit: 'Nos', ...l })), vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0), ...over },
    by
  );

const inHand = (name: string) => dbStore.getHeadOfficeStock().find((i) => i.nameKey === stockItemKey(name))?.inHand ?? 0;
/** Receives a stock challan; a line short of what was sent says the rest will come (client 11 Dec, item 10b). */
const receive = (challan: Challan, qty: number[]) =>
  dbStore.receiveChallan(challan.id, {
    lines: challan.lines.map((l, i) => ({ line_id: l.id, qty_received: qty[i], ...(qty[i] < l.qty_sent_site ? { short_choice: 'more_to_come' as const } : {}) })),
    ...(challan.lines.some((l, i) => qty[i] < l.qty_sent_site) ? { remarks: 'One tyre stayed on the truck' } : {}),
    attachments: PHOTOS,
    receivedById: 'user-engineer',
    receivedByName: 'Ramesh Mohanty',
  });

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
  sandeep = dbStore.getUsers().find((u) => u.id === sandeep.id)!;
  dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-3), group: 'T.D' }, karan);
});

describe('issuing from Head Office stock', () => {
  it('is for T.D accounts allowed to, and the Director, never another Purchase Head', () => {
    const req = raise();
    expect(() => issue(req, [{ itemName: 'Tyre 10.00-20', qty: 1 }], {}, yogesh)).toThrow(/Transport Department/);
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: false }], karan);
    expect(() => issue(req, [{ itemName: 'Tyre 10.00-20', qty: 1 }])).toThrow(/Transport Department/);
    expect(issue(req, [{ itemName: 'Tyre 10.00-20', qty: 1 }], {}, karan).challan_number).toMatch(/^CHAL\/HO\//);
  });

  it('moves quantities only: no charge question, no rate on a line (client 11 Dec, item 2.1)', () => {
    const challan = issue(raise(), [{ itemName: 'Tyre 10.00-20', qty: 1 }]);
    expect(challan.charge_to_site).toBeUndefined();
    expect(challan.lines[0].rate).toBeUndefined();
    expect(dbStore.getAuditLogs().find((a) => a.action === 'ISSUED_FROM_STOCK')?.comment).toMatch(/Quantity only\.$/);
  });

  it('never sends more than is in hand, saying how much is', () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 12 }]);
    expect(() => issue(req, [{ itemName: 'tyre 10.00 - 20', qty: 11 }])).toThrow('Only 10 Nos of tyre 10.00 - 20 in hand at Head Office: this sends 11.');
    expect(() => issue(req, [{ itemName: 'Diesel filter', qty: 1 }])).toThrow(/not in hand at Head Office/);
  });

  it('makes a challan from Head Office with no PO, lowers stock and closes the requirement once all is sent', () => {
    const req = raise();
    expect(dbStore.awaitsOrder(req)).toBe(true);
    const challan = issue(req, [{ itemName: 'TYRE 10.00-20', qty: 4 }]);
    expect(challan).toMatchObject({
      po_id: '',
      po_number: 'From stock',
      site_from_name: 'Head Office (H.O.)',
      site_to_id: 'site-odi',
      requirement_id: req.id,
      stock_issue: true,
      issued_by_department: 'Transport Department',
      created_by_name: 'Sandeep',
    });
    // "Tyre 10.00-20" typed three ways is one item
    expect(inHand('Tyre 10.00-20')).toBe(6);
    expect(dbStore.getServing(dbStore.getRequirementById(req.id)!)).toMatchObject({
      complete: true,
      completeBy: 'covered',
      lines: [expect.objectContaining({ asked: 4, fromStock: 4, ordered: 0, left: 0 })],
    });
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(req.id)!)).toBe(false);
    expect(() => issue(dbStore.getRequirementById(req.id)!, [{ itemName: 'Tyre 10.00-20', qty: 1 }])).toThrow(/served in full/);
    const out = dbStore.getHeadOfficeStock()[0].movements.at(-1)!;
    expect(out).toMatchObject({ kind: 'out', qty: 4, detail: 'to OD-01 Narbhangpur Odisha, issued by Transport Department (Sandeep)' });
  });

  it('is received at site with a GRN, and nothing goes to Payments, Creditors or the invoice list', () => {
    const req = raise();
    const challan = issue(req, [{ itemName: 'Tyre 10.00-20', qty: 4 }]);
    const payments = dbStore.getPayments().length;
    const { grns } = receive(challan, [4]);
    expect(grns[0]).toMatchObject({ po_id: 'FROM-STOCK', po_number: 'From stock', unit: 'Nos', qty_received: 4, site_id: 'site-odi' });
    expect(dbStore.getPayments()).toHaveLength(payments);
    expect(dbStore.getNotifications().some((n) => n.type === 'INVOICE_DUE' && n.message.includes(challan.challan_number))).toBe(false);
  });

  it('takes back what the site rejected or did not get', () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 8 }]);
    const first = issue(req, [{ itemName: 'Tyre 10.00-20', qty: 4 }]);
    receive(first, [3]);
    expect(inHand('Tyre 10.00-20')).toBe(7);
    const second = issue(dbStore.getRequirementById(req.id)!, [{ itemName: 'Tyre 10.00-20', qty: 2 }]);
    expect(inHand('Tyre 10.00-20')).toBe(5);
    dbStore.rejectChallan(second.id, { reason: 'Wrong size', rejectedById: 'user-engineer', rejectedByName: 'Ramesh Mohanty' });
    expect(inHand('Tyre 10.00-20')).toBe(7);
    const kinds = dbStore.getHeadOfficeStock()[0].movements.map((m) => `${m.kind} ${m.qty}`);
    expect(kinds).toEqual(['opening 10', 'out 4', 'returned 1', 'out 2', 'returned 2']);
    // 3 of 8 reached the site: still open
    expect(dbStore.getServing(dbStore.getRequirementById(req.id)!).lines[0]).toMatchObject({ fromStock: 3, left: 5 });
  });

  it('a delete puts the stock back and reopens the requirement', () => {
    const req = raise();
    const challan = issue(req, [{ itemName: 'Tyre 10.00-20', qty: 4 }]);
    receive(challan, [3]);
    dbStore.setAllowDeletingEntries(true, karan);
    dbStore.deleteEntry('challan', challan.id, 'Entered twice', karan);
    expect(inHand('Tyre 10.00-20')).toBe(10);
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(req.id)!)).toBe(true);
  });

  it('closes a requirement with no typed lines when the issuer says all of it was sent', () => {
    const photo = raise([]);
    issue(photo, [{ itemName: 'Tyre 10.00-20', qty: 2 }], { sendsAll: false });
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(photo.id)!)).toBe(true);
    issue(dbStore.getRequirementById(photo.id)!, [{ itemName: 'Tyre 10.00-20', qty: 1 }], { sendsAll: true });
    expect(dbStore.getServing(dbStore.getRequirementById(photo.id)!)).toMatchObject({ complete: true, completeBy: 'all-sent' });
  });
});


describe('the server', () => {
  const challanFromHO = { id: 'CHAL-1', site_from_id: 'site-head-office', site_from_name: 'Head Office (H.O.)', vendor_id: 'head-office-stock', site_to_id: 'site-odi', lines: [] };

  it('refuses a challan out of Head Office stock from anyone the Director has not allowed', () => {
    const write = (u: Partial<UserProfile>) => authorizeWrite(u as PublicUser, { collection: 'siteprocure_challans', record: challanFromHO }, undefined).ok;
    expect(write({ id: 'h', role: 'purchase_head' })).toBe(false);
    expect(write({ id: 'h', role: 'purchase_head', transport_department: true })).toBe(false);
    expect(write({ id: 'h', role: 'purchase_head', transport_department: true, may_issue_from_stock: true })).toBe(true);
    expect(write({ id: 'd', role: 'director' })).toBe(true);
    // A PO challan from a vendor is untouched
    expect(authorizeWrite({ id: 'h', role: 'purchase_head' } as PublicUser, { collection: 'siteprocure_challans', record: { ...challanFromHO, site_from_id: 'shop-vendor', site_from_name: 'BAJAJ TRADING', vendor_id: 'v1' } }, undefined).ok).toBe(true);
  });

  it('refuses what would send more than the stored records hold, saying what is in hand', () => {
    const records = {
      sites: [],
      grns: [],
      pos: [],
      challans: [],
      stock: [{ id: 'o', site_id: 'site-head-office', item_category: 'Opening stock', item_name: 'Bolt', unit: 'PC', opening_stock: 5, updated_at: '2026-12-01' }],
    } as unknown as Parameters<typeof stockRefusals>[0];
    const ch = (id: string, qty: number) => ({ ...challanFromHO, id, lines: [{ item_name: 'bolt', qty_sent_site: qty }] }) as unknown as Challan;
    const refusals = stockRefusals(records, [ch('A', 3), ch('B', 3), ch('C', 2)]);
    expect([...refusals.entries()]).toEqual([['B', 'Only 2 PC of bolt in hand at Head Office: this sends 3.']]);
  });

  it('sends a Site Engineer no Head Office stock rows', () => {
    const engineer = { id: 'e', role: 'site_engineer', assigned_site_ids: ['site-odi', 'site-head-office'] } as PublicUser;
    const rows = [
      { collection: 'siteprocure_stock', payload: { id: 'o', site_id: 'site-head-office', item_category: 'Opening stock' } },
      { collection: 'siteprocure_stock', payload: { id: 's', site_id: 'site-odi', item_category: 'Cement' } },
    ];
    expect((filterForRead(engineer, rows).siteprocure_stock ?? []).map((r) => r.id)).toEqual(['s']);
  });
});

describe('the bigger Issue from stock (client 11 Dec, items 2.2 and 2.3)', () => {
  const stock = [
    { key: 'tyre', item: 'QA Tyre 1112', inHand: 22 },
    { key: 'bolt', item: 'Bolt M16', inHand: 120 },
    { key: 'tube', item: 'QA Tube 1112', inHand: 0.75 },
    { key: 'oil', item: 'hydraulic oil', inHand: 40 },
    { key: 'none', item: 'Grease', inHand: 0 },
  ];

  it('lists every item in hand A to Z, leaves out what is on the challan, and narrows by the search', () => {
    expect(stockPickList(stock, [], '').map((i) => i.item)).toEqual(['Bolt M16', 'hydraulic oil', 'QA Tube 1112', 'QA Tyre 1112']);
    expect(stockPickList(stock, ['tyre'], '').map((i) => i.key)).toEqual(['bolt', 'oil', 'tube']);
    expect(stockPickList(stock, [], ' qa t').map((i) => i.key)).toEqual(['tube', 'tyre']);
    expect(stockPickList(stock, [], 'grease')).toEqual([]);
  });

  it('says what is still to find after a challan, for "Raise PO for the rest"', () => {
    // His case 3: asked 50 of each, sent 5 tyre and 0.75 tube
    const lines = [
      { item: 'QA Tyre 1112', unit: 'Nos', left: 45 },
      { item: 'QA Tube 1112', unit: 'Nos', left: 49.25 },
      { item: 'Bolt M16', unit: 'PC', left: 0 },
    ];
    expect(stillToFind(lines)).toBe('45 Nos QA Tyre 1112 and 49.25 Nos QA Tube 1112');
    expect(stillToFind(lines.slice(0, 1))).toBe('45 Nos QA Tyre 1112');
    expect(stillToFind([...lines, { item: 'Grease', unit: 'Kg', left: 2 }])).toBe('45 Nos QA Tyre 1112, 49.25 Nos QA Tube 1112 and 2 Kg Grease');
    expect(stillToFind([{ item: 'Bolt M16', unit: 'PC', left: 0 }])).toBe('');
  });

  it('after a challan that leaves some still wanted, the requirement is open and Issue PO asks only for the rest', () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 12 }]);
    issue(req, [{ itemName: 'Tyre 10.00-20', qty: 10 }]);
    const after = dbStore.getServing(dbStore.getRequirementById(req.id)!);
    expect(after.complete).toBe(false);
    expect(stillToFind(after.lines)).toBe('2 Nos Tyre 10.00-20');
  });
});
