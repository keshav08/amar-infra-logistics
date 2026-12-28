import { describe, expect, it } from 'vitest';
import { EXPORT_LISTS, exportChoices, exportFile, exportParts, exportRows, exportSheets, exportTables, FREIGHT, sumExport, type ExportListId, type ExportPicks, type ExportRequest } from '@/lib/dashboard-export';
import { FIGURE_LISTS, figureListSheet, figureRows, figureSheets, MONTH_LISTS } from '@/lib/dashboard-lists';
import { totalAmount, totalQty, type DashboardData } from '@/lib/dashboard-rows';
import { dayReport, daySheets, siteDayPdf } from '@/lib/day-report';
import type { AdvancePaymentRecord, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, SiteMaster, SiteRequirement, VendorMaster } from '@/types';
import { xlsxToCsv } from '@/lib/xlsx-reader';
import { xlsxBytes } from '@/lib/xlsx-writer';

/** The Downloads screen of the Director's Home (25 Dec). "Today" is 24 Dec 2026. */
const TODAY = '2026-12-24';
const YEAR = { from: '2026-04-01', to: '2027-03-31' };
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const at = (day: string) => `${day}T05:00:00.000Z`;

const sites = [{ id: 's1', code: 'OD', name: 'Narbhangpur' }, { id: 's2', code: 'CG', name: 'Hatma' }].map((s) => ({ ...s, approval_status: 'Approved', active: true, allocated_budget: 0 })) as unknown as SiteMaster[];
const vendors = [{ id: 'v1', name: 'Shree Cement', assigned_owner: 'Yogesh', credit_days: 10 }, { id: 'v2', name: 'Indian Oil', assigned_owner: 'General' }] as unknown as VendorMaster[];
const line = (id: string, category: string, item: string, quantity: number, unit: string, rate: number, gst = 0, extra = {}) => ({ id, category, item_name: item, quantity, unit, rate, gst_percent: gst, amount: quantity * rate, freight_amount: 0, ...extra });
const po = (id: string, site: number, vendor: number, day: string, items: ReturnType<typeof line>[], total: number, extra: Partial<PurchaseOrder> = {}) =>
  ({ id, po_number: `PO-${id}`, po_date: day, created_at: at(day), status: 'Issued', site_id: `s${site}`, site_name: sites[site - 1].name, vendor_id: `v${vendor}`, vendor_name: vendors[vendor - 1].name, items, grand_total: total, ...extra }) as unknown as PurchaseOrder;

const mixed = po('1', 1, 1, '2026-12-10', [line('a', 'Cement', 'OPC 53', 10, 'Bags', 400, 18), line('b', 'Steel', 'TMT 12mm', 2, 'MT', 50000, 18)], 123220); // 4,720 + 1,18,000 + 500 freight
const cement = po('2', 2, 1, '2026-11-20', [line('a', 'cement', 'OPC 53', 5, 'Bags', 400)], 2000);
const diesel = po('3', 2, 2, '2026-12-12', [line('a', 'Diesel', 'Diesel', 100, 'L', 90, 0, { for_vehicle_number: 'CG-04-1' }), line('b', 'Diesel', 'Diesel', 1, 'KL', 90000, 0)], 99000);
const bill = (id: string, order: PurchaseOrder, day: string, amount: number) => ({ id, invoice_number: `B${id}`, po_id: order.id, po_number: order.po_number, site_id: order.site_id, site_name: order.site_name, vendor_id: order.vendor_id, vendor_name: order.vendor_name, date: day, amount, status: 'Pending', files: [], uploaded_by_name: 'Raju', created_at: at(day) }) as unknown as Invoice;
const pay = (inv: Invoice, paid: number) =>
  ({ id: `p${inv.id}`, po_id: inv.po_id, po_number: inv.po_number, site_id: inv.site_id, site_name: inv.site_name, vendor_id: inv.vendor_id, vendor_name: inv.vendor_name, grn_ids: [], bill_number: inv.invoice_number, invoice_number: inv.invoice_number, bill_amount: inv.amount, bill_date: inv.date, amount_to_pay: inv.amount, amount_paid: paid, paid_amount: paid, balance_outstanding: inv.amount - paid, advance_adjusted: 0, status: paid ? 'Partially Paid' : 'Approved', payment_mode: 'UPI', payment_date: '2026-12-20', utr_reference: 'UTR9', created_at: inv.created_at, updated_at: inv.created_at }) as unknown as PaymentRecord;
const bills = [bill('1', mixed, '2026-12-11', 100000), bill('2', cement, '2026-11-21', 2000)];

const data: DashboardData = {
  requirements: [
    { id: 'r1', site_id: 's1', site_name: 'Narbhangpur', item_category: 'Cement, Steel', categories: ['Cement', 'Steel'], items: [line('a', 'Cement', 'OPC 53', 10, 'Bags', 0), line('b', 'Steel', 'TMT 12mm', 2, 'MT', 0)], status: 'Submitted', requirement_date: '2026-12-09', requested_by_name: 'Raju', created_at: at('2026-12-09') },
  ] as unknown as SiteRequirement[],
  pos: [mixed, cement, diesel, po('9', 1, 1, '2026-12-10', [line('a', 'Cement', 'OPC 53', 1, 'Bags', 999)], 999, { status: 'Cancelled' })],
  grns: [{ id: 'g1', po_id: '1', po_number: 'PO-1', site_id: 's1', site_name: 'Narbhangpur', item_name: 'OPC 53', po_line_id: 'a', unit: 'Bags', qty_received: 10, discrepancy_flag: 'exact', received_date: '2026-12-11', received_by_name: 'Raju', created_at: at('2026-12-11') }] as unknown as GoodsReceiptNote[],
  challans: [], invoices: bills, payments: [pay(bills[0], 40000), pay(bills[1], 0)],
  advances: [{ id: 'adv', po_id: '3', po_number: 'PO-3', site_id: 's2', site_name: 'Hatma', vendor_id: 'v2', vendor_name: 'Indian Oil', amount: 500, status: 'Paid', payment_mode: 'Cash', paid_on: '2026-12-13', paid_at: at('2026-12-13'), approved_at: at('2026-12-13'), created_at: at('2026-12-13') }] as unknown as AdvancePaymentRecord[],
  returns: [{ id: 'ret', return_number: 'RET-1', po_id: '1', po_number: 'PO-1', vendor_id: 'v1', vendor_name: 'Shree Cement', site_id: 's1', site_name: 'Narbhangpur', status: 'Raised', debit_note_amount: 472, lines: [{ id: 'x', item_name: 'OPC 53', qty_returned: 1, unit: 'Bags' }], created_at: at('2026-12-14'), created_by_name: 'Raju' }] as unknown as PurchaseReturn[],
  creditNotes: [], vendors, sites,
  stock: [
    { key: 'k1', nameKey: 'tyre', store: 'T.D', item: 'Tyre', unit: 'Nos', inHand: 2, movements: [{ date: '2026-12-05', kind: 'in', qty: 6, ref: 'GRN-9' }, { date: '2026-12-06', kind: 'out', qty: 4, ref: 'CH-1', site: 'CG' }] },
    { key: 'k2', nameKey: 'rice', store: 'Mess', item: 'Rice', unit: 'Kg', inHand: 50, movements: [{ date: '2026-12-07', kind: 'out', qty: 5, ref: 'CH-2', site: 'OD' }] },
  ] as unknown as DashboardData['stock'],
  stockLevels: {}, stockCounts: [], settings: {}, awaitsOrder: () => true,
};
const ALL = EXPORT_LISTS.map((l) => l.id);
const ask = (extra: Partial<ExportRequest> = {}): ExportRequest => ({ lists: ALL, range: YEAR, picks: {}, by: [], ...extra });
const part = (id: ExportListId, extra: Partial<ExportRequest> = {}) => exportParts(data, ask({ ...extra, lists: [id] }), TODAY)[0];
const only = (picks: Record<string, string[]>): ExportPicks => Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, v.map((value) => ({ value, label: value }))]));

describe('the lists of the Downloads screen', () => {
  it('hold the same records and rupees as the lists of the End of month screen', () => {
    for (const id of ['raised', 'approved', 'orders', 'deliveries', 'payments', 'owed', 'stock-out', 'stock-in', 'stock-low', 'returns'] as const) {
      const screen = figureRows(data, id, DECEMBER, TODAY);
      const file = exportRows(data, id, DECEMBER, TODAY);
      expect([id, file.length, totalAmount(file)]).toEqual([id, screen.length, totalAmount(screen)]);
    }
    expect(totalAmount(exportRows(data, 'bills', DECEMBER, TODAY))).toBe(totalAmount(figureRows(data, 'billed', DECEMBER, TODAY)));
    const [file, screen] = [exportRows(data, 'diesel', DECEMBER, TODAY), figureRows(data, 'diesel', DECEMBER, TODAY)];
    expect([totalQty(file), totalAmount(file)]).toEqual([1100, 99000]);
    expect([totalQty(screen), totalAmount(screen)]).toEqual([1100, 99000]);
  });

  it('PO items add up to the POs, freight on a line of its own', () => {
    const items = exportRows(data, 'items', YEAR, TODAY);
    expect(totalAmount(items)).toBe(totalAmount(exportRows(data, 'orders', YEAR, TODAY)));
    expect(items.filter((r) => r.materials?.[0] === FREIGHT).map((r) => [r.po, r.amount])).toEqual([['PO-1', 500]]);
  });

  it('carry the material, creditor owner and reference of the PO and party behind them', () => {
    expect(exportRows(data, 'bills', YEAR, TODAY).map((r) => [r.number, r.po, r.owner, r.materials])).toEqual([['B2', 'PO-2', 'Yogesh', ['cement']], ['B1', 'PO-1', 'Yogesh', ['Cement', 'Steel']]]);
    expect(exportRows(data, 'deliveries', YEAR, TODAY)[0]).toMatchObject({ item: 'OPC 53', qty: 10, unit: 'Bags', materials: ['Cement'] });
    expect(exportRows(data, 'payments', YEAR, TODAY).map((r) => [r.kind, r.amount, r.status])).toEqual([['Advance', 500, 'Cash'], ['Bill payment', 40000, 'UPI']]);
    expect(exportRows(data, 'orders', YEAR, TODAY).find((r) => r.po === 'PO-3')?.owner).toBe('No creditor owner');
    expect(exportRows(data, 'raised', YEAR, TODAY)[0].item).toBe('OPC 53 10 Bags; TMT 12mm 2 MT');
  });
});

describe('filters', () => {
  it('any number of values of any number of filters; a name matches however it was capitalised', () => {
    expect(part('orders', { picks: only({ site: ['s2'] }) }).rows.map((r) => r.po)).toEqual(['PO-2', 'PO-3']);
    expect(part('orders', { picks: only({ site: ['s1', 's2'], party: ['shree cement'] }) }).rows.map((r) => r.po)).toEqual(['PO-2', 'PO-1']);
    expect(part('items', { picks: only({ material: ['cement'] }) }).rows.map((r) => r.amount)).toEqual([2000, 4720]);
    // A PO of cement and steel is found by either, whole
    expect(part('orders', { picks: only({ material: ['steel'] }) }).rows.map((r) => r.amount)).toEqual([123220]);
    expect(exportChoices(part('items').all, 'material').map((c) => c.label)).toEqual(['cement', 'Diesel', FREIGHT, 'Steel']);
  });

  it('a list that knows nothing of a filter is left out, and the file says why', () => {
    const request = ask({ lists: ['orders', 'stock-in'], picks: only({ party: ['indian oil'] }) });
    const parts = exportParts(data, request, TODAY);
    expect(parts.map((p) => [p.def.id, p.rows.length, p.missing])).toEqual([['orders', 1, []], ['stock-in', 0, ['party']]]);
    const sheets = exportSheets(parts, request, TODAY);
    expect(sheets.map((s) => s.name)).toEqual(['About', 'POs']);
    expect(sheets[0].rows.at(-1)).toEqual(['Received into Head Office stock', 'Left out', '', '', 'It has no party to filter by']);
  });
});

describe('adding up', () => {
  it('by up to three levels, each row counted once, the totals those of the records', () => {
    for (const def of EXPORT_LISTS) {
      const rows = exportRows(data, def.id, YEAR, TODAY);
      for (const a of def.has) for (const b of def.has) {
        const sums = sumExport(rows, a === b ? [a] : [a, b]);
        expect([def.id, a, b, sums.reduce((n, s) => n + s.count, 0), totalAmount(sums)]).toEqual([def.id, a, b, rows.length, totalAmount(rows)]);
      }
    }
  });

  it('site, then party, then month, in order', () => {
    expect(sumExport(exportRows(data, 'orders', YEAR, TODAY), ['site', 'party', 'month']).map((s) => [...s.labels, s.count, s.amount])).toEqual([
      ['Hatma', 'Indian Oil', 'Dec 2026', 1, 99000],
      ['Hatma', 'Shree Cement', 'Nov 2026', 1, 2000],
      ['Narbhangpur', 'Shree Cement', 'Dec 2026', 1, 123220],
    ]);
    const months = sumExport(exportRows(data, 'orders', YEAR, TODAY), ['month']).map((s) => s.labels[0]);
    expect(months).toEqual(['Nov 2026', 'Dec 2026']);
  });

  it('a bill of several materials is under "Several materials"; a quantity only where the unit is one', () => {
    expect(sumExport(exportRows(data, 'bills', YEAR, TODAY), ['material']).map((s) => [s.labels[0], s.amount])).toEqual([['cement', 2000], ['Several materials', 100000]]);
    expect(sumExport(exportRows(data, 'items', YEAR, TODAY), ['item']).map((s) => [s.labels[0], s.qty, s.unit])).toEqual([['Diesel', undefined, undefined], ['Freight, other charges and rounding', undefined, undefined], ['OPC 53', 15, 'Bags'], ['TMT 12mm', 2, 'MT']]);
    // A list is added up by the levels it has
    expect(part('stock-out', { by: ['party', 'store', 'site'] }).by).toEqual(['store', 'site']);
  });
});

describe('the files', () => {
  it('Excel: what it holds, then the totals and the records of each list, dates as dates', async () => {
    const request = ask({ lists: ['orders', 'stock-out'], by: ['site'] });
    const parts = exportParts(data, request, TODAY);
    const sheets = exportSheets(parts, request, TODAY);
    expect(sheets.map((s) => s.name)).toEqual(['About', 'POs added up', 'POs', 'Stock issued added up', 'Stock issued']);
    expect(sheets[2].rows[1][0]).toEqual({ day: '2026-11-20' });
    expect(sheets[2].rows.at(-1)).toContain(224220);
    expect((await xlsxToCsv(xlsxBytes([sheets[2]]))).split('\n')[1]).toMatch(/^2026-11-20,PO-2,Hatma,Shree Cement,Yogesh,/);
    expect(exportFile(parts, request, 'xlsx', TODAY)?.name).toBe('AmarInfra_Data_2026-04-01_to_2027-03-31.xlsx');
  });

  it('PDF: every list in one file, its pages numbered once', () => {
    const request = ask({ by: ['site', 'month'] });
    const parts = exportParts(data, request, TODAY);
    const pdf = new TextDecoder('latin1').decode(exportFile(parts, request, 'pdf', TODAY)!.bytes);
    const pages = pdf.match(/\/Type \/Page\b/g)!.length;
    expect(pages).toBe(exportTables(parts, YEAR, TODAY).length);
    expect(pdf.match(new RegExp(`Page \\d+ of ${pages}\\b`, 'g'))).toHaveLength(pages);
  });

  it('CSV: one table as a .csv, more as a zip; nothing to save when nothing matches', () => {
    const one = ask({ lists: ['orders'] });
    const file = exportFile(exportParts(data, one, TODAY), one, 'csv', TODAY)!;
    expect(file.name).toBe('AmarInfra_Purchase_orders_2026-04-01_to_2027-03-31.csv');
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(file.bytes)).toMatch(/^\uFEFFPO date,PO,Site/);
    expect(exportFile(exportParts(data, ask(), TODAY), ask(), 'csv', TODAY)?.name).toMatch(/^AmarInfra_Data_.*\.zip$/);
    const none = ask({ lists: ['orders'], picks: only({ party: ['nobody'] }) });
    expect(exportFile(exportParts(data, none, TODAY), none, 'xlsx', TODAY)).toBeUndefined();
  });
});

describe('Excel and PDF on the other screens', () => {
  it('a list behind a figure, a day, a site’s day and a month hold what their screens show', () => {
    const sheet = figureListSheet({ def: FIGURE_LISTS.orders, rows: figureRows(data, 'orders', DECEMBER, TODAY), oneDayList: false });
    expect(sheet.rows[0]).toEqual(['Date', 'Purchase order', 'Site', 'Party', 'Item', 'Quantity', 'Unit', 'Rate before GST (Rs.)', 'Item amount (Rs.)', 'PO amount (Rs.)', 'Paid (Rs.)', 'Outstanding (Rs.)']);
    expect(sheet.rows.at(-1)?.slice(0, 10)).toEqual(['Total of 2', '', '', '', '', '', '', '', '', 222220]);
    // A line for each item; the PO's own money is only on its first line, so a sum in Excel is right
    const orders = figureRows(data, 'orders', DECEMBER, TODAY);
    const body = sheet.rows.slice(1, -1);
    expect(body).toHaveLength(orders.reduce((n, r) => n + r.lines!.length, 0));
    expect(body.reduce((n, r) => n + (Number(r[9]) || 0), 0)).toBe(222220);
    expect(body.every((r) => /^PO-/.test(String(r[1])) && Boolean(r[4]))).toBe(true);
    const day = daySheets(data, dayReport(data, '2026-12-11', TODAY), TODAY);
    expect(day.map((s) => s.name)).toEqual(['Day', 'Raised', 'Approved', 'Purchase orders', 'Deliveries', 'Invoices', 'Payments']);
    expect(day[5].rows.at(-1)).toContain(100000);
    expect(siteDayPdf(data, 's1', '2026-12-11', TODAY)!.getNumberOfPages()).toBe(2);
    expect(siteDayPdf(data, 's2', '2026-12-11', TODAY)).toBeUndefined();
    expect(figureSheets(data, MONTH_LISTS, DECEMBER, TODAY)).toHaveLength(MONTH_LISTS.length);
  });
});
