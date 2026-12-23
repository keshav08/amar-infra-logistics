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
import { challanGroupProblem, challanParties, groupChallans, mergedChallanRefusals, nextMergedChallanNumber } from '@/lib/challan-group';
import { receivedFromShopBefore } from '@/lib/td-challan';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import type { Challan, PurchaseOrder } from '@/types';
import { REQUIRED_PHOTOS, createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Client 15 Dec, item 1: "combine the three POs into one challan". */
const entryFor = (po: PurchaseOrder, steel: number, cement: number, over: Partial<Challan> = {}): Omit<Challan, 'id' | 'created_at'> => ({
  challan_number: '',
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
    { id: 'cl-0', challan_id: '', po_line_id: 'steel', item_name: 'TMT Steel Fe550D', qty_received_shop: steel, qty_required_po: 10, qty_sent_site: steel, outstanding_qty: 0, stock_qty: 0 },
    { id: 'cl-1', challan_id: '', po_line_id: 'cement', item_name: 'OPC 53 Cement', qty_received_shop: cement, qty_required_po: 1000, qty_sent_site: cement, outstanding_qty: 0, stock_qty: 0 },
  ],
  attachments: {},
  created_by_id: 'user-pur-1',
  created_by_name: 'Purchaser',
  ...over,
});

let a: PurchaseOrder;
let b: PurchaseOrder;
let c: PurchaseOrder;
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  a = createTwoLinePO();
  b = createTwoLinePO();
  c = createTwoLinePO();
});

describe('one challan for several POs', () => {
  it('saves one record per PO with one number, vehicle and date, each PO moving as with its own challan', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 4, 0), entryFor(b, 0, 500), entryFor(c, 10, 1000)], 'Purchaser', 'purchaser');
    expect(saved).toHaveLength(3);
    expect(new Set(saved.map((s) => s.challan_number))).toEqual(new Set(['CHAL/M/' + new Date().getFullYear() + '-0001']));
    expect(new Set(saved.map((s) => s.challan_group_id)).size).toBe(1);
    expect(saved[0].group_po_numbers).toEqual([a.po_number, b.po_number, c.po_number]);
    expect(new Set(saved.flatMap((s) => s.lines.map((l) => l.id))).size).toBe(6);
    expect(dbStore.getPODeliveryMatrix(a.id).find((r) => r.lineId === 'steel')?.sent).toBe(4);
    expect(dbStore.getPODeliveryMatrix(b.id).find((r) => r.lineId === 'cement')?.sent).toBe(500);
    // One notice and one history line for the whole challan
    expect(dbStore.getAuditLogs().filter((l) => /Merged challan CHAL\/M\//.test(l.comment ?? ''))).toHaveLength(1);
    expect(groupChallans(dbStore.getChallans().filter((ch) => ch.challan_group_id))).toHaveLength(1);
    const next = dbStore.addChallanGroup([entryFor(a, 1, 0), entryFor(b, 1, 0)], 'Purchaser', 'purchaser');
    expect(next[0].challan_number).toMatch(/-0002$/);
  });

  it('saves nothing when one PO is refused', () => {
    expect(() => dbStore.addChallanGroup([entryFor(a, 4, 0), entryFor(b, 11, 0)], 'Purchaser', 'purchaser')).toThrow(new RegExp(b.po_number));
    expect(dbStore.getChallans().filter((ch) => ch.challan_group_id)).toHaveLength(0);
  });

  it('refuses different sites, one PO twice, or a single PO', () => {
    expect(challanGroupProblem([entryFor(a, 1, 0)])).toMatch(/at least two/);
    expect(challanGroupProblem([entryFor(a, 1, 0), entryFor(b, 1, 0, { site_to_id: 'other' })])).toMatch(/different sites/);
    expect(challanGroupProblem([entryFor(a, 1, 0), entryFor(a, 1, 0)])).toMatch(/only once/);
    expect(nextMergedChallanNumber(['CHAL/M/2026-0009', 'CHAL/0143/1'], '2026')).toBe('CHAL/M/2026-0010');
  });

  it('the site receives it once, and each PO gets its own receipt and payment task', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 10, 0), entryFor(b, 0, 1000)], 'Purchaser', 'purchaser');
    const groupId = saved[0].challan_group_id!;
    const lines = saved.flatMap((s) => s.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site })));
    const { challans, grns } = dbStore.receiveChallanGroup(groupId, {
      lines,
      attachments: REQUIRED_PHOTOS,
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    expect(challans.map((ch) => ch.status)).toEqual(['Received', 'Received']);
    expect(grns.filter((g) => g.qty_received > 0).map((g) => g.po_id).sort()).toEqual([a.id, b.id].sort());
    expect(dbStore.getPayments().filter((p) => p.po_id === a.id || p.po_id === b.id).length).toBeGreaterThanOrEqual(2);
  });

  it('a short line without a remark refuses the whole receipt', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 10, 0), entryFor(b, 0, 1000)], 'Purchaser', 'purchaser');
    const lines = saved.flatMap((s, n) => s.lines.map((l) => ({ line_id: l.id, qty_received: n === 1 ? l.qty_sent_site - (l.qty_sent_site > 0 ? 1 : 0) : l.qty_sent_site })));
    expect(() =>
      dbStore.receiveChallanGroup(saved[0].challan_group_id!, { lines, attachments: REQUIRED_PHOTOS, receivedById: 'user-se-1', receivedByName: 'Raju Goyal' })
    ).toThrow();
    expect(dbStore.getChallans().filter((ch) => ch.challan_group_id).every((ch) => ch.status === 'Dispatched')).toBe(true);
  });

  it('the site rejects it whole', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 10, 0), entryFor(b, 0, 1000)], 'Purchaser', 'purchaser');
    dbStore.rejectChallanGroup(saved[0].challan_group_id!, { reason: 'Wrong grade', rejectedById: 'user-se-1', rejectedByName: 'Raju Goyal' });
    expect(dbStore.getChallanGroup(saved[0]).map((ch) => ch.status)).toEqual(['Rejected', 'Rejected']);
    expect(dbStore.getPODeliveryMatrix(a.id).find((r) => r.lineId === 'steel')?.sent).toBe(0);
  });

  it('deleting it deletes every PO’s record', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 10, 0), entryFor(b, 0, 1000)], 'Purchaser', 'purchaser');
    dbStore.setAllowDeletingEntries(true, { name: 'Karan', role: 'director' });
    dbStore.deleteEntry('challan', saved[1].id, 'wrong vehicle', { id: 'user-karan', name: 'Karan', role: 'director' });
    expect(dbStore.getChallans().filter((ch) => ch.challan_group_id)).toHaveLength(0);
  });

  it('prints one PDF with each PO’s lines, and the server refuses records that disagree', () => {
    const saved = dbStore.addChallanGroup([entryFor(a, 10, 0), entryFor(b, 0, 1000)], 'Purchaser', 'purchaser');
    const doc = generateDeliveryChallanPDF(saved[0], a, saved.map((s, i) => ({ challan: s, po: [a, b][i] })));
    expect(doc.getNumberOfPages()).toBe(1);
    expect(mergedChallanRefusals(saved).size).toBe(0);
    expect(mergedChallanRefusals([saved[0], { ...saved[1], vehicle_number: 'CG04AB1234' }]).size).toBe(2);
  });

  it('keeps each line’s requirement, and what earlier challans took from the shop counts in its stock', () => {
    const withRequirement = entryFor(a, 4, 0);
    withRequirement.lines[0].qty_requirement = 5;
    const saved = dbStore.addChallanGroup([withRequirement, entryFor(b, 0, 500)], 'Purchaser', 'purchaser');
    expect(saved[0].lines[0].qty_requirement).toBe(5);
    const steel = { po_line_id: 'steel', item_name: 'TMT Steel Fe550D' };
    expect(receivedFromShopBefore(dbStore.getChallans(), a.id, steel)).toBe(4);
    expect(receivedFromShopBefore(dbStore.getChallans(), b.id, steel)).toBe(0);
    dbStore.rejectChallanGroup(saved[0].challan_group_id!, { reason: 'Wrong grade', rejectedById: 'user-se-1', rejectedByName: 'Raju Goyal' });
    expect(receivedFromShopBefore(dbStore.getChallans(), a.id, steel)).toBe(0);
  });

  it('POs of different parties go on one challan (Sunny, 22 Dec): one receipt at site, and each party keeps its own payment', () => {
    const other = dbStore.getVendors().find((v) => v.id !== a.vendor_id)!;
    const poOf = dbStore.getPOs().find((p) => p.id === b.id)!;
    Object.assign(poOf, { vendor_id: other.id, vendor_name: other.name });
    const party = { vendor_id: other.id, vendor_name: other.name, site_from_name: other.name };
    const saved = dbStore.addChallanGroup([entryFor(a, 10, 0), entryFor(b, 0, 1000, party)], 'Purchaser', 'purchaser');
    expect(new Set(saved.map((s) => s.challan_number)).size).toBe(1);
    expect(challanParties(saved)).toEqual([a.vendor_name, other.name]);
    expect(mergedChallanRefusals(saved).size).toBe(0);
    expect(mergedChallanRefusals([saved[0], { ...saved[1], site_to_id: 'other' }]).size).toBe(2);

    const pdf = generateDeliveryChallanPDF(saved[0], a, saved.map((s, i) => ({ challan: s, po: [a, poOf][i] }))).output();
    // Each PO by its number, no party named (Karan, 23 Dec)
    expect(pdf).toContain(a.po_number);
    expect(pdf).toContain(b.po_number);
    for (const name of [a.vendor_name, other.name, '2 parties']) expect(pdf).not.toContain(name);

    dbStore.receiveChallanGroup(saved[0].challan_group_id!, {
      lines: saved.flatMap((s) => s.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site }))),
      attachments: REQUIRED_PHOTOS,
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    const vendorsPaid = (poId: string) => [...new Set(dbStore.getPayments().filter((p) => p.po_id === poId).map((p) => p.vendor_id))];
    expect(vendorsPaid(a.id)).toEqual([a.vendor_id]);
    expect(vendorsPaid(b.id)).toEqual([other.id]);
  });
});
