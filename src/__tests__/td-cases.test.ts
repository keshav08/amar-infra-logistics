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
import { buildPurchaseRows, purchaseTimeline } from '@/lib/purchase-trail';
import { deleteStockRefusals } from '@/lib/server/stock-check';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import type { Challan, PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/**
 * T.D note, case 2 (stock lacks it: a PO, and what the vendor sent beyond the site's need is kept in stock) and case 3
 * (one requirement served both ways, in either order, more than once).
 */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const PHOTO = 'data:image/jpeg;base64,AAA';
const PHOTOS = { site_slip: PHOTO, bill: PHOTO, vehicle_photo_front: PHOTO };
let sandeep: UserProfile;
let yogesh: UserProfile;

function raise(items: { name: string; qty: number }[], purchasePerson = { id: TD_PERSON_ID, name: TD_PERSON_NAME }): SiteRequirement {
  const req = dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: '',
    categories: [],
    items: items.map((it, i) => ({ id: `l${i}`, category: 'Spare Parts', item_name: it.name, quantity: it.qty, unit: 'Nos' })),
    input_mode: 'typed',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
    purchase_person_id: purchasePerson.id,
    purchase_person_name: purchasePerson.name,
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }, 'user-karan');
  return dbStore.getRequirementById(req.id)!;
}

function order(req: SiteRequirement, lines: { id: string; item: string; qty: number; rate: number }[], challanRequired = true): PurchaseOrder {
  const vendor = dbStore.getVendors()[0];
  const base = lines.reduce((sum, l) => sum + l.qty * l.rate, 0);
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: req.site_id,
      site_name: req.site_name,
      site_address: '',
      site_incharge_name: 'Ravindra',
      site_incharge_mobile: '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: lines.map((l) => ({ id: l.id, item_name: l.item, category: 'Spare Parts', specifications: '', unit: 'Nos', quantity: l.qty, rate: l.rate, gst_percent: 0, amount: l.qty * l.rate, freight_amount: 0 })),
      total_base_amount: base,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: base,
      advance_amount_paid: 0,
      balance_payable: base,
      delivery_date: dateKeyDaysFromToday(5),
      terms_and_conditions: '',
      status: 'Issued',
      challan_required: challanRequired,
      created_by_id: sandeep.id,
      created_by_name: sandeep.name,
    } as Parameters<typeof dbStore.createPO>[0],
    sandeep.name,
    'purchase_head'
  );
}

/** A challan on a PO: from the vendor's shop, so much received there and so much sent on to the site. */
function dispatch(po: PurchaseOrder, lines: { lineId: string; fromVendor: number; toSite: number }[]): Challan {
  return dbStore.addChallan(
    {
      challan_number: `CHAL/${po.po_number}/${dbStore.getChallans().length + 1}`,
      po_id: po.id,
      po_number: po.po_number,
      requirement_id: po.requirement_id,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      site_from_id: 'shop-vendor',
      site_from_name: po.vendor_name,
      site_to_id: po.site_id,
      site_to_name: po.site_name,
      date: dateKeyDaysFromToday(0),
      vehicle_number: 'CG-04-JB-8821',
      actual_qty: lines.reduce((sum, l) => sum + l.toSite, 0),
      lines: lines.map((l, i) => {
        const poLine = po.items.find((it) => it.id === l.lineId)!;
        return {
          id: `cl-${dbStore.getChallans().length}-${i}`,
          challan_id: '',
          po_line_id: l.lineId,
          item_name: poLine.item_name,
          qty_received_shop: l.fromVendor,
          qty_required_po: poLine.quantity,
          qty_sent_site: l.toSite,
          outstanding_qty: 0,
          stock_qty: l.fromVendor - l.toSite,
        };
      }),
      attachments: {},
      created_by_id: sandeep.id,
      created_by_name: sandeep.name,
    },
    sandeep.name,
    'purchase_head'
  );
}

const receive = (challan: Challan, qty: number[]) =>
  dbStore.receiveChallan(challan.id, {
    lines: challan.lines.map((l, i) => ({ line_id: l.id, qty_received: qty[i] })),
    attachments: PHOTOS,
    receivedById: 'user-engineer',
    receivedByName: 'Ramesh Mohanty',
  });
const inHand = (name: string) => dbStore.getHeadOfficeStock().find((i) => i.nameKey === stockItemKey(name))?.inHand ?? 0;
const paidQty = (po: PurchaseOrder) =>
  dbStore
    .getPayments()
    .filter((p) => p.po_id === po.id)
    .flatMap((p) => p.grn_ids ?? [])
    .map((id) => dbStore.getGRNs().find((g) => g.id === id)!.qty_received)
    .reduce((a, b) => a + b, 0);

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
  sandeep = dbStore.getUsers().find((u) => u.id === sandeep.id)!;
});

describe('stock lacks it: T.D orders, and keeps the balance (case 2)', () => {
  it("keeps in Head Office stock what the vendor sent beyond the site's challan, and the vendor is paid for all of it", () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 4 }]);
    const po = order(req, [{ id: 'tyre', item: 'Tyre 10.00-20', qty: 10, rate: 18000 }]);
    const challan = dispatch(po, [{ lineId: 'tyre', fromVendor: 10, toSite: 4 }]);
    const kept = dbStore.getGRNs().filter((g) => g.kept_from_challan_id === challan.id);
    expect(kept).toEqual([expect.objectContaining({ po_id: po.id, site_id: 'site-head-office', qty_received: 6, unit: 'Nos' })]);
    expect(inHand('Tyre 10.00-20')).toBe(6);
    // Nothing more to send on the PO: 4 went to the site and 6 into stock
    expect(dbStore.getPODeliveryMatrix(po.id)[0]).toMatchObject({ ordered: 10, sent: 10, outstandingToSend: 0 });
    const { grns } = receive(challan, [4]);
    expect(grns[0].qty_received).toBe(4);
    expect(dbStore.getPOById(po.id)!.status).toBe('Received');
    // The vendor's payment tasks cover what the vendor supplied: 4 at site + 6 in stock
    expect(paidQty(po)).toBe(10);
    // The requirement asked 4 and 10 were ordered: nothing left, no PO pending
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(req.id)!)).toBe(false);
  });

  it('has the kept balance, its payment task, notices and history lines wait for the challan to be saved (13 Dec)', () => {
    const opening = dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 2, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    const req = raise([{ name: 'Tyre 10.00-20', qty: 4 }]);
    const po = order(req, [{ id: 'tyre', item: 'Tyre 10.00-20', qty: 10, rate: 18000 }]);
    const challan = dispatch(po, [{ lineId: 'tyre', fromVendor: 10, toSite: 4 }]);
    const waitsFor = { collection: 'siteprocure_challans', id: challan.id };
    const [kept] = dbStore.getGRNs().filter((g) => g.kept_from_challan_id === challan.id);
    expect(kept.waits_for).toEqual(waitsFor);
    expect(dbStore.getPayments().filter((p) => p.grn_ids.includes(kept.id)).map((p) => p.waits_for)).toEqual([waitsFor]);
    const lines = dbStore.getAuditLogs().filter((l) => l.entity_id === kept.id || l.action === 'KEPT_IN_STOCK');
    expect(lines.map((l) => [l.action, l.waits_for])).toEqual(expect.arrayContaining([['KEPT_IN_STOCK', waitsFor], ['CREATED', waitsFor]]));
    const invoiceDue = dbStore.getNotifications().filter((n) => n.type === 'INVOICE_DUE' && n.message.includes('kept in Head Office stock'));
    expect(invoiceDue.length).toBeGreaterThan(0);
    expect(invoiceDue.every((n) => n.waits_for?.id === challan.id)).toBe(true);
    // The PO moves once the kept balance is saved (never here, with no server); the stock counts it at once on this
    // device. The opening stock stays as entered: receipts never change it
    expect(dbStore.getPOById(po.id)!.status).toBe('Issued');
    expect(dbStore.getStockLedger().find((r) => r.id === opening.id)).toMatchObject({ opening_stock: 2, received_qty: 0, closing_stock: 2 });
    expect(inHand('Tyre 10.00-20')).toBe(8);
    // A receipt at site, as before, waits for nothing
    const { grns } = receive(challan, [4]);
    expect(dbStore.getPOById(po.id)!.status).toBe('Received');
    expect(grns[0].waits_for).toBeUndefined();
    expect(dbStore.getPayments().find((p) => p.grn_ids.includes(grns[0].id))?.waits_for).toBeUndefined();
  });

  it('keeps nothing for a PO that is not for T.D, as before', () => {
    const req = raise([{ name: 'Cement', qty: 4 }], { id: yogesh.id, name: yogesh.name });
    const po = order(req, [{ id: 'c', item: 'Cement', qty: 10, rate: 400 }]);
    dispatch(po, [{ lineId: 'c', fromVendor: 10, toSite: 4 }]);
    expect(dbStore.getGRNs().some((g) => g.kept_from_challan_id)).toBe(false);
  });

  it('takes the kept balance back out of stock when the challan is deleted', () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 4 }]);
    const po = order(req, [{ id: 'tyre', item: 'Tyre 10.00-20', qty: 10, rate: 18000 }]);
    const challan = dispatch(po, [{ lineId: 'tyre', fromVendor: 10, toSite: 4 }]);
    dbStore.setAllowDeletingEntries(true, karan);
    const plan = dbStore.deleteEntry('challan', challan.id, 'Wrong vehicle', karan);
    expect(plan.ids.grns.size).toBe(1);
    expect(inHand('Tyre 10.00-20')).toBe(0);
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(0);
  });

  it('lets T.D receive into stock what came to Head Office on a PO delivered to the site', () => {
    const req = raise([{ name: 'Battery 12V', qty: 2 }]);
    const po = order(req, [{ id: 'bat', item: 'Battery 12V', qty: 5, rate: 9000 }], false);
    dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'bat', qty_received: 2, short_choice: 'more_to_come' }], remarks: '3 go to Head Office', attachments: PHOTOS, receivedById: 'user-engineer', receivedByName: 'Ramesh Mohanty' });
    expect(() => dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'bat', qty_received: 3 }] }, yogesh)).toThrow(/Transport Department/);
    expect(() => dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'bat', qty_received: 4 }] }, sandeep)).toThrow('Battery 12V: only 3 Nos is still to arrive');
    const [grn] = dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'bat', qty_received: 3 }] }, sandeep);
    expect(grn).toMatchObject({ site_id: 'site-head-office', qty_received: 3, received_by_name: 'Sandeep' });
    expect(inHand('Battery 12V')).toBe(3);
    expect(dbStore.getPOById(po.id)!.status).toBe('Received');
    expect(paidQty(po)).toBe(5);
  });
});

describe('opening stock stays as the Director entered it (13 Dec)', () => {
  it('a receipt into stock, a return of it and deleting it count in Head Office stock, and never change the opening stock row', () => {
    const opening = dbStore.addOpeningStock({ itemName: 'Battery 12V', unit: 'Nos', qty: 2, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    const row = () => dbStore.getStockLedger().find((r) => r.id === opening.id)!;
    // As a row earlier receipts by the Director added to (before 13 Dec): those figures stay as they are
    Object.assign(row(), { received_qty: 4, closing_stock: 6 });
    const asEntered = { opening_stock: 2, received_qty: 4, closing_stock: 6 };
    const req = raise([{ name: 'Battery 12V', qty: 2 }]);
    const po = order(req, [{ id: 'bat', item: 'Battery 12V', qty: 5, rate: 9000 }], false);
    dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'bat', qty_received: 2, short_choice: 'more_to_come' }], remarks: '3 go to Head Office', attachments: PHOTOS, receivedById: 'user-engineer', receivedByName: 'Ramesh Mohanty' });
    const [intoStock] = dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'bat', qty_received: 3 }] }, sandeep);
    expect(inHand('Battery 12V')).toBe(5);
    expect(row()).toMatchObject(asEntered);

    dbStore.addPurchaseReturn(
      {
        return_number: 'RET-BAT', po_id: po.id, po_number: po.po_number, vendor_id: po.vendor_id, vendor_name: po.vendor_name, site_id: 'site-head-office', site_name: 'Head Office',
        date: dateKeyDaysFromToday(0), reason: 'damaged', status: 'Raised', photos: [], debit_note_amount: 9000,
        lines: [{ id: 'rl-1', return_id: '', item_name: 'Battery 12V', qty_returned: 1, unit: 'Nos', unit_rate: 9000, total_deduction: 9000 }],
        created_by_id: sandeep.id, created_by_name: sandeep.name,
      },
      sandeep.name,
      'purchase_head'
    );
    expect(row()).toMatchObject(asEntered);

    dbStore.setAllowDeletingEntries(true, karan);
    dbStore.deleteEntry('grn', intoStock.id, 'Wrong quantity', karan);
    expect(inHand('Battery 12V')).toBe(2);
    expect(row()).toMatchObject(asEntered);
  });
});

describe('both ways on one requirement (case 3)', () => {
  it('shows every stock challan and PO, asked / from stock / ordered / left per line, in either order, until all is sent', () => {
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 3, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    const req = raise([
      { name: 'Tyre 10.00-20', qty: 8 },
      { name: 'Grease', qty: 2 },
    ]);
    // From stock first: the 3 in hand
    const first = dbStore.issueFromStock(
      { requirementId: req.id, lines: [{ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 3 }], vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0) },
      sandeep
    );
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(req.id)!)).toBe(true);
    // Then a PO for the rest of the tyres
    order(dbStore.getRequirementById(req.id)!, [{ id: 'tyre', item: 'Tyre 10.00-20', qty: 5, rate: 18000 }]);
    let serving = dbStore.getServing(dbStore.getRequirementById(req.id)!);
    expect(serving.lines.map((l) => [l.item, l.asked, l.fromStock, l.ordered, l.left])).toEqual([
      ['Tyre 10.00-20', 8, 3, 5, 0],
      ['Grease', 2, 0, 0, 2],
    ]);
    expect(serving.complete).toBe(false);
    // Still pending for its grease: a second PO, then everything is sent or ordered
    order(dbStore.getRequirementById(req.id)!, [{ id: 'g', item: 'Grease', qty: 2, rate: 450 }]);
    serving = dbStore.getServing(dbStore.getRequirementById(req.id)!);
    expect(serving).toMatchObject({ complete: true, completeBy: 'covered' });
    expect(serving.stockChallans.map((c) => c.id)).toEqual([first.id]);
    expect(serving.pos).toHaveLength(2);

    // The trail lists the stock challan and both POs
    const data = {
      requirements: dbStore.getRequirements(),
      pos: dbStore.getPOs(),
      challans: dbStore.getChallans(),
      grns: dbStore.getGRNs(),
      invoices: dbStore.getInvoices(),
      payments: dbStore.getPayments(),
    };
    const row = buildPurchaseRows(data).find((r) => r.id === req.id)!;
    expect(row.stockChallans).toHaveLength(1);
    expect(purchaseTimeline(row, data).map((e) => e.title)).toEqual(
      expect.arrayContaining(['Requirement raised', 'Sent from Head Office stock', 'PO raised'])
    );
  });

  it('stays open until marked complete, with the reason', () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 8 }]);
    order(req, [{ id: 'tyre', item: 'Tyre 10.00-20', qty: 5, rate: 18000 }]);
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(req.id)!)).toBe(true);
    expect(() => dbStore.markRequirementComplete(req.id, ' ', sandeep)).toThrow(/why/);
    dbStore.markRequirementComplete(req.id, 'Site manages with 5', sandeep);
    const done = dbStore.getRequirementById(req.id)!;
    expect(done).toMatchObject({ served_complete_by: 'Sandeep', served_complete_note: 'Site manages with 5' });
    expect(dbStore.awaitsOrder(done)).toBe(false);
    expect(dbStore.getAuditLogs().some((l) => l.entity_id === req.id && l.action === 'MARKED_COMPLETE')).toBe(true);
  });
});

describe('the Director merges stock items the names cannot tell are one (T.D note)', () => {
  it('counts one name as the other, movements and all, refuses others, and separates them again', () => {
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 6, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00x20', unit: 'Nos', qty: 2, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    // "tyre 10.00 - 20" is the same item without a merge
    expect(stockItemKey('tyre 10.00 - 20')).toBe(stockItemKey('Tyre 10.00-20'));
    expect(dbStore.getHeadOfficeStock()).toHaveLength(2);

    expect(() => dbStore.mergeStockItems('Tyre 10.00x20', 'Tyre 10.00-20', sandeep)).toThrow('Only the Director');
    dbStore.mergeStockItems('Tyre 10.00x20', 'Tyre 10.00-20', karan);
    const [tyre] = dbStore.getHeadOfficeStock();
    expect(dbStore.getHeadOfficeStock()).toHaveLength(1);
    expect(tyre).toMatchObject({ item: 'Tyre 10.00-20', inHand: 8 });
    expect(tyre.movements).toHaveLength(2);
    expect(() => dbStore.mergeStockItems('Tyre 10.00-20', 'tyre 10.00x20', karan)).toThrow('already one item');
    expect(dbStore.getAuditLogs().some((l) => l.action === 'STOCK_ITEMS_MERGED' && l.comment?.includes('Tyre 10.00x20 merged into Tyre 10.00-20'))).toBe(true);

    // A challan can now send all 8 under either name
    const req = raise([{ name: 'Tyre 10.00x20', qty: 8 }]);
    dbStore.issueFromStock(
      { requirementId: req.id, lines: [{ itemName: 'Tyre 10.00x20', unit: 'Nos', qty: 8 }], vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0) },
      sandeep
    );
    expect(inHand('Tyre 10.00-20')).toBe(0);

    dbStore.separateStockItem(stockItemKey('Tyre 10.00x20'), karan);
    expect(dbStore.getHeadOfficeStock().map((i) => [i.item, i.inHand])).toEqual([
      ['Tyre 10.00-20', 6],
      ['Tyre 10.00x20', -6],
    ]);
  });
});

describe('deleting what Head Office stock was fed from or sent out (QA 1112, T17)', () => {
  const sendFromStock = (req: SiteRequirement, item: string, qty: number) =>
    dbStore.issueFromStock(
      {
        requirementId: req.id,
        lines: [{ itemName: item, unit: 'Nos', qty }],
        vehicleNumber: 'CG-04-JB-8821',
        date: dateKeyDaysFromToday(0),
      },
      sandeep
    );

  it('names every challan that sent out the stock a deleted receipt had put in (QA defect 4)', () => {
    const req = raise([{ name: 'Battery 12V', qty: 2 }]);
    const po = order(req, [{ id: 'bat', item: 'Battery 12V', qty: 5, rate: 9000 }], false);
    dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'bat', qty_received: 2, short_choice: 'more_to_come' }], remarks: '3 go to Head Office', attachments: PHOTOS, receivedById: 'user-engineer', receivedByName: 'Ramesh Mohanty' });
    const [intoStock] = dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'bat', qty_received: 3 }] }, sandeep);
    const first = sendFromStock(raise([{ name: 'Battery 12V', qty: 2 }]), 'Battery 12V', 2);
    const second = sendFromStock(raise([{ name: 'Battery 12V', qty: 1 }]), 'Battery 12V', 1);
    dbStore.setAllowDeletingEntries(true, karan);
    const plan = dbStore.planDeletion('grn', intoStock.id);
    expect(plan.stockChanges[0].belowZero?.usedBy).toEqual([first.challan_number, second.challan_number]);
    expect(plan.stockProblem).toBe(
      `Part of the Battery 12V this put into Head Office stock has been sent out since, on challans ${first.challan_number} and ${second.challan_number}: without it, stock would fall to -3 Nos. Delete those challans first.`
    );
  });

  it('refuses, for the Director too, to delete a receipt into stock whose goods were sent out since', () => {
    const req = raise([{ name: 'Battery 12V', qty: 2 }]);
    const po = order(req, [{ id: 'bat', item: 'Battery 12V', qty: 5, rate: 9000 }], false);
    dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'bat', qty_received: 2, short_choice: 'more_to_come' }], remarks: '3 go to Head Office', attachments: PHOTOS, receivedById: 'user-engineer', receivedByName: 'Ramesh Mohanty' });
    const [intoStock] = dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'bat', qty_received: 3 }] }, sandeep);
    const sent = sendFromStock(raise([{ name: 'Battery 12V', qty: 2 }]), 'Battery 12V', 2);
    expect(inHand('Battery 12V')).toBe(1);
    dbStore.setAllowDeletingEntries(true, karan);

    const plan = dbStore.planDeletion('grn', intoStock.id);
    expect(plan.stockChanges).toEqual([expect.objectContaining({ item: 'Battery 12V', before: 1, after: -2, belowZero: expect.objectContaining({ balance: -2 }) })]);
    expect(plan.stockProblem).toBe(
      `Part of the Battery 12V this put into Head Office stock has been sent out since, on challan ${sent.challan_number}: without it, stock would fall to -2 Nos. Delete that challan first.`
    );
    expect(dbStore.deleteRefusal(plan, karan)).toBe(plan.stockProblem);
    expect(() => dbStore.deleteEntry('grn', intoStock.id, 'Wrong quantity', karan)).toThrow(/sent out since/);
    expect(inHand('Battery 12V')).toBe(1);

    // The server refuses the same delete, every record of it
    const stored = { sites: dbStore.getSites(false), grns: dbStore.getGRNs(), pos: dbStore.getPOs(), challans: dbStore.getChallans(), stock: dbStore.getStockLedger() };
    const root = `grn|${intoStock.id}`;
    const refusals = deleteStockRefusals(
      stored,
      [
        { collection: 'siteprocure_grns', id: intoStock.id, root },
        { collection: 'siteprocure_payments', id: 'PAY-X', root },
      ],
      { grns: 'siteprocure_grns', challans: 'siteprocure_challans' }
    );
    expect([...refusals.keys()]).toEqual([`siteprocure_grns|${intoStock.id}`, 'siteprocure_payments|PAY-X']);

    // Once what was sent from it goes, the receipt can go, and the dialog says what stock does
    dbStore.deleteEntry('challan', sent.id, 'Sent by mistake', karan);
    expect(inHand('Battery 12V')).toBe(3);
    const now = dbStore.planDeletion('grn', intoStock.id);
    expect(now.stockProblem).toBeNull();
    expect(now.stockChanges).toEqual([{ item: 'Battery 12V', unit: 'Nos', before: 3, after: 0 }]);
    expect(deleteStockRefusals({ ...stored, challans: dbStore.getChallans() }, [{ collection: 'siteprocure_grns', id: intoStock.id, root }], { grns: 'siteprocure_grns', challans: 'siteprocure_challans' }).size).toBe(0);
    dbStore.deleteEntry('grn', intoStock.id, 'Wrong quantity', karan);
    expect(inHand('Battery 12V')).toBe(0);
  });

  it('lets the stock challan itself be deleted, saying it came from stock, with no amount', () => {
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    const challan = sendFromStock(raise([{ name: 'Tyre 10.00-20', qty: 6 }]), 'Tyre 10.00-20', 6);
    dbStore.setAllowDeletingEntries(true, karan);
    const plan = dbStore.planDeletion('challan', challan.id);
    expect(plan.root).toEqual({ kind: 'challan', id: challan.id, label: `Challan ${challan.challan_number}`, detail: 'From Head Office stock, to OD-01 Narbhangpur Odisha' });
    expect(plan.stockChanges).toEqual([{ item: 'Tyre 10.00-20', unit: 'Nos', before: 4, after: 10 }]);
    // Whoever issued it may delete it too
    expect(dbStore.deleteRefusal(plan, sandeep)).toBeNull();
  });

  it("takes a requirement's stock challans with it, and their receipts at site", () => {
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    const req = raise([{ name: 'Tyre 10.00-20', qty: 4 }]);
    const challan = sendFromStock(req, 'Tyre 10.00-20', 4);
    dbStore.receiveChallan(challan.id, {
      lines: challan.lines.map((l) => ({ line_id: l.id, qty_received: 4 })),
      attachments: PHOTOS,
      receivedById: 'user-engineer',
      receivedByName: 'Ramesh Mohanty',
    });
    dbStore.setAllowDeletingEntries(true, karan);

    const plan = dbStore.planDeletion('requirement', req.id);
    expect(plan.ids.challans.has(challan.id)).toBe(true);
    expect(plan.ids.grns.size).toBe(1);
    const entry = plan.entries.find((e) => e.kind === 'challan');
    expect(entry?.detail).toBe('Tyre 10.00-20 4, from Head Office stock');
    expect(entry?.amount).toBeUndefined();
    expect(plan.stockChanges).toEqual([{ item: 'Tyre 10.00-20', unit: 'Nos', before: 6, after: 10 }]);

    dbStore.deleteEntry('requirement', req.id, 'Raised twice', karan);
    expect(dbStore.getChallans().some((c) => c.id === challan.id)).toBe(false);
    expect(inHand('Tyre 10.00-20')).toBe(10);
  });
});
