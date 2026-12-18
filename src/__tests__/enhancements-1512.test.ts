import { describe, it, expect, beforeEach, vi } from 'vitest';
import { deflateRawSync, crc32 } from 'node:zlib';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { dispatchReminderText, lastReminder, whatsAppLink, whatsAppNumber } from '@/lib/dispatch-reminder';
import { creditDaysProblem, dueDateOf, dueInfo, dueLabel, dueSummary, isDueThisWeek } from '@/lib/payment-due';
import { digestMessage, indiaDayKey, stuckLineText, stuckWork, type StuckWorkInputs } from '@/lib/stuck-work';
import { digestNotices, indiaHour, maybeSendDailyDigest } from '@/lib/server/daily-digest';
import { notificationTab } from '@/lib/notification-links';
import { restockPrefill, restockQuantity } from '@/lib/restock';
import { chosenNotLowest, quoteRows, quotesNeeded, quotesProblem } from '@/lib/po-quotes';
import { draftProblem, newDraft } from '@/lib/po-drafts';
import { monthlyReport, monthlyReportSheets, previousMonthOf } from '@/lib/monthly-report';
import { tallyVouchers, DEFAULT_TALLY_LEDGERS } from '@/lib/tally-export';
import { excelDay, readXlsxRows, xlsxToCsv } from '@/lib/xlsx-reader';
import { xlsxBytes } from '@/lib/xlsx-writer';
import { authorizeWrite, C } from '@/lib/server/access-policy';
import { fakeNeon } from './helpers/fake-neon';
import type { AdvancePaymentRecord, GoodsReceiptNote, PaymentRecord, PurchaseOrder, SiteRequirement, VendorMaster } from '@/types';

const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const asha = { id: 'user-asha', name: 'Asha', role: 'purchaser' as const };
const ramesh = { id: 'user-ramesh', name: 'Ramesh', role: 'site_engineer' as const };

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const po = (over: Partial<PurchaseOrder> = {}): PurchaseOrder =>
  ({
    id: 'po-1',
    po_number: 'PO-2026-0001',
    site_id: 'site-a',
    site_name: 'CG3 Flyover',
    vendor_id: 'v-1',
    vendor_name: 'Jindal Steel',
    vendor_phone: '98261 44556',
    grand_total: 118000,
    status: 'Issued',
    delivery_date: '2026-12-10',
    po_date: '2026-12-01',
    created_at: '2026-12-01T05:00:00.000Z',
    updated_at: '2026-12-01T05:00:00.000Z',
    items: [{ id: 'l1', item_name: 'TMT 12mm', specifications: '', quantity: 2, unit: 'MT', rate: 50000, gst_percent: 18, amount: 100000, freight_amount: 0, category: 'Steel' }],
    ...over,
  }) as PurchaseOrder;

const bill = (over: Partial<PaymentRecord> = {}): PaymentRecord =>
  ({
    id: 'pay-1',
    po_id: 'po-1',
    po_number: 'PO-2026-0001',
    grn_ids: [],
    site_id: 'site-a',
    site_name: 'CG3 Flyover',
    vendor_id: 'v-1',
    vendor_name: 'Jindal Steel',
    bill_number: 'INV-77',
    invoice_number: 'INV-77',
    bill_amount: 118000,
    bill_date: '2026-12-01',
    amount_to_pay: 118000,
    amount_paid: 0,
    status: 'Approved',
    created_at: '2026-12-01T05:00:00.000Z',
    updated_at: '2026-12-01T05:00:00.000Z',
    ...over,
  }) as PaymentRecord;

const party = (over: Partial<VendorMaster> = {}) => ({ id: 'v-1', name: 'Jindal Steel', ...over }) as VendorMaster;

describe('1. Send reminder goes to the party on WhatsApp', () => {
  it('writes an Indian mobile as WhatsApp wants it, and nothing for an unusable number', () => {
    expect(whatsAppNumber('98261 44556')).toBe('919826144556');
    expect(whatsAppNumber('+91-98261-44556')).toBe('919826144556');
    expect(whatsAppNumber('098261 44556')).toBe('919826144556');
    expect(whatsAppNumber('0771-2345')).toBe('');
    expect(whatsAppNumber(undefined)).toBe('');
  });

  it('lists every line still to dispatch, with the due date, and opens the party chat', () => {
    const text = dispatchReminderText(po(), [
      { itemName: 'TMT 12mm', unit: 'MT', outstandingQty: 1.5 },
      { itemName: 'TMT 16mm', unit: 'MT', outstandingQty: 2 },
    ]);
    expect(text).toContain('PO PO-2026-0001 for CG3 Flyover');
    expect(text).toContain('• TMT 12mm: 1.5 MT');
    expect(text).toContain('• TMT 16mm: 2 MT');
    expect(text).toContain('due by 10 Dec 2026');
    expect(whatsAppLink('9826144556', text)).toMatch(/^https:\/\/wa\.me\/919826144556\?text=Dear%20Jindal/);
    expect(whatsAppLink('', 'hi')).toBe('https://api.whatsapp.com/send?text=hi');
  });

  it('keeps who reminded and when on the PO; a Site Engineer cannot send one', () => {
    const target = dbStore.getPOs().find((p) => p.status === 'Issued')!;
    dbStore.recordDispatchReminder(target.id, asha);
    dbStore.recordDispatchReminder(target.id, karan);
    const saved = dbStore.getPOById(target.id)!;
    expect(saved.dispatch_reminders).toHaveLength(2);
    expect(lastReminder(saved)?.by_name).toBe('Karan');
    expect(() => dbStore.recordDispatchReminder(target.id, ramesh)).toThrow(/purchase team and the Director/);
  });

  it('the server lets the purchase team save the reminder on the PO', () => {
    const before = po();
    const after = { ...before, dispatch_reminders: [{ at: '2026-12-15T09:00:00Z', by_id: 'user-asha', by_name: 'Asha' }] };
    expect(authorizeWrite({ ...asha, account_status: 'Approved' } as never, { collection: C.POS, record: after as never }, before as never).ok).toBe(true);
  });
});

describe('3. Payment due dates from credit days', () => {
  it('a bill is due its bill date plus the party credit days; none without credit days or a bill', () => {
    expect(dueDateOf(bill(), [party({ credit_days: 30 })])).toBe('2026-12-31');
    expect(dueDateOf(bill(), [party()])).toBeUndefined();
    expect(dueDateOf(bill({ bill_amount: 0 }), [party({ credit_days: 30 })])).toBeUndefined();
    // Found by name when the bill carries another id
    expect(dueDateOf(bill({ vendor_id: 'old' }), [party({ credit_days: 0 })])).toBe('2026-12-01');
  });

  it('says overdue, today, soon or later, and leaves paid bills out', () => {
    const parties = [party({ credit_days: 10 })];
    expect(dueInfo(bill(), parties, '2026-12-15')).toMatchObject({ state: 'overdue', days: -4, amount: 118000 });
    expect(dueLabel(dueInfo(bill(), parties, '2026-12-15')!)).toBe('Overdue 4 days');
    expect(dueLabel(dueInfo(bill(), parties, '2026-12-11')!)).toBe('Due today');
    expect(dueLabel(dueInfo(bill(), parties, '2026-12-08')!)).toBe('Due in 3 days');
    expect(dueInfo(bill(), parties, '2026-12-01')!.state).toBe('later');
    expect(dueLabel(dueInfo(bill(), parties, '2026-12-01')!)).toBe('Due 11 Dec');
    expect(isDueThisWeek(dueInfo(bill(), parties, '2026-12-01'))).toBe(false);
    expect(dueInfo(bill({ status: 'Paid', amount_paid: 118000 }), parties, '2026-12-15')).toBeUndefined();
  });

  it('adds up what is overdue and what is due within the week', () => {
    const parties = [party({ credit_days: 10 }), party({ id: 'v-2', name: 'ACC Cement', credit_days: 20 })];
    const sum = dueSummary(
      [bill(), bill({ id: 'p2', vendor_id: 'v-2', vendor_name: 'ACC Cement', bill_amount: 5000, amount_to_pay: 5000 })],
      parties,
      '2026-12-15'
    );
    expect(sum).toEqual({ overdue: { count: 1, amount: 118000 }, thisWeek: { count: 1, amount: 5000 } });
  });

  it('the purchase team and the Director set credit days: whole days 0 to 365, empty takes them off', () => {
    const v = dbStore.getVendors()[0];
    expect(dbStore.setPartyCreditDays(v.id, 45, asha).credit_days).toBe(45);
    expect(dbStore.setPartyCreditDays(v.id, undefined, karan).credit_days).toBeUndefined();
    expect(() => dbStore.setPartyCreditDays(v.id, 30, ramesh)).toThrow(/purchase team and the Director/);
    expect(() => dbStore.setPartyCreditDays(v.id, 2.5, karan)).toThrow(/whole number/);
    expect(creditDaysProblem(400)).toMatch(/365/);
    const added = dbStore.addVendor({ name: 'New Party Pvt Ltd', gstin: '22AAAAA0000A1Z5', contact_person: '', phone: '', email: '', address: '', bank_name: '', account_number: '', ifsc: '', assigned_owner: 'Yogesh', credit_days: 15 }, asha);
    expect(added.credit_days).toBe(15);
  });
});

describe('2. Stuck work and the morning alert', () => {
  const inputs = (over: Partial<StuckWorkInputs> = {}): StuckWorkInputs => ({
    requirements: [
      { id: 'r1', status: 'Submitted', created_at: '2026-12-12T05:00:00Z' } as SiteRequirement,
      { id: 'r2', status: 'Submitted', created_at: '2026-12-15T03:00:00Z' } as SiteRequirement,
      { id: 'r3', status: 'Approved', approval_date: '2026-12-10', updated_at: '2026-12-10T05:00:00Z' } as SiteRequirement,
    ],
    pos: [po({ id: 'late', status: 'Issued', delivery_date: '2026-12-12' }), po({ id: 'wait', status: 'Pending Approval', created_at: '2026-12-13T05:00:00Z' })],
    payments: [bill({ status: 'Pending', bill_date: '2026-12-13' }), bill({ id: 'p2', status: 'Approved' })],
    advances: [{ id: 'a1', status: 'Requested', amount: 25000, requested_at: '2026-12-11T05:00:00Z' } as AdvancePaymentRecord],
    vendors: [party({ credit_days: 7 })],
    awaitsOrder: (r) => r.id === 'r3',
    lowStockCount: 4,
    ...over,
  });

  it('lists approvals over a day, requirements with no PO, late POs, overdue bills and low stock', () => {
    const lines = stuckWork(inputs(), '2026-12-15');
    const byId = Object.fromEntries(lines.map((l) => [l.id, l]));
    expect(byId.requirements_to_approve).toMatchObject({ count: 1, oldestDays: 3 });
    expect(byId.pos_to_approve).toMatchObject({ count: 1, oldestDays: 2 });
    expect(byId.bills_to_approve).toMatchObject({ count: 1, amount: 118000 });
    expect(byId.advances_to_approve).toMatchObject({ count: 1, amount: 25000 });
    expect(byId.requirements_without_po).toMatchObject({ count: 1, oldestDays: 5 });
    expect(byId.late_deliveries).toMatchObject({ count: 1, oldestDays: 3 });
    expect(byId.bills_overdue).toMatchObject({ count: 1 });
    expect(byId.stock_low).toMatchObject({ count: 4 });
    expect(stuckLineText(byId.late_deliveries)).toBe('1 PO past the delivery date (oldest 3 days)');
  });

  it('nothing stuck gives no lines and no notices', () => {
    const lines = stuckWork({ requirements: [], pos: [], payments: [], advances: [], vendors: [], awaitsOrder: () => false }, '2026-12-15');
    expect(lines).toEqual([]);
    expect(digestNotices(lines, '2026-12-15', '2026-12-15T03:00:00Z')).toEqual([]);
  });

  it('the Director hears every line, the purchase team only theirs, once a day by id', () => {
    const lines = stuckWork(inputs(), '2026-12-15');
    const notices = digestNotices(lines, '2026-12-15', '2026-12-15T03:00:00Z');
    expect(notices.map((n) => n.id)).toEqual(['daily-summary-2026-12-15-director', 'daily-summary-2026-12-15-purchase']);
    expect(notices[0].targetRoles).toEqual(['director']);
    expect(notices[1].targetRoles).toEqual(['purchase_head', 'purchaser']);
    expect(notices[1].message).not.toContain('bill');
    expect(digestMessage(lines, 'purchase').split('\n')).toHaveLength(3);
    expect(notificationTab({ type: 'DAILY_SUMMARY', title: '' }, 'director')).toBe('dashboard');
    expect(notificationTab({ type: 'DAILY_SUMMARY', title: '' }, 'purchaser')).toBe('requirements');
  });

  it('uses India time: the day turns at 05:30 and the alert waits for 8 AM', () => {
    expect(indiaDayKey(new Date('2026-12-14T18:29:00Z'))).toBe('2026-12-14');
    expect(indiaDayKey(new Date('2026-12-14T18:31:00Z'))).toBe('2026-12-15');
    expect(indiaHour(new Date('2026-12-15T02:29:00Z'))).toBe(7);
    expect(indiaHour(new Date('2026-12-15T02:31:00Z'))).toBe(8);
  });

  it('the first sync after 8 AM sends it once; before 8 AM, or the second time, nothing', async () => {
    const neon = fakeNeon({ dailyDigest: true });
    neon.put('siteprocure_users', { id: 'user-karan', name: 'Karan', role: 'director', account_status: 'Approved' });
    neon.put('siteprocure_requirements', { id: 'r1', status: 'Submitted', created_at: '2026-12-10T05:00:00Z', site_id: 's', site_name: 'S' });
    expect(await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-15T02:00:00Z'))).toEqual([]);
    const sent = await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-15T03:00:00Z'));
    expect(sent.map((n) => n.id)).toEqual(['daily-summary-2026-12-15-director']);
    expect(sent[0].message).toContain('1 requirement waiting for approval over a day (oldest 5 days)');
    expect(neon.payload('siteprocure_app_notifications', 'daily-summary-2026-12-15-director')).toBeTruthy();
    expect(await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-15T05:00:00Z'))).toEqual([]);
  });

  it('from 6 PM an end-of-day report lists the invoices and payments still pending, once (Karan, 8 Dec)', async () => {
    const neon = fakeNeon({ dailyDigest: true });
    neon.put('siteprocure_users', { id: 'user-karan', name: 'Karan', role: 'director', account_status: 'Approved' });
    neon.put('siteprocure_requirements', { id: 'r1', status: 'Submitted', created_at: '2026-12-10T05:00:00Z', site_id: 's', site_name: 'S' });
    neon.put('siteprocure_pos', { id: 'po1', po_number: 'PO-1', status: 'Received', site_id: 's' });
    neon.put('siteprocure_payments', { id: 'p1', po_id: 'po1', bill_amount: 0, created_at: '2026-12-12T05:00:00Z' });
    const morning = await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-16T03:00:00Z'));
    expect(morning.map((n) => n.id)).toEqual(['daily-summary-2026-12-16-director', 'daily-summary-2026-12-16-purchase']);
    expect(await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-16T12:00:00Z'))).toEqual([]);
    const evening = await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-16T12:31:00Z'));
    expect(evening.map((n) => [n.id, n.title])).toEqual([
      ['evening-summary-2026-12-16-director', 'End of day: invoices and payments pending'],
      ['evening-summary-2026-12-16-purchase', 'End of day: invoices pending'],
    ]);
    expect(evening[0].message).not.toContain('requirement');
    expect(evening[0].message).toContain('no invoice uploaded');
    expect(notificationTab(evening[1], 'purchaser')).toBe('invoice');
    expect(await maybeSendDailyDigest(neon.sql as never, new Date('2026-12-16T14:00:00Z'))).toEqual([]);
  });
});

describe('4. Raise a requirement from a low stock item', () => {
  it('suggests enough to reach twice the minimum, at least 1', () => {
    expect(restockQuantity(3, 10)).toBe(17);
    expect(restockQuantity(-2, 5)).toBe(10);
    expect(restockQuantity(25, 10)).toBe(1);
    expect(restockQuantity(0.5, 0.5)).toBe(1);
  });

  it('opens on Transport Dept with the item, unit and quantity typed in', () => {
    const prefill = restockPrefill({ item: 'Filter oil 4.5', unit: 'Nos', inHand: 2, td: true }, 6);
    expect(prefill).toMatchObject({ siteId: 'site-transport', category: 'Spare Parts', itemName: 'Filter oil 4.5', unit: 'Nos', quantity: 10 });
    expect(prefill.note).toBe('Stock is low: 2 Nos in hand, minimum 6.');
    expect(restockPrefill({ item: 'Helmet', unit: 'Nos', inHand: 0, td: false }, 4).category).toBe('Site Maintenance Items');
  });
});

describe('6. Quotes before a big PO', () => {
  const settings = { quotes_required_above: 200000 };

  it('above the Director amount, quotes from 3 parties are needed, this PO included', () => {
    expect(quotesNeeded(199999, settings)).toBe(false);
    expect(quotesNeeded(200000, settings)).toBe(true);
    expect(quotesNeeded(5_00_000, {})).toBe(false);
    const one = [{ id: 'q1', vendor_name: 'SAIL', amount: 260000 }];
    expect(quotesProblem({ quotes: one, chosenName: 'Jindal Steel', grandTotal: 250000, needed: true, reason: '' })).toMatch(/needs quotes from 3 parties.*add 1 more/);
    const two = [...one, { id: 'q2', vendor_name: 'Tata Tiscon', amount: 255000 }];
    expect(quotesProblem({ quotes: two, chosenName: 'Jindal Steel', grandTotal: 250000, needed: true, reason: '' })).toBeNull();
  });

  it('asks why when a cheaper quote was not taken, and refuses half-typed or repeated quotes', () => {
    const cheaper = [{ id: 'q1', vendor_name: 'SAIL', amount: 240000 }];
    expect(chosenNotLowest('Jindal Steel', 250000, cheaper)).toBe(true);
    expect(quotesProblem({ quotes: cheaper, chosenName: 'Jindal Steel', grandTotal: 250000, needed: false, reason: '' })).toMatch(/say why/);
    expect(quotesProblem({ quotes: cheaper, chosenName: 'Jindal Steel', grandTotal: 250000, needed: false, reason: 'Delivers in 2 days' })).toBeNull();
    expect(quotesProblem({ quotes: [{ id: 'q', vendor_name: 'SAIL', amount: 0 }], chosenName: 'X', grandTotal: 1, needed: false, reason: '' })).toMatch(/amount SAIL quoted/);
    expect(quotesProblem({ quotes: [{ id: 'a', vendor_name: 'SAIL', amount: 1 }, { id: 'b', vendor_name: ' sail ', amount: 2 }], chosenName: 'X', grandTotal: 1, needed: false, reason: '' })).toMatch(/quoted twice/);
    expect(quotesProblem({ quotes: [{ id: 'a', vendor_name: 'Jindal Steel', amount: 1 }], chosenName: 'Jindal Steel', grandTotal: 1, needed: false, reason: '' })).toMatch(/this PO's party/);
  });

  it('shows them cheapest first, with this PO marked and the difference from the cheapest', () => {
    const rows = quoteRows('Jindal Steel', 250000, [
      { id: 'q1', vendor_name: 'SAIL', amount: 240000 },
      { id: 'q2', vendor_name: 'Tata', amount: 260000, note: '7 days' },
    ]);
    expect(rows.map((r) => [r.vendorName, r.chosen, r.lowest, r.overLowest])).toEqual([
      ['SAIL', false, true, 0],
      ['Jindal Steel', true, false, 10000],
      ['Tata', false, false, 20000],
    ]);
  });

  it('a PO draft is not issued while its quotes are short; only the Director sets the amount', () => {
    const draft = newDraft('d', { vendorId: 'v-1', deliveryDate: '2099-01-01' });
    draft.lineItems = [{ ...draft.lineItems[0], item_name: 'TMT', quantity: 10, unit: 'MT', rate: 50000, gst_percent: 18 }];
    draft.gstPicked = [draft.lineItems[0].id, ...draft.charges.map((c) => c.id)];
    const opts = { vendorExists: () => true, needsMaterial: false, quoteSettings: settings, vendorName: () => 'Jindal Steel' };
    expect(draftProblem(draft, opts)).toMatch(/^Quotes: a PO of .* needs quotes from 3 parties/);
    draft.quotes = [
      { id: 'q1', vendor_name: 'SAIL', amount: 700000 },
      { id: 'q2', vendor_name: 'Tata', amount: 710000 },
    ];
    expect(draftProblem(draft, opts)).toBeNull();
    expect(dbStore.setQuotesRequiredAbove(200000, karan).quotes_required_above).toBe(200000);
    expect(() => dbStore.setQuotesRequiredAbove(1, asha)).toThrow(/Only the Director/);
  });
});

describe('7. Monthly reports pack', () => {
  const grn = (over: Partial<GoodsReceiptNote>) => ({ po_id: 'po-1', created_at: '2026-12-08T05:00:00Z', discrepancy_flag: 'exact', ...over }) as GoodsReceiptNote;

  it('adds up spend by site, material and party, and compares rates with the month before', () => {
    const pos = [
      po(),
      po({ id: 'po-2', site_name: 'ODI Highway', vendor_name: 'SAIL', grand_total: 59000, items: [{ ...po().items[0], quantity: 1, rate: 52000 }] }),
      po({ id: 'po-old', po_date: '2026-11-05', items: [{ ...po().items[0], quantity: 2, rate: 48000 }] }),
      po({ id: 'po-x', status: 'Cancelled', grand_total: 999999 }),
      po({ id: 'po-y', status: 'Pending Approval', grand_total: 999999 }),
    ];
    const report = monthlyReport({ pos, grns: [] }, '2026-12');
    expect(report.totals).toEqual({ pos: 2, amount: 177000 });
    expect(report.bySite.map((r) => [r.name, r.amount])).toEqual([['CG3 Flyover', 118000], ['ODI Highway', 59000]]);
    expect(report.byMaterial).toEqual([{ name: 'Steel', pos: 2, amount: 179360 }]);
    expect(report.prices).toEqual([{ item: 'TMT 12mm', unit: 'MT', rate: 50666.67, quantity: 3, previousRate: 48000, changePct: 5.6 }]);
    expect(previousMonthOf('2026-01')).toBe('2025-12');
  });

  it('counts deliveries on time against the delivery date, days to first receipt and short receipts', () => {
    const report = monthlyReport(
      {
        pos: [po(), po({ id: 'po-2', delivery_date: '2026-12-05' })],
        grns: [grn({ received_date: '2026-12-08' }), grn({ received_date: '2026-12-12', discrepancy_flag: 'short' }), grn({ po_id: 'po-2', received_date: '2026-12-07' })],
      },
      '2026-12'
    );
    expect(report.deliveries).toEqual([{ party: 'Jindal Steel', pos: 2, received: 2, onTime: 1, late: 1, avgDays: 6.5, shortReceipts: 1 }]);
    const sheets = monthlyReportSheets(report);
    expect(sheets.map((s) => s.name)).toEqual(['By site', 'By material', 'By party', 'Rates', 'Party deliveries']);
  });
});

describe('8. Tally vouchers', () => {
  const amounts = (xml: string) => [...xml.matchAll(/<ALLLEDGERENTRIES\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Number(m[1]));

  it('a Purchase voucher per bill and a Payment voucher per payment, each balanced, in the dates asked', () => {
    const paid = bill({
      id: 'p2',
      bill_number: 'B&1',
      invoice_number: 'B&1',
      vendor_name: 'R & S Traders',
      status: 'Partially Paid',
      amount_paid: 50000,
      payment_parts: [
        { amount: 30000, date: '2026-12-05', mode: 'NEFT/RTGS', utr: 'UTR123' },
        { amount: 20000, date: '2026-12-20', mode: 'Cash' },
      ],
    });
    const out = tallyVouchers([bill(), paid, bill({ id: 'p3', bill_amount: 0 })], DEFAULT_TALLY_LEDGERS, '2026-12-01', '2026-12-10');
    expect(out.purchases).toBe(2);
    expect(out.payments).toBe(1);
    const vouchers = out.xml.split('<TALLYMESSAGE').slice(1);
    for (const v of vouchers) expect(amounts(v).reduce((s, n) => s + n, 0)).toBeCloseTo(0, 2);
    expect(out.xml).toContain('<PARTYLEDGERNAME>R &amp; S Traders</PARTYLEDGERNAME>');
    expect(out.xml).toContain('<BILLTYPE>Agst Ref</BILLTYPE>');
    expect(out.xml).toContain('UTR UTR123');
    expect(out.xml).not.toContain('<SVCURRENTCOMPANY>');
    const cash = tallyVouchers([paid], { ...DEFAULT_TALLY_LEDGERS, company: 'Amar Infra Ltd', cash: 'Cash-in-hand' }, '2026-12-15', '2026-12-31');
    expect(cash.payments).toBe(1);
    expect(cash.xml).toContain('<LEDGERNAME>Cash-in-hand</LEDGERNAME>');
    expect(cash.xml).toContain('<SVCURRENTCOMPANY>Amar Infra Ltd</SVCURRENTCOMPANY>');
  });
});

/** A zip with deflated parts, as Excel writes them (the app's own writer stores them). */
function deflatedZip(files: Record<string, string>): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    local.push(head, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, cd, end]));
}

describe('10. Opening stock from an Excel file', () => {
  it('reads the app’s own .xlsx back, text and numbers', async () => {
    const bytes = xlsxBytes([{ name: 'Stock', rows: [['Item', 'Unit', 'Quantity', 'Rate'], ['Washer, 7mm "big"', 'Nos', 528, 24], ['Bolt', 'Nos', 10, null]] }]);
    expect(await readXlsxRows(bytes)).toEqual([
      ['Item', 'Unit', 'Quantity', 'Rate'],
      ['Washer, 7mm "big"', 'Nos', '528', '24'],
      ['Bolt', 'Nos', '10'],
    ]);
    expect((await xlsxToCsv(bytes)).split('\n')[1]).toBe('"Washer, 7mm ""big""",Nos,528,24');
  });

  it('reads an Excel file with deflated parts, shared strings and a Date column of day numbers', async () => {
    const bytes = deflatedZip({
      'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Opening" sheetId="1" r:id="rId9"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId9" Type="ws" Target="worksheets/opening.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>Item</t></si><si><t>Unit</t></si><si><t>Quantity</t></si><si><t>Date</t></si><si><r><t>Tyre </t></r><r><t>10.00-20 &amp; tube</t></r></si><si><t>Nos</t></si></sst>',
      'xl/worksheets/opening.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="s"><v>5</v></c><c r="C2"><v>12</v></c><c r="D2"><v>46113</v></c></row><row r="3"/></sheetData></worksheet>',
    });
    expect(excelDay(46113)).toBe('2026-04-01');
    expect(await xlsxToCsv(bytes)).toBe('Item,Unit,Quantity,Date\nTyre 10.00-20 & tube,Nos,12,2026-04-01');
    // And it goes through the import preview like a CSV
    const preview = dbStore.previewOpeningImport(await xlsxToCsv(bytes), '2026-04-01');
    expect(preview.added.map((r) => [r.itemName, r.qty])).toEqual([['Tyre 10.00-20 & tube', 12]]);
  });

  it('refuses a file that is not an .xlsx', async () => {
    await expect(readXlsxRows(new TextEncoder().encode('Item,Unit\nA,Nos'))).rejects.toThrow(/not an Excel/);
  });
});

describe('9. Phone storage', () => {
  it('reports how much of the storage the records take, largest first available by key', () => {
    const use = dbStore.localStorageUse();
    expect(use.total).toBeGreaterThan(0);
    expect(Object.keys(use.byKey)).toContain('siteprocure_pos');
    expect(dbStore.storageFullCollections()).toEqual([]);
  });

  it('says which collections could not be kept when the storage is full, and clears once one fits again', () => {
    const real = localStorage.setItem;
    localStorage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    try {
      dbStore.setPartyCreditDays(dbStore.getVendors()[0].id, 30, karan);
    } finally {
      localStorage.setItem = real;
    }
    expect(dbStore.storageFullCollections()).toEqual(['siteprocure_vendors']);
    dbStore.setPartyCreditDays(dbStore.getVendors()[0].id, 31, karan);
    expect(dbStore.storageFullCollections()).toEqual([]);
  });
});
