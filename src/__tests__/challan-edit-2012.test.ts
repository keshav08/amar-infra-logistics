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
import { applyChallanEdit, challanSource, changesLockedChallanFields, changeSummary } from '@/lib/challan-edit';
import { authorizeWrite } from '@/lib/server/access-policy';
import { checkTally, poEndToEnd } from '@/lib/po-check';
import type { PublicUser } from '@/lib/server/login';
import type { Challan, PurchaseOrder } from '@/types';
import { REQUIRED_PHOTOS, createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Sunny, 20 Dec: change a challan (also one of several POs) only with the Director's approval. */
const DIRECTOR = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const PURCHASER = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };

const entryFor = (po: PurchaseOrder, steel: number, cement: number): Omit<Challan, 'id' | 'created_at'> => ({
  challan_number: `CHAL/${po.po_number}/1`,
  po_id: po.id,
  po_number: po.po_number,
  requirement_id: po.requirement_id,
  vendor_id: po.vendor_id,
  vendor_name: po.vendor_name,
  site_from_id: 'shop-vendor',
  site_from_name: po.vendor_name,
  site_to_id: po.site_id,
  site_to_name: po.site_name,
  date: '2026-12-15',
  vehicle_number: 'CG07LY4441',
  actual_qty: steel + cement,
  lines: [
    { id: 'cl-0', challan_id: '', po_line_id: 'steel', item_name: 'TMT Steel Fe550D', qty_received_shop: steel, qty_required_po: 10, qty_sent_site: steel, outstanding_qty: 10 - steel, stock_qty: 0 },
    { id: 'cl-1', challan_id: '', po_line_id: 'cement', item_name: 'OPC 53 Cement', qty_received_shop: cement, qty_required_po: 1000, qty_sent_site: cement, outstanding_qty: 1000 - cement, stock_qty: 0 },
  ],
  attachments: {},
  created_by_id: PURCHASER.id,
  created_by_name: PURCHASER.name,
});

let a: PurchaseOrder;
let b: PurchaseOrder;
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  a = createTwoLinePO();
  b = createTwoLinePO();
});

describe('changing a challan', () => {
  it('a purchaser’s change waits for the Director, who is told; nothing moves until approved', () => {
    const ch = dbStore.addChallan(entryFor(a, 4, 0), PURCHASER.name, PURCHASER.role);
    const steel = ch.lines[0].id;
    const res = dbStore.requestChallanEdit(ch.id, { vehicle_number: 'cg04ab1234', lines: [{ line_id: steel, qty_sent_site: 6 }] }, 'Wrong truck and quantity', PURCHASER);
    expect(res.applied).toBe(false);
    const held = dbStore.getChallanById(ch.id)!;
    expect(held.pending_edit?.summary).toMatch(/Vehicle CG07LY4441 → CG-04-AB-1234/);
    expect(held.pending_edit?.summary).toMatch(/TMT Steel Fe550D 4 → 6/);
    expect(held.vehicle_number).toBe('CG07LY4441');
    expect(dbStore.getPODeliveryMatrix(a.id).find((r) => r.lineId === 'steel')?.sent).toBe(4);
    expect(dbStore.getPendingChallanEdits().map((c) => c.id)).toEqual([ch.id]);
    expect(dbStore.getNotifications().some((n) => n.type === 'CHALLAN_EDIT_REQUESTED' && n.targetRoles?.includes('director'))).toBe(true);
    // A second request waits for the first
    expect(() => dbStore.requestChallanEdit(ch.id, { remarks: 'x' }, 'again', PURCHASER)).toThrow(/already waiting/);
    // Only the Director decides
    expect(() => dbStore.decideChallanEdit(ch.id, true, PURCHASER)).toThrow(/Only the Director/);

    dbStore.decideChallanEdit(ch.id, true, DIRECTOR);
    const done = dbStore.getChallanById(ch.id)!;
    expect(done.vehicle_number).toBe('CG-04-AB-1234');
    expect(done.lines[0]).toMatchObject({ qty_sent_site: 6, qty_received_shop: 6, outstanding_qty: 4 });
    expect(done.actual_qty).toBe(6);
    expect(done.pending_edit).toBeUndefined();
    expect(done.edit_history?.[0]).toMatchObject({ decision: 'Approved', decided_by_name: 'Karan', requested_by_name: 'Purchaser' });
    expect(dbStore.getPODeliveryMatrix(a.id).find((r) => r.lineId === 'steel')?.sent).toBe(6);
    expect(dbStore.getNotifications().some((n) => n.type === 'CHALLAN_EDIT_DECIDED' && n.targetUserIds?.includes(PURCHASER.id))).toBe(true);
  });

  it('the Director’s own change is made at once; a refused one leaves the challan as it was', () => {
    const ch = dbStore.addChallan(entryFor(a, 4, 0), PURCHASER.name, PURCHASER.role);
    expect(dbStore.requestChallanEdit(ch.id, { date: '2026-12-16' }, 'Typed the wrong day', DIRECTOR).applied).toBe(true);
    expect(dbStore.getChallanById(ch.id)!.date).toBe('2026-12-16');

    dbStore.requestChallanEdit(ch.id, { remarks: 'new' }, 'r', PURCHASER);
    dbStore.decideChallanEdit(ch.id, false, DIRECTOR, 'Keep it');
    const after = dbStore.getChallanById(ch.id)!;
    expect(after.remarks).not.toBe('new');
    expect(after.edit_history?.map((h) => h.decision)).toEqual(['Approved', 'Refused']);
  });

  it('refuses more than the PO has left, a received challan, an empty change and no reason', () => {
    const ch = dbStore.addChallan(entryFor(a, 4, 0), PURCHASER.name, PURCHASER.role);
    expect(() => dbStore.requestChallanEdit(ch.id, { lines: [{ line_id: ch.lines[0].id, qty_sent_site: 11 }] }, 'r', PURCHASER)).toThrow(/only 10 MT left/);
    expect(() => dbStore.requestChallanEdit(ch.id, { vehicle_number: 'CG07LY4441' }, 'r', PURCHASER)).toThrow(/Nothing was changed/);
    expect(() => dbStore.requestChallanEdit(ch.id, { remarks: 'x' }, '  ', PURCHASER)).toThrow(/why/);
    dbStore.receiveChallan(ch.id, {
      lines: ch.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site })),
      attachments: REQUIRED_PHOTOS,
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    expect(() => dbStore.requestChallanEdit(ch.id, { remarks: 'x' }, 'r', DIRECTOR)).toThrow(/received/);
  });

  it('a merged challan changes as one: a PO taken off goes, the rest name each other, history stays on the first', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 4, 0), entryFor(b, 0, 500)], PURCHASER.name, PURCHASER.role);
    const [first, second] = saved;
    dbStore.requestChallanEdit(second.id, { remove_challan_ids: [second.id], lines: [{ line_id: first.lines[0].id, qty_sent_site: 5 }] }, 'B goes tomorrow', PURCHASER);
    // The request sits on the first PO's record, whichever record was asked from
    expect(dbStore.getChallanById(first.id)!.pending_edit?.summary).toMatch(new RegExp(`Take ${b.po_number} off`));
    dbStore.decideChallanEdit(second.id, true, DIRECTOR);
    expect(dbStore.getChallans().some((c) => c.id === second.id)).toBe(false);
    const left = dbStore.getChallanById(first.id)!;
    expect(left.challan_group_id).toBeUndefined();
    expect(left.lines[0].qty_sent_site).toBe(5);
    expect(left.edit_history).toHaveLength(1);
    expect(dbStore.getPODeliveryMatrix(b.id).find((r) => r.lineId === 'cement')?.sent).toBe(0);
  });

  it('cancelling the whole challan, approved, takes it off even while deleting is off', () => {
    const ch = dbStore.addChallan(entryFor(a, 4, 0), PURCHASER.name, PURCHASER.role);
    expect(dbStore.isDeletingOn()).toBe(false);
    dbStore.requestChallanEdit(ch.id, { remove_challan_ids: [ch.id] }, 'Vendor did not send', PURCHASER);
    expect(dbStore.getChallanById(ch.id)!.pending_edit?.summary).toMatch(/Cancel the challan/);
    expect(dbStore.decideChallanEdit(ch.id, true, DIRECTOR)).toEqual([]);
    expect(dbStore.getChallans().some((c) => c.id === ch.id)).toBe(false);
    expect(dbStore.getPODeliveryMatrix(a.id).find((r) => r.lineId === 'steel')?.sent).toBe(0);
  });
});

describe('the pieces', () => {
  const base = entryFor({ id: 'p', po_number: 'PO-1', vendor_id: 'v', vendor_name: 'V', site_id: 's', site_name: 'S', requirement_id: 'r' } as PurchaseOrder, 4, 0);
  const one = { ...base, id: 'c1', created_at: '' } as Challan;

  it('works out the change and says it in words', () => {
    const { kept } = applyChallanEdit([one], { lines: [{ line_id: 'cl-0', qty_sent_site: 3 }] });
    expect(kept[0].lines[0]).toMatchObject({ qty_sent_site: 3, outstanding_qty: 7 });
    expect(changeSummary([one], { vehicle_number: 'X', remarks: 'r' })).toBe('Vehicle CG07LY4441 → X; Remarks changed');
  });

  it('tells a store challan from a vendor’s', () => {
    expect(challanSource(one, new Set(['site-ho']))).toBe('vendor');
    expect(challanSource({ ...one, stock_issue: true }, new Set())).toBe('store');
    expect(challanSource({ ...one, site_from_id: 'site-ho' }, new Set(['site-ho']))).toBe('store');
  });

  it('the server lets the purchase team receive or ask, and refuses them changing the dispatch', () => {
    const rec = one as unknown as Record<string, unknown>;
    const user = { id: 'user-pur-1', name: 'P', phone: '9', role: 'purchaser' } as PublicUser;
    const director = { id: 'd', name: 'K', phone: '8', role: 'director' } as PublicUser;
    const write = (u: PublicUser, record: Record<string, unknown>) => authorizeWrite(u, { collection: 'siteprocure_challans', record }, rec);
    expect(changesLockedChallanFields(rec, { ...rec, pending_edit: { id: 'x' } })).toBe(false);
    expect(write(user, { ...rec, pending_edit: { id: 'x' } }).ok).toBe(true);
    expect(write(user, { ...rec, status: 'Received', lines: one.lines.map((l) => ({ ...l, qty_received_site: l.qty_sent_site })) }).ok).toBe(true);
    expect(write(user, { ...rec, vehicle_number: 'NEW' }).ok).toBe(false);
    expect(write(user, { ...rec, lines: one.lines.map((l) => ({ ...l, qty_sent_site: 9 })) }).ok).toBe(false);
    expect(write(director, { ...rec, vehicle_number: 'NEW' }).ok).toBe(true);
    // A cancel by an approved change: the Director's, on a challan still on its way, without the delete switch
    const cancel = { ...rec, status: 'Dispatched', deleted_at: 'now', cancelled_by_edit: true, delete_root: { kind: 'challan', id: 'c1' } };
    expect(authorizeWrite(director, { collection: 'siteprocure_challans', record: cancel }, { ...rec, status: 'Dispatched' }).ok).toBe(true);
    expect(authorizeWrite(user, { collection: 'siteprocure_challans', record: cancel }, { ...rec, status: 'Dispatched' }).ok).toBe(false);
  });
});

describe('checking a PO end to end', () => {
  const data = () => ({
    challans: dbStore.getChallans(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    returns: dbStore.getPurchaseReturns(),
  });

  it('follows the PO through its challan and receipt, flagging what is left', () => {
    const ch = dbStore.addChallan(entryFor(a, 4, 0), PURCHASER.name, PURCHASER.role);
    let view = poEndToEnd(dbStore.getPOById(a.id)!, data());
    expect(view.lines.find((l) => l.lineId === 'steel')).toMatchObject({ ordered: 10, sent: 4, inTransit: 4, received: 0 });
    expect(view.checks.find((c) => c.label === 'Received at site')?.status).toBe('warn');
    expect(view.checks.find((c) => c.label === 'Sent within the PO')?.status).toBe('ok');

    dbStore.requestChallanEdit(ch.id, { remarks: 'x' }, 'r', PURCHASER);
    view = poEndToEnd(dbStore.getPOById(a.id)!, data());
    expect(view.checks.find((c) => c.label === 'Challan change waiting')?.status).toBe('warn');
    dbStore.withdrawChallanEdit(ch.id, PURCHASER);

    dbStore.receiveChallan(ch.id, {
      lines: ch.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site })),
      attachments: REQUIRED_PHOTOS,
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    view = poEndToEnd(dbStore.getPOById(a.id)!, data());
    expect(view.grns.length).toBeGreaterThan(0);
    expect(view.checks.find((c) => c.label === 'Received at site')?.status).toBe('ok');
    expect(view.checks.find((c) => c.label === 'Received against the PO')?.status).toBe('warn');
    expect(view.checks.find((c) => c.label === 'Invoice uploaded')?.status).toBe('warn');
    expect(checkTally(view.checks).fail).toBe(0);
  });
});
