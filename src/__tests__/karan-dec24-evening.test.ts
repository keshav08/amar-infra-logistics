import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { challanGroupProblem, mergedChallanRefusals, refusalsForGroup } from '@/lib/challan-group';
import { defaultChallanLines, leftToTake, poDeliveryMatrix } from '@/lib/finance';
import { fillSameAsPO, sameAsPOPairs } from '@/components/challan/SameAsPO';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import { dateKeyDaysFromToday } from '@/lib/utils';
import type { Challan, PurchaseOrder } from '@/types';
import { REQUIRED_PHOTOS, createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Karan's two voice notes and video of 24 Dec, 6:36 to 6:59 PM. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };

describe('"Same as PO" after a part delivery: goods taken earlier are not taken again', () => {
  // The PO in the video: 30 cones ordered, all 30 taken from the shop, 9 sent
  const po = { id: 'po', items: [{ id: 'cone', item_name: 'Safety PVC Cone', quantity: 30, unit: 'Nos' }] } as unknown as PurchaseOrder;
  const first = [{ po_id: 'po', status: 'Dispatched', lines: [{ po_line_id: 'cone', item_name: 'Safety PVC Cone', qty_received_shop: 30, qty_sent_site: 9 }] }] as unknown as Challan[];

  it('sends the 21 left and takes none from the shop, so nothing is left in stock', () => {
    const [line] = defaultChallanLines(po, poDeliveryMatrix(po, first, []), () => 30);
    expect(line).toMatchObject({ qty_received_shop: 0, qty_sent_site: 21 });
    const filled = fillSameAsPO({ qty_required_po: 30, qty_received_shop: 0, qty_sent_site: 0 }, 21, true, 0);
    expect(filled).toMatchObject({ qty_received_shop: 0, qty_sent_site: 21 });
    expect(sameAsPOPairs(filled, 30, 21, 0).every((p) => p.value === p.target)).toBe(true);
  });

  it('takes only what stock does not cover, and all of it when nothing is in stock', () => {
    expect(leftToTake(21, 15, 9)).toBe(15);
    expect(leftToTake(30, 0, 0)).toBe(30);
    expect(leftToTake(0.507, 3.5, 3.5)).toBe(0.507);
  });
});

describe('"Issue from store" on a PO\'s challan', () => {
  let po: PurchaseOrder;
  const entry = (over: Partial<Challan> = {}): Omit<Challan, 'id' | 'created_at'> => ({
    challan_number: '', po_id: po.id, po_number: po.po_number, requirement_id: po.requirement_id, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
    site_from_id: 'shop-vendor', site_from_name: po.vendor_name, site_to_id: po.site_id, site_to_name: po.site_name, date: dateKeyDaysFromToday(0),
    vehicle_number: 'CG07LY4441', actual_qty: 4, attachments: {}, created_by_id: karan.id, created_by_name: karan.name,
    lines: [{ id: 'cl-0', challan_id: '', po_line_id: 'steel', item_name: 'TMT Steel Fe550D', qty_received_shop: 4, qty_required_po: 10, qty_sent_site: 4, outstanding_qty: 6, stock_qty: 0 }],
    ...over,
  });
  const fromStore = (qty: number) => ({ lines: [{ itemName: 'Safety Cone', unit: 'Nos', qty }], vehicleNumber: 'CG07LY4441', date: dateKeyDaysFromToday(0) });
  const cones = () => dbStore.getHeadOfficeStock().find((i) => i.item === 'Safety Cone')?.inHand;

  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    po = createTwoLinePO();
    dbStore.addOpeningStock({ itemName: 'Safety Cone', unit: 'Nos', qty: 21, date: dateKeyDaysFromToday(-3) }, karan);
  });

  it('saves both as one challan: stock falls, the PO moves by its own lines only', () => {
    const saved = dbStore.addChallanWithStock(entry(), po.id, fromStore(9), karan);
    expect(saved).toHaveLength(2);
    expect(new Set(saved.map((c) => c.challan_number)).size).toBe(1);
    expect(saved.map((c) => Boolean(c.stock_issue))).toEqual([false, true]);
    expect(cones()).toBe(12);
    expect(dbStore.getPODeliveryMatrix(po.id).find((r) => r.lineId === 'steel')?.sent).toBe(4);
    expect(mergedChallanRefusals(saved).size).toBe(0);
    expect(dbStore.getAuditLogs().some((a) => a.action === 'ISSUED_FROM_STOCK')).toBe(true);
  });

  it('is a store challan of its own when nothing of the PO is on the vehicle', () => {
    const saved = dbStore.addChallanWithStock(null, po.id, fromStore(9), karan);
    expect(saved).toHaveLength(1);
    expect(saved[0].challan_number).toMatch(/^CHAL\/HO\//);
    expect(saved[0].challan_group_id).toBeUndefined();
    expect(cones()).toBe(12);
  });

  it('saves nothing when the store does not have that much, or the account may not issue', () => {
    expect(() => dbStore.addChallanWithStock(entry(), po.id, fromStore(22), karan)).toThrow(/21/);
    const yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
    expect(() => dbStore.addChallanWithStock(entry(), po.id, fromStore(1), yogesh)).toThrow(/issues from Head Office stock/);
    expect(dbStore.getChallans().filter((c) => c.po_id === po.id)).toHaveLength(0);
    expect(cones()).toBe(21);
  });

  it('the site receives it once; the store items make no payment', () => {
    const before = dbStore.getPayments().length;
    const saved = dbStore.addChallanWithStock(entry(), po.id, fromStore(9), karan);
    const { challans } = dbStore.receiveChallanGroup(saved[0].challan_group_id!, {
      lines: saved.flatMap((c) => c.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site }))),
      attachments: REQUIRED_PHOTOS, receivedById: 'user-se-1', receivedByName: 'Raju Goyal',
    });
    expect(challans.map((c) => c.status)).toEqual(['Received', 'Received']);
    expect(dbStore.getPayments().slice(0).filter((p) => p.po_id !== po.id)).toHaveLength(before);
    expect(cones()).toBe(12);
  });

  it('prints as one challan, the store items under their own heading, no party named', () => {
    const saved = dbStore.addChallanWithStock(entry(), po.id, fromStore(9), karan);
    const text = generateDeliveryChallanPDF(saved[0], po, saved.map((c) => ({ challan: c, po: c.po_id ? po : undefined }))).output();
    for (const part of ['(AGAINST PO:)', `(${po.po_number})`, '(From our store)', '(Safety Cone)', '(TMT Steel Fe550D)']) expect(text).toContain(part);
    expect(text).not.toContain('From stock');
    expect(text).not.toContain(po.vendor_name);
  });

  it('changing the challan can take the store items off, and the stock comes back', () => {
    const saved = dbStore.addChallanWithStock(entry(), po.id, fromStore(9), karan);
    dbStore.requestChallanEdit(saved[0].id, { remove_challan_ids: [saved[1].id] }, 'Not loaded', karan);
    expect(cones()).toBe(21);
    expect(dbStore.getChallans().find((c) => c.id === saved[0].id)?.challan_group_id).toBeUndefined();
  });

  it('one store part only, beside a PO; a refusal of it refuses the whole challan', () => {
    const store = { ...entry(), po_id: '', po_number: 'From stock', stock_issue: true };
    expect(challanGroupProblem([entry(), store])).toBeNull();
    expect(challanGroupProblem([store, store])).toMatch(/once/);
    expect(challanGroupProblem([entry(), { ...store, stock_issue: undefined }])).toMatch(/POs only/);
    const records = [{ id: 'a', challan_group_id: 'g' }, { id: 'b', challan_group_id: 'g' }, { id: 'c' }];
    expect([...refusalsForGroup(records, new Map([['b', 'Only 3 in hand']]))]).toEqual([['a', 'Only 3 in hand'], ['b', 'Only 3 in hand']]);
  });
});
