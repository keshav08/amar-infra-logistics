import { describe, expect, it } from 'vitest';
import { figureRows } from '@/lib/dashboard-lists';
import { exportRows } from '@/lib/dashboard-export';
import { oneDay, type DashboardData } from '@/lib/dashboard-rows';
import { dayReport, siteDay } from '@/lib/day-report';
import { monthlyReport } from '@/lib/monthly-report';
import { siteSpendLines, spendBySite } from '@/lib/site-spend';
import { atStorePlaces, placeNameOf, poPlaceName } from '@/lib/store-places';
import type { GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, SiteMaster } from '@/types';

/** Karan, 28 Dec: what is bought for the store must not show as Head Office. "Today" is 28 Dec 2026. */
const DAY = '2026-12-28';
const HO = { id: 'site-ho', code: 'HO', name: 'Head Office', approval_status: 'Approved', active: true, allocated_budget: 0 } as unknown as SiteMaster;
const po = (id: string, amount: number, stock_store?: PurchaseOrder['stock_store']) =>
  ({
    id, po_number: `PO-${id}`, po_date: DAY, created_at: `${DAY}T05:00:00.000Z`, status: 'Received', site_id: HO.id, site_name: HO.name, vendor_id: 'v1', vendor_name: 'Badri Narayan', grand_total: amount, stock_store,
    items: [{ id: 'l1', item_name: 'POHA', category: 'Mess Item', quantity: 1, unit: 'Kg', rate: amount, gst_percent: 0, amount, freight_amount: 0 }],
  }) as unknown as PurchaseOrder;
const ofPO = (p: PurchaseOrder) => ({ po_id: p.id, po_number: p.po_number, site_id: p.site_id, site_name: p.site_name, vendor_id: p.vendor_id, vendor_name: p.vendor_name, created_at: `${DAY}T06:00:00.000Z` });
const [mess, main, office] = [po('mess', 300, 'Mess'), po('main', 200, 'Main'), po('office', 50)];
const grn = { ...ofPO(mess), id: 'g1', item_name: 'POHA', po_line_id: 'l1', unit: 'Kg', qty_received: 1, received_date: DAY, discrepancy_flag: 'exact' } as unknown as GoodsReceiptNote;
const bill = { ...ofPO(mess), id: 'i1', invoice_number: 'B1', date: DAY, amount: 300, status: 'Pending', files: [] } as unknown as Invoice;
const paid = { ...ofPO(mess), id: 'p1', invoice_number: 'B1', bill_number: 'B1', bill_amount: 300, bill_date: DAY, amount_to_pay: 300, amount_paid: 300, paid_amount: 300, status: 'Paid', payment_date: DAY, payment_mode: 'Cash', grn_ids: [] } as unknown as PaymentRecord;
const saved = (pos = [mess, main, office]): DashboardData => ({
  requirements: [], pos, grns: [grn], challans: [], invoices: [bill], payments: [paid], advances: [], returns: [], creditNotes: [], vendors: [], sites: [HO], stock: [], stockLevels: {}, stockCounts: [], settings: {}, awaitsOrder: () => false,
}) as unknown as DashboardData;

describe('what is bought for our own store', () => {
  it('shows at the store in every list, and only Head Office’s own stays there', () => {
    const data = atStorePlaces(saved());
    expect(figureRows(data, 'orders', oneDay(DAY), DAY).map((r) => r.site).sort()).toEqual(['For store (Main)', 'For store (Mess)', 'Head Office']);
    for (const list of ['deliveries', 'bills', 'payments'] as const) expect(figureRows(data, list, oneDay(DAY), DAY).map((r) => r.site), list).toEqual(['For store (Mess)']);
    expect(exportRows(data, 'items', oneDay(DAY), DAY).map((r) => r.site).sort()).toEqual(['For store (Main)', 'For store (Mess)', 'Head Office']);
  });

  it('is added up on its own line, and the totals stay the same', () => {
    const data = atStorePlaces(saved());
    const report = dayReport(data, DAY, DAY);
    expect(report.sites.map((s) => [s.site, s.ordered])).toEqual([['For store (Mess)', 300], ['For store (Main)', 200], ['Head Office', 50]]);
    expect(report.stages.find((s) => s.id === 'orders')?.amount).toBe(550);
    expect(report.quietSites).toBe(0);
    expect(siteDay(data, 'store:Mess', DAY, DAY)).toMatchObject({ site: 'For store (Mess)', ordered: { count: 1, amount: 300 }, received: { count: 1 }, paid: { amount: 300 } });
    const spend = spendBySite(siteSpendLines(data));
    expect([spend.get('store:Mess')?.spend, spend.get('store:Main')?.spend, spend.get(HO.id)?.spend]).toEqual([300, 200, 50]);
    expect(monthlyReport(data, '2026-12').bySite.map((s) => [s.name, s.amount])).toEqual([['For store (Mess)', 300], ['For store (Main)', 200], ['Head Office', 50]]);
  });

  it('leaves the saved records alone, and data without a store purchase as it is', () => {
    const before = saved();
    atStorePlaces(before);
    expect(before.pos[0]).toMatchObject({ site_id: HO.id, site_name: 'Head Office' });
    expect(before.sites).toEqual([HO]);
    const none = saved([office]);
    expect(atStorePlaces(none)).toBe(none);
  });

  it('names a bill, payment or receipt by its PO', () => {
    const byId = new Map([mess, office].map((p) => [p.id, p]));
    expect(placeNameOf(paid, byId)).toBe('For store (Mess)');
    expect(placeNameOf({ po_id: 'office', site_name: 'Head Office' }, byId)).toBe('Head Office');
    expect(placeNameOf({ site_name: 'Hatma' }, byId)).toBe('Hatma');
    expect(poPlaceName(po('td', 1, 'T.D'))).toBe('For store (T.D)');
  });
});
