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
import {
  buildPurchaseRows,
  filterPurchaseRows,
  groupPurchaseRows,
  isPurchaseOpen,
  purchaseRowsForPeriod,
  purchaseTimeline,
  trailOrder,
  totalsOf,
} from '@/lib/purchase-trail';
import { addDaysToDateKey, monthStartOf } from '@/lib/requirement-date';
import { todayDateKey } from '@/lib/utils';
import { REQUIRED_PHOTOS, createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

const allData = () => ({
  requirements: dbStore.getRequirements(),
  pos: dbStore.getPOs(),
  challans: dbStore.getChallans(),
  grns: dbStore.getGRNs(),
  invoices: dbStore.getInvoices(),
  payments: dbStore.getPayments(),
  returns: dbStore.getPurchaseReturns(),
});
const ALL = { siteId: 'all', material: 'all', stage: 'all', search: '' };

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe("the Owner's list of purchases", () => {
  it('has one row per requirement, carrying its PO, deliveries and payments', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));

    const rows = buildPurchaseRows(allData());
    const row = rows.find((r) => r.id === po.requirement_id)!;
    expect(row.pos.map((p) => p.id)).toEqual([po.id]);
    expect(row.material).toBe('Steel');
    expect(row.ordered).toBe(po.grand_total);
    expect(row.stage).toBe('Partially Received');
    // Owed only once the vendor's invoice is logged, at the invoice amount (Changes.pdf 5.3)
    expect(row.outstanding).toBe(0);
    // Every requirement appears, whether or not a PO was raised
    expect(rows.filter((r) => r.requirement).length).toBe(dbStore.getRequirements().length);
  });

  it('includes POs raised without a requirement, so nothing bought is missing', () => {
    const withoutRequirement = dbStore.getPOs().filter((p) => !p.requirement_id);
    const rows = buildPurchaseRows(allData());
    withoutRequirement.forEach((po) => expect(rows.some((r) => r.id === po.id && !r.requirement)).toBe(true));
  });

  it('filters by site, material, stage and search text', () => {
    const po = createTwoLinePO({ category: 'Cement' });
    const rows = buildPurchaseRows(allData());

    expect(filterPurchaseRows(rows, { ...ALL, siteId: po.site_id }).every((r) => r.siteId === po.site_id)).toBe(true);
    expect(filterPurchaseRows(rows, { ...ALL, material: 'Cement' }).some((r) => r.id === po.requirement_id)).toBe(true);
    expect(filterPurchaseRows(rows, { ...ALL, material: 'Diesel' }).some((r) => r.id === po.requirement_id)).toBe(false);
    expect(filterPurchaseRows(rows, { ...ALL, stage: 'PO Issued' }).every((r) => r.stage === 'PO Issued')).toBe(true);
    expect(filterPurchaseRows(rows, { ...ALL, search: po.po_number.toLowerCase() }).map((r) => r.id)).toEqual([po.requirement_id]);
    expect(filterPurchaseRows(rows, { ...ALL, search: po.vendor_name }).some((r) => r.id === po.requirement_id)).toBe(true);
  });

  it('groups site-wise or material-wise with totals that add up to the overall total', () => {
    createTwoLinePO();
    createTwoLinePO({ siteIndex: 1, category: 'Cement' });
    const rows = buildPurchaseRows(allData());
    const total = totalsOf(rows);

    for (const by of ['site', 'material'] as const) {
      const groups = groupPurchaseRows(rows, by);
      expect(groups.reduce((n, g) => n + g.totals.count, 0)).toBe(total.count);
      expect(groups.reduce((n, g) => n + g.totals.ordered, 0)).toBeCloseTo(total.ordered);
    }
    const bySite = groupPurchaseRows(rows, 'site');
    expect(bySite.every((g) => g.rows.every((r) => r.siteId === g.key))).toBe(true);
  });
});

describe('the trail of one purchase', () => {
  it('shows every step of every PO raised for the requirement, oldest first, with who did it', () => {
    const po = createTwoLinePO();
    const steel = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }])).grns;
    // A second PO for the same requirement, delivered straight to site without a challan
    const second = dbStore.createPO({ ...po, po_number: undefined as never, items: [po.items[1]], grand_total: 472000, challan_required: false, created_by_name: 'Alok' } as never);
    dbStore.receivePODirect(second.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'cement', qty_received: 1000 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    dbStore.addInvoice(
      { invoice_number: 'JSPL/9', po_id: po.id, po_number: po.po_number, site_id: po.site_id, site_name: po.site_name, vendor_id: po.vendor_id, vendor_name: po.vendor_name, date: '2026-12-06', amount: 708000, status: 'Payment Ready', grn_ids: steel.map((g) => g.id), uploaded_by_id: 'user-pur-1', uploaded_by_name: 'Alok' } as never,
      'Alok',
      'purchaser'
    );
    // The invoiced steel bill (the cement row, received with no invoice yet, owes ₹4,72,000 and is not paid here)
    const task = dbStore.getPayments().find((p) => p.po_id === po.id && p.bill_number === 'JSPL/9')!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 708000, 'NEFT/RTGS', 'UTR-TRAIL', '', false, 'Alok');

    const row = buildPurchaseRows(allData()).find((r) => r.id === po.requirement_id)!;
    expect(row.pos).toHaveLength(2);
    const trail = purchaseTimeline(row, allData());
    const steps = trail.map((e) => `${e.title}${e.by ? ` by ${e.by}` : ''}`);
    expect(steps).toEqual(
      expect.arrayContaining([
        'Requirement raised by Raju Goyal',
        'Requirement approved by Yogesh Sir',
        'PO raised by Purchaser',
        'PO raised by Alok',
        'Challan dispatched by Purchaser',
        'Received at site by Raju Goyal',
        'Vendor invoice uploaded by Alok',
        'Payment approved by Karan',
        'Paid in full by Alok',
      ])
    );
    // The PO received without a challan shows its receipt too
    const receipts = trail.filter((e) => e.step === 'grn');
    expect(receipts.some((e) => /without a challan/.test(e.detail))).toBe(true);
    expect(receipts.some((e) => /against challan/.test(e.detail))).toBe(true);
    expect(trail.find((e) => e.title === 'Paid in full')?.detail).toMatch(/UTR-TRAIL/);
    // In order: the request comes first and the payment last
    expect(trail[0].step).toBe('requirement');
    expect(trail[trail.length - 1].title).toBe('Paid in full');
    expect([...trail].sort(trailOrder)).toEqual(trail);
  });

  it('a purchase raised without a requirement starts at its PO', () => {
    const template = createTwoLinePO();
    const po = dbStore.createPO({ ...template, requirement_id: undefined, po_number: undefined, is_inhouse_store: true, created_by_name: 'Store' } as never);
    const row = buildPurchaseRows(allData()).find((r) => r.id === po.id)!;
    const trail = purchaseTimeline(row, allData());
    expect(trail[0].step).toBe('po');
    expect(trail[0].by).toBe('Store');
    expect(trail.some((e) => e.step === 'requirement')).toBe(false);
  });
});

describe('which purchases the Owner sees for a period', () => {
  const none = { challans: [], grns: [], invoices: [], payments: [] };
  const po = (id: string, status: 'Issued' | 'Received' | 'Cancelled') => ({ id, status });
  const settledRecords = {
    ...none,
    invoices: [{ po_id: 'po-1' }],
    payments: [{ po_id: 'po-1', status: 'Paid' as const, amount_to_pay: 1000, amount_paid: 1000 }],
  };

  it('a purchase is open until nothing is owed and nothing is left to do', () => {
    // Waiting on the Purchase Head, or approved with no PO yet
    expect(isPurchaseOpen({ status: 'Submitted' }, [], none, 0)).toBe(true);
    expect(isPurchaseOpen({ status: 'Approved' }, [], none, 0)).toBe(true);
    // Received but not billed, or billed and owed
    expect(isPurchaseOpen({ status: 'Approved' }, [po('po-1', 'Received')], none, 0)).toBe(true);
    expect(isPurchaseOpen({ status: 'Approved' }, [po('po-1', 'Received')], settledRecords, 500)).toBe(true);
    // A second PO still on its way keeps it open
    expect(isPurchaseOpen({ status: 'Approved' }, [po('po-1', 'Received'), po('po-2', 'Issued')], settledRecords, 0)).toBe(true);
    // Its only PO cancelled: the requirement still needs one
    expect(isPurchaseOpen({ status: 'Approved' }, [po('po-1', 'Cancelled')], none, 0)).toBe(true);

    // Finished: rejected, settled, or a PO without a requirement that was cancelled
    expect(isPurchaseOpen({ status: 'Rejected' }, [], none, 0)).toBe(false);
    expect(isPurchaseOpen({ status: 'Approved' }, [po('po-1', 'Received')], settledRecords, 0)).toBe(false);
    expect(isPurchaseOpen({ status: 'Approved' }, [po('po-1', 'Received'), po('po-2', 'Cancelled')], settledRecords, 0)).toBe(false);
    expect(isPurchaseOpen(undefined, [po('po-1', 'Cancelled')], none, 0)).toBe(false);
  });

  it('an open requirement from an earlier month is counted apart from the period; a finished one shows only in its own (Karan, 23 Dec)', () => {
    const earlier = addDaysToDateKey(monthStartOf(todayDateKey()), -20);
    dbStore.setAllowPastRequirementDates(true, { name: 'Karan', role: 'director' });
    const waiting = dbStore.createRequirement({
      site_id: 'site-odi',
      site_name: 'OD-01 Narbhangpur Odisha',
      item_category: 'Cement',
      input_mode: 'photo',
      item_details: { item_name: 'OPC 53', quantity: 100, unit: 'Bags' },
      priority: 'normal',
      required_by_date: addDaysToDateKey(earlier, 7),
      requirement_date: earlier,
      requested_by_id: 'user-engineer',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9826100099',
      status: 'Submitted',
    }, 'director');
    const thisMonth = (date: string) => date.slice(0, 10) >= monthStartOf(todayDateKey());

    let shown = purchaseRowsForPeriod(buildPurchaseRows(allData()), thisMonth);
    expect(shown.inPeriod.some((r) => r.id === waiting.id)).toBe(false);
    expect(shown.openFromOutside.some((r) => r.id === waiting.id)).toBe(true);

    dbStore.updateRequirementStatus(waiting.id, 'Rejected', 'Not needed', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    shown = purchaseRowsForPeriod(buildPurchaseRows(allData()), thisMonth);
    expect([...shown.inPeriod, ...shown.openFromOutside].some((r) => r.id === waiting.id)).toBe(false);
    expect(purchaseRowsForPeriod(buildPurchaseRows(allData()), (d) => d.slice(0, 10) === earlier).inPeriod.some((r) => r.id === waiting.id)).toBe(true);
  });
});
