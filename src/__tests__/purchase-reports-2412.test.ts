import { describe, expect, it } from 'vitest';
import { dailyPurchases, dailyPurchasesPdf, dailyPurchasesSheets, monthlyByOwner, monthlyByOwnerPdf, monthlyByOwnerSheets, shortMonth } from '@/lib/purchase-reports';
import type { AdvancePaymentRecord, PaymentRecord, PurchaseOrder } from '@/types';

/** Karan's PDF of 24 Dec, points 1 and 2. */
const vendors = [
  { id: 'v1', name: 'Shree Cement', assigned_owner: 'Piyush Sir' },
  { id: 'v2', name: 'Indian Oil', assigned_owner: 'Arvind Sir' },
  { id: 'v3', name: 'Corner Shop', assigned_owner: 'General' },
];
const po = (id: string, vendor: number, amount: number, extra: Partial<PurchaseOrder> = {}) =>
  ({
    id, po_number: `PO-${id}`, po_date: '2026-12-24', created_at: '2026-12-20T05:00:00Z', status: 'Issued', vendor_id: `v${vendor}`, vendor_name: vendors[vendor - 1].name,
    site_name: 'OD-01', grand_total: amount, items: [{ id: 'l1', item_name: 'Cement', quantity: 10, unit: 'Bags' }], ...extra,
  }) as unknown as PurchaseOrder;
const bill = (id: string, vendor: number, date: string, amount: number, extra: Partial<PaymentRecord> = {}) =>
  ({
    id, po_id: `p-${id}`, po_number: `PO-${id}`, vendor_id: `v${vendor}`, vendor_name: vendors[vendor - 1].name, site_name: 'OD-01', bill_number: `B-${id}`, invoice_number: `B-${id}`,
    bill_date: date, created_at: '2026-12-24T05:00:00Z', bill_amount: amount, amount_to_pay: amount, net_payable: amount, balance_outstanding: amount, advance_adjusted: 0, status: 'Approved', ...extra,
  }) as unknown as PaymentRecord;
const text = (doc: { output: () => string }) => doc.output();

describe('daily purchase summary', () => {
  const pos = [
    po('3', 1, 300), po('1', 1, 100.5), po('2', 2, 5000, { advance_amount_paid: 1000 }), po('4', 3, 50),
    po('5', 1, 999, { status: 'Cancelled' }), po('6', 1, 999, { status: 'Pending Approval' }), po('7', 1, 999, { po_date: '2026-12-23' }),
  ];
  const payments = [bill('x', 1, '2026-12-24', 100.5, { po_id: '1', status: 'Paid', paid_amount: 100.5, amount_paid: 100.5, balance_outstanding: 0 })];
  const report = dailyPurchases({ pos, payments, vendors }, '2026-12-24');

  it("groups the day's approved POs by creditor owner with totals that add up", () => {
    expect(report.owners.map((o) => [o.owner, o.rows.map((r) => r.poNumber), o.total])).toEqual([
      ['Arvind Sir', ['PO-2'], 5000],
      ['Piyush Sir', ['PO-1', 'PO-3'], 400.5],
      ['No creditor owner', ['PO-4'], 50],
    ]);
    expect([report.count, report.total]).toEqual([4, 5450.5]);
    expect(report.owners[1].rows[0].description).toBe('Cement 10 Bags');
  });

  it('says what is paid', () => {
    expect(report.owners.flatMap((o) => o.rows.map((r) => r.remark))).toEqual(['Advance paid', 'Paid', '', '']);
  });

  it('prints and exports the same figures', () => {
    const printed = text(dailyPurchasesPdf(report));
    for (const word of ['DAILY PURCHASE SUMMARY', '24 Dec 2026', 'Creditor owner: Piyush Sir', 'Total Piyush Sir', '5,450.50', 'Advance paid']) expect(printed).toContain(word);
    const rows = dailyPurchasesSheets(report)[0].rows;
    expect(rows[rows.length - 1]).toEqual(['Grand total', '', '', '', '', 5450.5, '']);
  });
});

describe('monthly report by creditor owner', () => {
  const data = {
    vendors,
    returns: [],
    advances: [{ id: 'a1', po_id: 'z', po_number: 'PO-z', vendor_id: 'v2', vendor_name: 'Indian Oil', amount: 700, status: 'Paid', paid_on: '2026-12-10', created_at: '2026-12-09T05:00:00Z' }] as unknown as AdvancePaymentRecord[],
    payments: [
      bill('1', 1, '2026-12-02', 1000),
      bill('2', 1, '2026-12-05', 500, { status: 'Partially Paid', amount_paid: 200, paid_amount: 200, balance_outstanding: 300 }),
      bill('3', 1, '2026-11-28', 250),
      bill('4', 1, '2026-10-01', 90, { status: 'Paid', amount_paid: 90, paid_amount: 90, balance_outstanding: 0 }),
      bill('5', 3, '2027-01-02', 77),
    ],
  };

  it("counts only the month's bills, and keeps older dues on their own", () => {
    const report = monthlyByOwner(data, '2026-12');
    expect(report.owners.map((o) => o.owner)).toEqual(['Arvind Sir', 'Piyush Sir']);
    const piyush = report.owners[1];
    expect(piyush.parties.map((p) => [p.party, p.bills, p.purchase, p.advance, p.balance, p.status, p.settled])).toEqual([['Shree Cement', 2, 1500, 0, 1300, 'Part paid', 'paid 200.00']]);
    expect(piyush.older.map((d) => [d.party, d.balance])).toEqual([['Shree Cement', 250]]);
    expect(report.owners[0].parties[0]).toMatchObject({ party: 'Indian Oil', purchase: 0, advance: 700, balance: 0, status: 'Advance, not yet billed' });
    expect([report.purchase, report.advance, report.balance, report.olderBalance]).toEqual([1500, 700, 1300, 250]);
  });

  it('prints the month and the owner in the heading, brief or with every bill', () => {
    const report = monthlyByOwner(data, '2026-12', 'Piyush Sir');
    const brief = text(monthlyByOwnerPdf(report, { withBills: false, owner: 'Piyush Sir' }));
    for (const word of ['Dec 2026', 'Creditor owner: Piyush Sir', 'Shree Cement', '1,300.00', 'Total older dues']) expect(brief).toContain(word);
    expect(brief).not.toContain('B-1');
    expect(text(monthlyByOwnerPdf(report, { withBills: true, owner: 'Piyush Sir' }))).toContain('B-1');
    const [byParty, bills] = monthlyByOwnerSheets(report);
    expect(byParty.rows[byParty.rows.length - 1]).toEqual(['Grand total', '', '', 1500, 0, 1300, '', 250]);
    expect(bills.rows).toHaveLength(3);
    expect(shortMonth('2026-12')).toBe('Dec 2026');
  });

  it('prints the first row of a new page like the rows before it', () => {
    const vendorsMany = Array.from({ length: 90 }, (_, i) => ({ id: `m${i}`, name: `Party ${i}`, assigned_owner: 'Piyush Sir' }));
    const payments = vendorsMany.map((v, i) => bill(`m${i}`, 1, '2026-12-02', 1000, { vendor_id: v.id, vendor_name: v.name, status: 'Partially Paid', amount_paid: 200, paid_amount: 200, balance_outstanding: 800 }));
    const doc = monthlyByOwnerPdf(monthlyByOwner({ vendors: vendorsMany, returns: [], advances: [], payments }, '2026-12'), { withBills: false });
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    // Each printed text with the font and size set for it
    const fonts = [...text(doc).matchAll(/\/(F\d+) ([\d.]+) Tf[^()]*\(Party \d+\) Tj/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(fonts).toHaveLength(90);
    expect(new Set(fonts).size).toBe(1);
  });
});
