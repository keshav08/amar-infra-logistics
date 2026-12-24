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
import { extraForStore } from '@/lib/td-challan';
import { authorizeWrite } from '@/lib/server/access-policy';
import { dateKeyDaysFromToday } from '@/lib/utils';
import type { Challan, PurchaseOrder } from '@/types';
import type { PublicUser } from '@/lib/server/login';
import { createTwoLinePO, receiveAll } from './helpers/lifecycle-fixtures';

/** Sunny, 24 Dec: "Extra goods will in store stock": what a PO buys over the requirement goes into the store's stock. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const STEEL = 'TMT Steel Fe550D';
const newLine = { ordered: 30, sent: 0, leftShop: 0, closedShort: 0, keptInStore: 0 };

describe('how much of a challan is extra', () => {
  it('30 bought and taken, 9 needed and sent: 21 extra', () => {
    expect(extraForStore({ requirement: 9, row: newLine, receivedBefore: 0, receivedShop: 30, sentSite: 9 })).toBe(21);
  });
  it('keeps on the PO what the requirement still needs', () => {
    expect(extraForStore({ requirement: 9, row: newLine, receivedBefore: 0, receivedShop: 30, sentSite: 5 })).toBe(21);
    expect(extraForStore({ requirement: 30, row: newLine, receivedBefore: 0, receivedShop: 30, sentSite: 9 })).toBe(0);
  });
  it('does not count the same extra twice', () => {
    const row = { ...newLine, sent: 26, leftShop: 26, keptInStore: 21 };
    expect(extraForStore({ requirement: 9, row, receivedBefore: 30, receivedShop: 0, sentSite: 4 })).toBe(0);
  });
  it('does not make stock of a quantity an older challan entered twice', () => {
    // 30 taken, then 21 taken again by the old tick: 51 on paper, 30 bought, 30 sent
    const row = { ...newLine, sent: 9, leftShop: 9 };
    expect(extraForStore({ requirement: 30, row, receivedBefore: 30, receivedShop: 21, sentSite: 21 })).toBe(0);
  });
  it('is nothing for a line the challan does not move, and exact to 3 decimals', () => {
    expect(extraForStore({ requirement: 9, row: { ...newLine, sent: 9, leftShop: 9 }, receivedBefore: 30, receivedShop: 0, sentSite: 0 })).toBe(0);
    expect(extraForStore({ requirement: 0.1, row: newLine, receivedBefore: 0, receivedShop: 0.3, sentSite: 0.1 })).toBe(0.2);
  });
});

describe('saving the challan', () => {
  let po: PurchaseOrder;
  const save = (qty: { shop: number; sent: number; requirement?: number }, over: Partial<Challan> = {}) =>
    dbStore.addChallan(
      {
        challan_number: `C-${dbStore.getChallans().length + 1}`, po_id: po.id, po_number: po.po_number, requirement_id: po.requirement_id, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
        site_from_id: 'shop-vendor', site_from_name: po.vendor_name, site_to_id: po.site_id, site_to_name: po.site_name, date: dateKeyDaysFromToday(0),
        vehicle_number: 'CG07LY4441', actual_qty: qty.sent, attachments: {}, created_by_id: karan.id, created_by_name: karan.name,
        lines: [{ id: `cl-${dbStore.getChallans().length}`, challan_id: '', po_line_id: 'steel', item_name: STEEL, qty_received_shop: qty.shop, qty_required_po: 10, qty_sent_site: qty.sent, outstanding_qty: 0, stock_qty: 0, ...(qty.requirement !== undefined ? { qty_requirement: qty.requirement } : {}) }],
        ...over,
      },
      karan.name,
      karan.role
    );
  const stock = () => dbStore.getHeadOfficeStock().filter((i) => i.item === STEEL).map((i) => [i.store, i.inHand]);
  const row = () => dbStore.getPODeliveryMatrix(po.id).find((r) => r.lineId === 'steel')!;

  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    po = createTwoLinePO();
    expect(dbStore.isTDPO(po)).toBe(false);
  });

  it("puts the extra into the main store's stock, to pay for, with a receipt naming the challan", () => {
    const challan = save({ shop: 10, sent: 3, requirement: 3 });
    expect(challan.lines[0].qty_kept_store).toBe(7);
    expect(stock()).toEqual([['Main', 7]]);
    const [grn] = dbStore.getGRNs().filter((g) => g.kept_from_challan_id === challan.id);
    expect(grn).toMatchObject({ qty_received: 7, stock_store: 'Main', po_line_id: 'steel', waits_for: { id: challan.id } });
    expect(dbStore.getPayments().some((p) => p.grn_ids?.includes(grn.id))).toBe(true);
    expect(row()).toMatchObject({ sent: 10, keptInStore: 7, outstandingToSend: 0 });
    receiveAll(challan);
    expect(row().received).toBe(10);
    expect(stock()).toEqual([['Main', 7]]);
  });

  it('can then be issued from the store', () => {
    save({ shop: 10, sent: 3, requirement: 3 });
    dbStore.addChallanWithStock(null, po.id, { lines: [{ itemName: STEEL, unit: 'MT', qty: 5 }], vehicleNumber: 'CG07LY4441', date: dateKeyDaysFromToday(0) }, karan);
    expect(stock()).toEqual([['Main', 2]]);
  });

  it('leaves goods for the next vehicle on the PO, and takes the extra once over two challans', () => {
    save({ shop: 10, sent: 2, requirement: 6 });
    expect(stock()).toEqual([['Main', 4]]);
    expect(row().outstandingToSend).toBe(4);
    save({ shop: 0, sent: 4, requirement: 6 });
    expect(stock()).toEqual([['Main', 4]]);
    expect(row()).toMatchObject({ sent: 10, outstandingToSend: 0 });
  });

  it('changes nothing with no requirement typed, or a requirement equal to the PO', () => {
    save({ shop: 6, sent: 2 });
    save({ shop: 4, sent: 1, requirement: 10 });
    expect(stock()).toEqual([]);
    expect(row().outstandingToSend).toBe(7);
  });

  it('goes again when the challan is deleted, and its quantity cannot be changed', () => {
    const challan = save({ shop: 10, sent: 3, requirement: 3 });
    expect(() => dbStore.requestChallanEdit(challan.id, { lines: [{ line_id: challan.lines[0].id, qty_sent_site: 5 }] }, 'typo', karan)).toThrow(/Head Office/);
    dbStore.requestChallanEdit(challan.id, { remove_challan_ids: [challan.id] }, 'Not sent', karan);
    expect(stock().filter(([, n]) => n !== 0)).toEqual([]);
    expect(row()).toMatchObject({ sent: 0, keptInStore: 0, outstandingToSend: 10 });
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toEqual([]);
  });

  it('is not cancelled once the extra has been issued: what was sent from it goes first', () => {
    const challan = save({ shop: 10, sent: 3, requirement: 3 });
    dbStore.addChallanWithStock(null, po.id, { lines: [{ itemName: STEEL, unit: 'MT', qty: 5 }], vehicleNumber: 'CG07LY4441', date: dateKeyDaysFromToday(0) }, karan);
    expect(() => dbStore.requestChallanEdit(challan.id, { remove_challan_ids: [challan.id] }, 'Not sent', karan)).toThrow(/sent out since/);
    expect(stock()).toEqual([['Main', 2]]);
  });

  it('the server takes the cancelled receipt from the Director only, and only the one of that challan', () => {
    const director = { id: 'd', name: 'K', phone: '8', role: 'director' } as PublicUser;
    const buyer = { id: 'p', name: 'P', phone: '9', role: 'purchaser' } as PublicUser;
    const grn = { id: 'g1', kept_from_challan_id: 'c1' };
    const gone = (rec: Record<string, unknown>) => ({ ...rec, deleted_at: 'now', cancelled_by_edit: true, delete_root: { kind: 'challan', id: 'c1' } });
    const ok = (u: PublicUser, collection: string, rec: Record<string, unknown>) => authorizeWrite(u, { collection, record: gone(rec) }, rec).ok;
    expect(ok(director, 'siteprocure_grns', grn)).toBe(true);
    expect(ok(buyer, 'siteprocure_grns', grn)).toBe(false);
    expect(ok(director, 'siteprocure_grns', { id: 'g2', kept_from_challan_id: 'c2' })).toBe(false);
    expect(ok(director, 'siteprocure_grns', { id: 'g3' })).toBe(false);
    expect(ok(director, 'siteprocure_payments', { id: 'p1', bill_amount: 0, amount_paid: 0 })).toBe(true);
    expect(ok(director, 'siteprocure_payments', { id: 'p2', bill_amount: 500, amount_paid: 0 })).toBe(false);
  });
});
