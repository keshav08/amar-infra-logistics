import { describe, expect, it } from 'vitest';
import { choicesOf, FIGURE_LISTS, figureListPdf, figureRows, filterRows, footCells, laidOut, OTHER_SITES, summaryText } from '@/lib/dashboard-lists';
import { oneDay, owedAt, paymentRows, billRows, totalAmount, type DashboardData } from '@/lib/dashboard-rows';
import { creditorsForOwner } from '@/lib/creditors-view';
import { dayName, dayReport, dayReportPdf, daySheets, siteDay } from '@/lib/day-report';
import { highlightSheets } from '@/lib/key-highlights';
import { monthOverview, monthOverviewPdf, monthRange, rateChange } from '@/lib/month-overview';
import { monthlyReport } from '@/lib/monthly-report';
import { dailyPurchases, monthlyByOwner } from '@/lib/purchase-reports';
import type { AdvancePaymentRecord, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, SiteMaster, SiteRequirement, VendorCreditNote, VendorMaster } from '@/types';

/** The Director's End of day and End of month screens. "Today" is 24 Dec 2026. */
const TODAY = '2026-12-24';
const at = (day: string, time = '05:00') => `${day}T${time}:00.000Z`;

const sites = [
  { id: 's1', code: 'OD-01', name: 'Narbhangpur', approval_status: 'Approved', active: true, allocated_budget: 10000 },
  { id: 's2', code: 'CG-03', name: 'Hatma', approval_status: 'Approved', active: true, allocated_budget: 0 },
  { id: 's3', code: 'RJN', name: 'Rajnandgaon', approval_status: 'Approved', active: true, allocated_budget: 0 },
] as unknown as SiteMaster[];
const vendors = [
  { id: 'v1', name: 'Shree Cement', credit_days: 10 },
  { id: 'v2', name: 'Indian Oil' },
] as unknown as VendorMaster[];
const vendorName = (n: number) => vendors[n - 1].name;
const siteName = (n: number) => sites[n - 1].name;

const requirement = (id: string, site: number, day: string, extra: Partial<SiteRequirement> = {}) =>
  ({ id, site_id: `s${site}`, site_name: siteName(site), item_category: 'Cement', input_mode: 'typed', items: [{ id: 'l', category: 'Cement', item_name: 'OPC 53', quantity: 40, unit: 'Bags' }], status: 'Submitted', requirement_date: day, requested_by_name: 'Raju', created_at: at(day), updated_at: at(day), ...extra }) as unknown as SiteRequirement;
const po = (id: string, site: number, vendor: number, day: string, quantity: number, rate: number, extra: Partial<PurchaseOrder> = {}) =>
  ({
    id, po_number: `PO-${id}`, po_date: day, created_at: at(day), updated_at: at(day), status: 'Issued', site_id: `s${site}`, site_name: siteName(site), vendor_id: `v${vendor}`, vendor_name: vendorName(vendor), created_by_name: 'Purchaser',
    grand_total: quantity * rate, items: [{ id: 'l1', item_name: 'OPC 53 Cement', category: 'Cement', quantity, unit: 'Bags', rate, gst_percent: 0, amount: quantity * rate, freight_amount: 0 }], ...extra,
  }) as unknown as PurchaseOrder;
const grn = (id: string, order: PurchaseOrder, day: string, qty: number, extra: Partial<GoodsReceiptNote> = {}) =>
  ({ id, po_id: order.id, po_number: order.po_number, site_id: order.site_id, site_name: order.site_name, item_name: 'OPC 53 Cement', po_line_id: 'l1', unit: 'Bags', qty_received: qty, discrepancy_flag: 'exact', received_date: day, received_by_name: 'Raju', created_at: at(day, '07:45'), ...extra }) as unknown as GoodsReceiptNote;
const invoice = (id: string, order: PurchaseOrder, logged: string, amount: number, extra: Partial<Invoice> = {}) =>
  ({ id, invoice_number: `B-${id}`, po_id: order.id, po_number: order.po_number, site_id: order.site_id, site_name: order.site_name, vendor_id: order.vendor_id, vendor_name: order.vendor_name, date: logged, amount, status: 'Pending', files: [], uploaded_by_name: 'Purchaser', created_at: at(logged, '10:00'), ...extra }) as unknown as Invoice;
const payment = (id: string, inv: Invoice, extra: Partial<PaymentRecord> = {}) =>
  ({ id: `pay-${id}`, po_id: inv.po_id, po_number: inv.po_number, site_id: inv.site_id, site_name: inv.site_name, vendor_id: inv.vendor_id, vendor_name: inv.vendor_name, grn_ids: [], bill_number: inv.invoice_number, invoice_number: inv.invoice_number, bill_amount: inv.amount, bill_date: inv.date, amount_to_pay: inv.amount, amount_paid: 0, balance_outstanding: inv.amount, advance_adjusted: 0, status: 'Pending', created_at: inv.created_at, updated_at: inv.created_at, ...extra }) as unknown as PaymentRecord;

const poA = po('A', 1, 1, TODAY, 10, 500); // 5,000 today at Narbhangpur
const poB = po('B', 2, 2, TODAY, 4, 250); // 1,000 today at Hatma
const poC = po('C', 1, 1, '2026-12-23', 10, 400, { status: 'Received', delivery_date: '2026-12-23' }); // 4,000 yesterday
const poN = po('N', 1, 1, '2026-11-20', 10, 380, { status: 'Received', delivery_date: '2026-11-21' }); // 3,800 in November
const poDue = po('D', 1, 2, '2026-12-20', 10, 100, { status: 'Partially Received', delivery_date: '2026-12-25' });
const billC = invoice('C', poC, TODAY, 4000);
const billN = invoice('N', poN, '2026-11-25', 3800);
const paidN = payment('N', billN, {
  status: 'Partially Paid', amount_paid: 3000, paid_amount: 3000, tds_amount: 100, balance_outstanding: 700, payment_mode: 'NEFT/RTGS', payment_date: TODAY,
  payment_parts: [{ amount: 1000, date: '2026-11-28', mode: 'Cash', at: at('2026-11-28') }, { amount: 2000, tds_amount: 100, date: TODAY, mode: 'NEFT/RTGS', at: at(TODAY, '11:15'), paid_by: 'Accounts' }],
});

function data(extra: Partial<DashboardData> = {}): DashboardData {
  return {
    requirements: [
      requirement('R1', 1, TODAY), requirement('R2', 2, TODAY, { status: 'Approved', approval_date: TODAY, reviewed_at: at(TODAY, '06:00'), reviewed_by: 'Karan', po_id: 'B' }), requirement('R3', 1, '2026-12-23'),
      requirement('R4', 1, TODAY, { status: 'Draft' }), requirement('R5', 1, TODAY, { status: 'Rejected', reviewed_at: at(TODAY) }),
    ],
    pos: [poA, poB, poC, poN, poDue, po('X', 1, 1, TODAY, 1, 999, { status: 'Cancelled' }), po('P', 2, 1, TODAY, 1, 777, { status: 'Pending Approval' })],
    grns: [grn('G1', poC, TODAY, 6), grn('G2', poC, TODAY, 4, { discrepancy_flag: 'short', created_at: at(TODAY, '09:00') }), grn('G3', poN, '2026-11-21', 10), grn('G4', poDue, '2026-12-22', 3)],
    challans: [],
    invoices: [billC, billN],
    payments: [payment('C', billC), paidN],
    advances: [
      { id: 'adv1', po_id: 'A', po_number: 'PO-A', site_id: 's1', site_name: 'Narbhangpur', vendor_id: 'v1', vendor_name: 'Shree Cement', amount: 500, status: 'Paid', payment_mode: 'UPI', paid_on: TODAY, paid_at: at(TODAY, '12:00'), approved_at: at(TODAY), created_at: at(TODAY) },
      { id: 'adv2', po_id: 'B', po_number: 'PO-B', site_id: 's2', site_name: 'Hatma', vendor_id: 'v2', vendor_name: 'Indian Oil', amount: 200, status: 'Approved', payment_mode: 'UPI', approved_at: at(TODAY), created_at: at(TODAY) },
    ] as unknown as AdvancePaymentRecord[],
    returns: [],
    creditNotes: [],
    vendors,
    sites,
    stock: [],
    stockLevels: {},
    stockCounts: [],
    settings: {},
    awaitsOrder: () => false,
    ...extra,
  };
}

describe('end of day', () => {
  const report = dayReport(data(), TODAY, TODAY);
  const stage = (id: string) => report.stages.find((s) => s.id === id)!;

  it('counts each step on the day it is dated, against the day before', () => {
    expect(report.stages.map((s) => [s.id, s.count, s.amount])).toEqual([
      ['raised', 3, undefined], ['approved', 1, undefined], ['orders', 2, 6000], ['deliveries', 2, 4000], ['bills', 1, 4000], ['payments', 2, 2500],
    ]);
    expect(stage('raised')).toMatchObject({ change: '2 more', note: 'from 2 sites' });
    expect(stage('orders').change).toBe('₹2,000 more');
    expect(stage('approved')).toMatchObject({ note: '2 still waiting', noteWaits: true });
  });

  it("agrees with the Reports tab's daily purchase summary", () => {
    const d = data();
    expect(stage('orders').amount).toBe(dailyPurchases({ pos: d.pos, payments: d.payments, vendors: d.vendors }, TODAY).total);
  });

  it('every figure is the sum of the list it opens', () => {
    for (const s of report.stages) {
      const rows = figureRows(data(), s.id, oneDay(TODAY), TODAY);
      expect(rows).toHaveLength(s.count);
      if (s.amount !== undefined) expect(totalAmount(rows)).toBe(s.amount);
    }
  });

  it('adds up site by site to the same totals, and counts the quiet sites', () => {
    expect(report.sites.map((s) => s.site)).toEqual(['Narbhangpur', 'Hatma']);
    const sum = (key: 'raised' | 'ordered' | 'received' | 'paid' | 'toApprove') => report.sites.reduce((n, s) => n + s[key], 0);
    expect([sum('raised'), sum('ordered'), sum('received'), sum('paid')]).toEqual([3, 6000, 4000, 2500]);
    expect(sum('toApprove')).toBe(report.toApprove);
    expect(report.quietSites).toBe(1);
  });

  it('splits the money paid by how it went, with advances and TDS', () => {
    expect(report.paid).toMatchObject({ amount: 2500, payments: 2, parties: 1, advances: 500, tds: 100 });
    expect(report.paid.modes).toEqual([{ mode: 'NEFT/RTGS', count: 1, amount: 2000 }, { mode: 'UPI', count: 1, amount: 500 }]);
  });

  it('says what is still open now, and keeps the lines that are clear', () => {
    const line = (id: string) => report.waiting.find((l) => l.id === id)!;
    expect([line('requirements').count, line('pos').count, line('bills').count]).toEqual([2, 1, 1]);
    expect(line('requirements').note).toBe('Oldest has waited 1 day');
    expect(line('bills').note).toBe('₹4,000');
    expect(line('invoices').count).toBe(1); // PO-D: goods in, no bill
    expect(line('overdue')).toMatchObject({ count: 1, note: '₹700', late: true }); // due 5 Dec
    expect(line('late')).toMatchObject({ count: 0, note: 'None late' });
  });

  it('lists what happened in order, with a time only where it was entered that day', () => {
    const times = report.events.map((e) => e.at ?? '~');
    expect([...times].sort()).toEqual(times);
    const orders = report.events.filter((e) => e.kind === 'Purchase order').map((e) => e.text);
    expect(orders.length).toBeGreaterThan(0);
    for (const text of orders) expect(text).toMatch(/, [\d,.]+ \S+ at ₹/); // quantity then rate, with one "at"
    for (const text of orders) expect(text).not.toContain(', at ');
    expect(report.events.find((e) => e.kind === 'Payment')?.text).toContain('₹2,000, Shree Cement');
  });

  it('an earlier day shows what was entered then, and nothing about now', () => {
    const past = dayReport(data(), '2026-12-23', TODAY);
    expect(past.stages.map((s) => s.count)).toEqual([1, 0, 1, 0, 0, 0]);
    expect(past.isToday).toBe(false);
    expect(past.stages.find((s) => s.id === 'approved')!.note).toBeUndefined();
    expect(past.owed.due).toBeUndefined();
    // Before today's bill of 4,000, today's payment of 2,000 with 100 TDS, and today's approved advance
    expect(past.owed.total).toBe(2800);
  });

  it("one site's day: its own entries, its budget and what comes tomorrow", () => {
    const day = siteDay(data(), 's1', TODAY, TODAY);
    expect(day).toMatchObject({ site: 'Narbhangpur', raised: { count: 2, waiting: 1 }, ordered: { count: 1, amount: 5000 }, received: { count: 2, amount: 4000, short: 1 }, paid: { count: 2, amount: 2500 } });
    expect(day.budgetUsedPct).toBe(138); // 5,000 + 4,000 + 3,800 + 1,000 of 10,000
    expect(day.expected).toEqual([{ id: 'D#0', goods: '7 Bags OPC 53 Cement', from: 'Indian Oil, PO-D' }]);
    expect(day.waiting).toEqual({ toApprove: 3, late: 0, invoices: 1 });
    expect(day.events.every((e) => e.siteId === 's1')).toBe(true);
    expect(siteDay(data(), 's2', '2026-12-23', TODAY).expected).toBeUndefined();
  });

  it('names a requirement sent as a slip photo by the person it went to, and never leaves the item blank', () => {
    const slip = (id: string, extra: Partial<SiteRequirement> = {}) => requirement(id, 1, TODAY, { item_category: '', categories: [], items: [], input_mode: 'photo', purchase_person_name: 'Yogesh Sir', ...extra });
    const line = (id: string, item_name: string) => ({ id, category: '', item_name, quantity: 2, unit: 'Nos' });
    const d = data({
      requirements: [
        slip('P1', { status: 'Approved', approval_date: TODAY, reviewed_at: at(TODAY, '06:00'), reviewed_by: 'Karan' }),
        slip('P2', { purchase_person_name: undefined }),
        slip('P3', { input_mode: 'typed', items: [line('1', 'Binding wire'), line('2', 'Cover block'), line('3', 'Nails')] }),
      ],
    });
    const slips = dayReport(d, TODAY, TODAY);
    const texts = slips.events.filter((e) => e.kind === 'Requirement' || e.kind === 'Approval').map((e) => e.text);
    expect(texts.sort()).toEqual([
      'Requirement approved: For Yogesh Sir, Quantity on the slip photo. Narbhangpur.',
      'Requirement raised: 3 materials (Binding wire, Cover block, Nails). Narbhangpur.',
      'Requirement raised: For Yogesh Sir, Quantity on the slip photo. Narbhangpur.',
      'Requirement raised: Material, Quantity on the slip photo. Narbhangpur.',
    ]);
    expect(dayReportPdf(slips).output()).not.toContain('raised: ,');
  });

  it('prints', () => {
    const text = dayReportPdf(report).output();
    for (const word of ['END OF DAY', '24 Dec 2026', 'Purchase orders', 'Narbhangpur', 'Still waiting', '6,000.00']) expect(text).toContain(word);
    expect(dayName(TODAY)).toBe('Thursday, 24 December 2026');
  });
});

describe('key highlights (Sunny, 26 Dec)', () => {
  const brief = (list: { id: string; title: string; text: string }[]) => Object.fromEntries(list.map((h) => [h.id, `${h.title} | ${h.text}`]));

  it('of a day: what needs attention first, then the largest order and payment', () => {
    const { highlights } = dayReport(data(), TODAY, TODAY);
    expect(highlights.map((h) => h.id)).toEqual(['short', 'rate-up', 'overdue', 'approve', 'largest-order', 'largest-payment']);
    expect(brief(highlights)).toEqual({
      short: '1 delivery came short | 4 Bags OPC 53 Cement, PO-C, Narbhangpur.',
      'rate-up': 'OPC 53 Cement cost 25% more than last time | ₹500 per Bags from Shree Cement, against ₹400 on 23 Dec 2026: ₹1,000 more on this order, before GST.',
      overdue: '₹700 is overdue to parties | 1 bill past the credit days.',
      approve: '4 waiting for approval | 2 requirements, 1 purchase order, 1 bill.',
      'largest-order': 'Largest order: ₹5,000 | Shree Cement, for Narbhangpur. 83% of the ₹6,000 ordered.',
      'largest-payment': 'Largest payment: ₹2,000 | Shree Cement, for Narbhangpur. 80% of the ₹2,500 paid.',
    });
  });

  it('of an earlier day: nothing about what is open now, and none on a day with no entries', () => {
    expect(dayReport(data(), '2026-12-23', TODAY).highlights.map((h) => h.id)).toEqual(['rate-up', 'largest-order']);
    expect(dayReport(data(), '2026-10-01', TODAY).highlights).toEqual([]);
  });

  it('of a month: budget, late dues, orders, what is owed and the rates', () => {
    const o = monthOverview(data(), '2026-12', TODAY);
    expect(o.highlights.map((h) => h.id)).toEqual(['budget', 'late', 'late-party', 'ordered', 'owed', 'rate-down']);
    expect(brief(o.highlights)).toEqual({
      budget: 'Narbhangpur has used all of its budget | Narbhangpur 138% used so far.',
      late: '₹700 owed to parties is late | 14% of the ₹4,900 owed.',
      'late-party': "Shree Cement had the most late deliveries | 1 of 1 delivery on this month's orders came late.",
      ordered: '₹11,000 was ordered | 189% more than 1 to 24 November. Narbhangpur ordered the most (91%); Shree Cement got the most (82%).',
      owed: 'Owed to parties went up by ₹2,100 | ₹2,800 when December began, ₹4,900 now.',
      'rate-down': 'OPC 53 Cement cost 14.9% less than last month | ₹323.53 per Bags on average, against ₹380: about ₹1,919.98 less on 34 Bags, before GST.',
    });
    expect(monthOverview(data(), '2026-08', TODAY).highlights.filter((h) => h.id !== 'budget')).toEqual([]);
  });

  it('each opens a list that has the rows it speaks of', () => {
    const d = data();
    const o = monthOverview(d, '2026-12', TODAY);
    for (const [list, range] of [[dayReport(d, TODAY, TODAY).highlights, oneDay(TODAY)], [o.highlights, o.range]] as const) {
      for (const h of list) {
        if (!h.list) continue;
        expect(filterRows(figureRows(d, h.list.id, range, TODAY, h.list.rate), FIGURE_LISTS[h.list.id], h.list.picks ?? {}).length, h.id).toBeGreaterThan(0);
      }
    }
  });

  it('leads the PDF and the Excel file', () => {
    const d = data();
    const report = dayReport(d, TODAY, TODAY);
    expect(dayReportPdf(report).output()).toContain('Key highlights');
    expect(monthOverviewPdf(monthOverview(d, '2026-12', TODAY)).output()).toContain('Key highlights');
    expect(daySheets(d, report, TODAY)[0]).toMatchObject({ name: 'Key highlights', boldRows: [0] });
    expect(highlightSheets('December 2026', [])).toEqual([]);
  });
});

describe('a bill entered after its own month', () => {
  // Dated 24 November, entered on 11 December, paid on 28 November and written down later
  const late = invoice('L', poN, '2026-12-11', 1200, { date: '2026-11-24' });
  const latePaid = payment('L', late, { status: 'Partially Paid', amount_paid: 500, paid_amount: 500, balance_outstanding: 700, payment_mode: 'Cash', payment_date: '2026-11-28' });
  const d = data({ invoices: [billC, billN, late], payments: [payment('C', billC), paidN, latePaid] });
  const reports = (month: string) => monthlyByOwner({ payments: d.payments, advances: d.advances, returns: d.returns, vendors: d.vendors }, month).purchase;

  it('counts in the month of its bill date, the same total as the Monthly report on the Reports tab', () => {
    for (const [month, total] of [['2026-11', 5000], ['2026-12', 4000]] as const) {
      expect(monthOverview(d, month, TODAY).heads.find((h) => h.id === 'billed')?.amount).toBe(total);
      expect(reports(month)).toBe(total);
      expect(totalAmount(figureRows(d, 'billed', monthRange(month, TODAY), TODAY))).toBe(total);
    }
  });

  it('still shows on the day it was entered in that day\'s work', () => {
    expect(billRows(d, oneDay('2026-12-11')).map((r) => r.amount)).toEqual([1200]);
    expect(billRows(d, oneDay('2026-11-24'))).toEqual([]);
  });

  it('is owed from its bill date, so the month closes on what is left of it', () => {
    // 3,800 less the 1,000 paid in November, and 1,200 less 500
    expect(owedAt(d, '2026-11-30', TODAY).total).toBe(2800 + 700);
    const { opening, bills, paid, returns, other } = monthOverview(d, '2026-11', TODAY).owed.bridge;
    expect({ opening, bills, paid, returns, other }).toEqual({ opening: 0, bills: 5000, paid: 1500, returns: 0, other: 0 });
  });

  it('counts a bill dated later in the running month, as Reports does', () => {
    const ahead = invoice('F', poC, TODAY, 300, { date: '2026-12-28' });
    const f = data({ invoices: [billC, billN, ahead], payments: [payment('C', billC), paidN, payment('F', ahead)] });
    expect(monthOverview(f, '2026-12', TODAY).heads.find((h) => h.id === 'billed')?.amount).toBe(4300);
    expect(monthlyByOwner({ payments: f.payments, advances: f.advances, returns: f.returns, vendors: f.vendors }, '2026-12').purchase).toBe(4300);
  });
});

describe('bills and payments that cover several POs', () => {
  const g1 = invoice('G', poA, TODAY, 300, { bill_group_id: 'grp', invoice_number: 'BIG' });
  const g2 = invoice('H', poC, TODAY, 700, { bill_group_id: 'grp', invoice_number: 'BIG' });
  const g3 = invoice('I', poB, TODAY, 100, { bill_group_id: 'grp', invoice_number: 'BIG' });
  const paid = { status: 'Paid' as const, payment_mode: 'NEFT/RTGS' as const, payment_date: TODAY };
  const d = data({ invoices: [g1, g2, g3], payments: [g1, g2, g3].map((i) => payment(i.id, i, { ...paid, bill_group_id: 'grp', amount_paid: i.amount, paid_amount: i.amount, balance_outstanding: 0 })), advances: [] });

  it('one bill, and its payment, is one row for each site', () => {
    expect(billRows(d, oneDay(TODAY)).map((r) => [r.site, r.amount, r.status])).toEqual([['Narbhangpur', 1000, 'Paid'], ['Hatma', 100, 'Paid']]);
    expect(paymentRows(d, oneDay(TODAY)).map((r) => [r.site, r.amount])).toEqual([['Narbhangpur', 1000], ['Hatma', 100]]);
  });

  it('a bill waits while any of its POs does', () => {
    d.payments[0].status = 'Pending';
    expect(billRows(d, oneDay(TODAY))[0].status).toBe('Waiting for approval');
    d.payments[0].status = 'Paid';
  });
});

describe('what is owed', () => {
  it('is the Creditors ledger today, row by row, by the credit days of each party', () => {
    const d = data();
    const owed = owedAt(d, TODAY, TODAY);
    expect(owed.total).toBe(creditorsForOwner(d).total);
    expect(owed.total).toBe(4000 + 700 + 200);
    expect(totalAmount(owed.rows)).toBe(owed.total);
    expect(owed.rows.map((r) => [r.entry, r.age, r.status])).toEqual([
      ['Bill B-N, PO-N', '1 to 30 days late', '19 days late'],
      ['Bill B-C, PO-C', 'Not yet due', 'Due 03 Jan 2027'],
      ['Advance on PO-B', 'No due date', 'Advance to pay'],
    ]);
  });

  it('goes back over credit notes and advances entered since', () => {
    const note = { id: 'cn', credit_note_number: 'CN/1', amount: 300, applied: 300, owes_back: 0, status: 'Active', reason: 'rate_difference', payment_id: 'pay-N', po_id: 'N', site_id: 's1', vendor_name: 'Shree Cement', created_at: at(TODAY) } as unknown as VendorCreditNote;
    const d = data({ creditNotes: [note], payments: [payment('C', billC), { ...paidN, credit_note_adjusted: 300, balance_outstanding: 400 } as PaymentRecord] });
    expect(owedAt(d, TODAY, TODAY).total).toBe(4000 + 400 + 200);
    expect(owedAt(d, '2026-12-23', TODAY).total).toBe(2800);
    expect(owedAt(d, '2026-11-24', TODAY).total).toBe(0);
  });
});

describe('end of month', () => {
  const o = monthOverview(data(), '2026-12', TODAY);

  it('compares a running month with the same days of the one before', () => {
    expect(o).toMatchObject({ label: 'December 2026', isCurrent: true, day: 24, days: 31, previousLabel: '1 to 24 November' });
    expect(o.heads.map((h) => [h.name, h.amount])).toEqual([['Ordered', 11000], ['Received', 4300], ['Billed', 4000], ['Paid', 2500]]);
    expect(o.heads[0].note).toBe('189% more than 1 to 24 November');
    // The November payment was on the 28th: nothing in the same days
    expect(o.heads[3].note).toBe('Nothing in 1 to 24 November');
    const november = monthOverview(data(), '2026-11', TODAY);
    expect(november).toMatchObject({ isCurrent: false, day: 30, previousLabel: 'October', range: { from: '2026-11-01', to: '2026-11-30' } });
    expect(monthOverview(data(), '2026-12', '2026-12-31').previousLabel).toBe('November');
    expect(monthRange('2027-02', '2027-05-01').lastDay).toBe('2027-02-28');
  });

  it('agrees with the Reports tab, and with the lists it opens', () => {
    const d = data();
    expect(o.heads[0].amount).toBe(monthlyReport(d, '2026-12').totals.amount);
    for (const h of o.heads) expect(totalAmount(figureRows(d, h.id, o.range, TODAY))).toBe(h.amount);
    for (const s of o.sites) expect(totalAmount(filterRows(figureRows(d, 'orders', o.range, TODAY), FIGURE_LISTS.orders, { site: s.siteId }))).toBe(s.amount);
    for (const p of o.parties) expect(totalAmount(filterRows(figureRows(d, 'orders', o.range, TODAY), FIGURE_LISTS.orders, { party: p.key }))).toBe(p.amount);
  });

  it('bridges from what was owed when the month began to today', () => {
    // 3,800 billed in November less 1,000 paid then
    expect(o.owed.bridge).toEqual({ opening: 2800, bills: 4000, paid: 2500, returns: 0, other: 600 });
    const { opening, bills, paid, returns, other } = o.owed.bridge;
    expect(opening + bills - paid - returns + other).toBe(o.owed.total);
    expect(o.owed.late).toBe(700);
    expect(totalAmount(o.owed.ages)).toBe(o.owed.total);
  });

  it('says what is open before the month closes', () => {
    const check = (id: string, overview = o) => overview.checks.find((c) => c.id === id)!;
    expect(check('invoices')).toMatchObject({ done: '1 of 2 POs', note: '1 still to come', state: 'open' });
    expect(check('receipts')).toMatchObject({ done: 'Not in use', state: 'off' });
    expect(check('bills')).toMatchObject({ done: '0 of 1', state: 'open' });
    expect(check('stock')).toMatchObject({ done: 'Not done', state: 'open' });
    const verified = monthOverview(data({ settings: { grn_verifier_ids: ['u1', 'u2'], grn_verify_from: at('2026-12-23') } }), '2026-12', TODAY);
    expect(check('receipts', verified)).toMatchObject({ done: '0 of 2', note: '2 still to verify' });
  });

  it('shows six months, rates against last month and each party', () => {
    expect(o.trend.map((t) => [t.name, t.ordered, t.paid])).toEqual([['Jul', 0, 0], ['Aug', 0, 0], ['Sept', 0, 0], ['Oct', 0, 0], ['Nov', 3800, 1000], ['Dec', 11000, 2500]]);
    const rate = o.rates[0];
    expect([rate.rate, rate.previousRate]).toEqual([323.53, 380]);
    expect(rateChange(rate)).toBe('down 14.9%');
    expect(o.parties[0]).toMatchObject({ party: 'Shree Cement', amount: 9000, onTime: 0, late: 1 });
    expect(o.sites.find((s) => s.siteId === 's2')!.budgetPct).toBeUndefined();
  });

  it('adds up diesel by vehicle, returns and credit notes', () => {
    const diesel = (id: string, vehicle: string | undefined, qty: number, unit = 'Litres') =>
      po(id, 1, 2, TODAY, qty, 90, { vehicle_number: vehicle, items: [{ id: 'd', item_name: 'HSD', category: 'Diesel', quantity: qty, unit, rate: 90, gst_percent: 0, amount: qty * 90, freight_amount: 0 }] as never });
    const d = data({
      pos: [diesel('1', 'CG07LY4441', 100), diesel('2', 'CG07LY4441', 50), diesel('3', undefined, 1, 'KL')],
      returns: [{ id: 'r1', return_number: 'RET-1', po_id: 'C', po_number: 'PO-C', site_id: 's1', site_name: 'Narbhangpur', vendor_name: 'Shree Cement', debit_note_amount: 400, lines: [], status: 'Raised', created_at: at(TODAY) }] as unknown as PurchaseReturn[],
      creditNotes: [
        { id: 'n1', credit_note_number: 'CN/1', amount: 450, replaces_debit_note: 400, applied: 50, status: 'Active', reason: 'damaged', payment_id: 'x', site_id: 's1', vendor_name: 'Shree Cement', created_at: at(TODAY) },
        { id: 'n2', credit_note_number: 'CN/2', amount: 999, status: 'Deleted', reason: 'other', payment_id: 'x', site_id: 's1', vendor_name: 'Shree Cement', created_at: at(TODAY) },
      ] as unknown as VendorCreditNote[],
    });
    const month = monthOverview(d, '2026-12', TODAY);
    expect(month.diesel).toMatchObject({ litres: 1150, vehicles: 1, highest: { vehicle: 'CG07LY4441', litres: 150 } });
    // The credit note replaces the return's debit note: the same goods never count twice
    expect(month.returns).toEqual({ amount: 450, returns: 1, returnsAmount: 400, notes: 1, notesAmount: 50 });
  });

  it('prints', () => {
    const text = monthOverviewPdf(o).output();
    for (const word of ['END OF MONTH', 'December 2026', 'Closing December', 'Rates against last month', '11,000.00']) expect(text).toContain(word);
  });
});

describe('the list behind a figure', () => {
  const d = data();
  const def = FIGURE_LISTS.orders;
  const rows = figureRows(d, 'orders', { from: '2026-12-01', to: TODAY }, TODAY);

  it('filters by its own values, with counts that follow the other filters', () => {
    expect(choicesOf(rows, def, {}, 'site').map((c) => [c.label, c.count])).toEqual([['Hatma', 1], ['Narbhangpur', 3]]);
    expect(choicesOf(rows, def, { party: 'shree cement' }, 'site').map((c) => [c.label, c.count])).toEqual([['Hatma', 0], ['Narbhangpur', 2]]);
    expect(filterRows(rows, def, { party: 'indian oil', site: 's1' }).map((r) => r.id)).toEqual(['D']);
    expect(filterRows(rows, def, { search: 'po-b' }).map((r) => r.id)).toEqual(['B']);
    expect(filterRows(rows, def, { site: OTHER_SITES, notSites: ['s1'] }).map((r) => r.id)).toEqual(['B']);
    expect(choicesOf(rows, def, { notSites: ['s1'] }, 'site')[0]).toEqual({ value: OTHER_SITES, label: 'The other sites', count: 1 });
  });

  it('says how many are shown and adds them up', () => {
    expect(summaryText(def, rows, rows.length)).toBe('4 purchase orders, ₹11,000.');
    expect(summaryText(def, filterRows(rows, def, { site: 's2' }), rows.length)).toBe('1 of 4 purchase orders, ₹1,000.');
    expect(footCells(def, [])).toBeNull();
  });

  it("averages a rate as the month's table does", () => {
    const lines = figureRows(d, 'rate', { from: '2026-12-01', to: TODAY }, TODAY, { item: 'opc 53  cement', unit: 'bags' });
    expect(lines).toHaveLength(4);
    expect(footCells(FIGURE_LISTS.rate, lines)).toEqual({ qty: '34 Bags', rate: '₹323.53' });
  });

  it('shows on each PO what is paid and what is still outstanding, and drops the status from the list (Karan, 26 Dec)', () => {
    const advanced = data({ pos: [{ ...poA, advance_amount_paid: 500 }, poB, poC, poN, poDue] });
    const whole = figureRows(advanced, 'orders', { from: '2026-11-01', to: TODAY }, TODAY);
    const of = (id: string) => whole.filter((r) => r.id === id).map((r) => [r.amount, r.paid, r.balance])[0];
    expect(of('A')).toEqual([5000, 500, 4500]);
    expect(of('B')).toEqual([1000, 0, 1000]);
    // 3,000 paid and 100 TDS on a bill of 3,800
    expect(of('N')).toEqual([3800, 3000, 700]);
    expect(def.columns.map((c) => c.label)).toEqual(['Time', 'Purchase order', 'Site', 'Party', 'Item', 'Quantity', 'Rate before GST', 'Item amount', 'PO amount', 'Paid', 'Outstanding']);
    expect(def.filters.map((f) => f.key)).toContain('status');
    expect(footCells(def, whole)).toEqual({ amount: '₹14,800', paid: '₹3,500', balance: '₹11,200' });
  });

  it('adds the POs up by party, with the same totals and every PO number (Karan, 26 Dec)', () => {
    const many = Array.from({ length: 40 }, (_, i) => po(`M${i + 100}`, 1, 1, TODAY, 1, 100));
    const orders = figureRows(data({ pos: [poA, poB, poC, poDue, ...many] }), 'orders', { from: '2026-12-01', to: TODAY }, TODAY);
    const { def: layout, rows: lines } = laidOut(def, orders, true);
    expect(lines.map((l) => [l.party, l.amount, l.balance])).toEqual([['Shree Cement', 13000, 13000], ['Indian Oil', 2000, 2000]]);
    expect(footCells(layout, lines)).toEqual(footCells(def, orders));
    const text = figureListPdf({ def, title: layout.title, dates: 'December 2026', rows: orders, all: orders, picks: {}, oneDayList: false, byParty: true }).output();
    for (const word of ['2 parties, 44 purchase orders', 'PO amount \\(Rs.\\)', 'Outstanding \\(Rs.\\)', '15,000.00', ...many.map((m) => m.po_number)]) expect(text).toContain(word);
    expect(text).not.toContain('Narbhangpur');
  });

  it('filters by creditor owner, on every list with parties, and the PDF names the owner and their total', () => {
    const owned = data({ vendors: [{ ...vendors[0], assigned_owner: 'Piyush' }, { ...vendors[1], assigned_owner: 'General' }] });
    const orders = figureRows(owned, 'orders', { from: '2026-12-01', to: TODAY }, TODAY);
    expect(choicesOf(orders, def, {}, 'owner').map((c) => [c.label, c.count])).toEqual([['Piyush', 2], ['No creditor owner', 2]]);
    // With no owner in the register there is nothing to choose from
    expect(choicesOf(rows, def, {}, 'owner')).toEqual([]);
    const picks = { owner: 'Piyush' };
    const his = filterRows(orders, def, picks);
    expect(his.map((r) => r.id).sort()).toEqual(['A', 'C']);
    const text = figureListPdf({ def, title: def.title, dates: '1 to 24 December 2026', rows: his, all: orders, picks, oneDayList: false }).output();
    for (const word of ['Creditor owner: Piyush', '1 to 24 December 2026, 2 purchase orders', 'Total of 2', '9,000.00']) expect(text).toContain(word);
    for (const id of ['deliveries', 'billed', 'payments', 'owed'] as const) {
      const list = figureRows(owned, id, { from: '2026-12-01', to: TODAY }, TODAY);
      expect(list.length).toBeGreaterThan(0);
      for (const row of list) expect(row.owner).toBe(row.party === 'Shree Cement' ? 'Piyush' : undefined);
    }
  });

  it('prints every row it shows, with its filters and total', () => {
    const picks = { site: 's1' };
    const text = figureListPdf({ def, title: def.title, dates: '1 to 24 December 2026', rows: filterRows(rows, def, picks), all: rows, picks, oneDayList: false }).output();
    for (const word of ['PURCHASE ORDERS', 'Site: Narbhangpur', 'PO-A', 'PO-C', 'Total of 3', '10,000.00']) expect(text).toContain(word);
    expect(text).not.toContain('PO-B');
  });
});
