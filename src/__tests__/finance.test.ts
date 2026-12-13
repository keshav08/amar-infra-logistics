import { describe, it, expect } from 'vitest';
import {
  computeGrnValue,
  computeThreeWayMatch,
  allocateAdvance,
  THREE_WAY_MATCH_TOLERANCE_PCT,
} from '@/lib/finance';
import type { POLineItem } from '@/types';

const line = (overrides: Partial<POLineItem>): POLineItem => ({
  id: 'l1',
  item_name: 'Item',
  specifications: '',
  quantity: 1,
  unit: 'MT',
  rate: 1,
  gst_percent: 18,
  amount: 0,
  freight_amount: 0,
  ...overrides,
});

const MULTI_ITEM_PO = {
  grand_total: 1180000 + 472000,
  items: [
    line({ id: 's', item_name: 'TMT Steel Fe550D', quantity: 10, unit: 'MT', rate: 60000, freight_amount: 10000 }),
    line({ id: 'c', item_name: 'OPC 53 Cement', quantity: 1000, unit: 'Bags', rate: 400 }),
  ],
};

describe('computeGrnValue', () => {
  it('prices a partial receipt against its own PO line including GST and prorated freight', () => {
    // 5 MT * 60,000 * 1.18 = 354,000 + half of the ₹10,000 line freight
    expect(computeGrnValue(MULTI_ITEM_PO, 'TMT Steel Fe550D', 5)).toEqual({ value: 359000, matched: true });
  });

  it('does not use another line quantity when the item is a different line', () => {
    // 200 bags * 400 * 1.18 = 94,400 (the old formula gave ~₹3.3L here)
    expect(computeGrnValue(MULTI_ITEM_PO, 'OPC 53 Cement', 200).value).toBe(94400);
  });

  it('reports no match instead of guessing when the item is not on a multi-line PO', () => {
    expect(computeGrnValue(MULTI_ITEM_PO, 'Sand', 5)).toEqual({ value: 0, matched: false });
  });

  it('uses the only line of a single-item PO even when the GRN item name differs slightly', () => {
    const single = { grand_total: 70800, items: [line({ item_name: 'Gitti 20mm', quantity: 100, rate: 600 })] };
    expect(computeGrnValue(single, 'Gitti', 50)).toEqual({ value: 35400, matched: true });
  });

  it('never returns Infinity or NaN for a zero-quantity PO line', () => {
    const zero = { grand_total: 0, items: [line({ item_name: 'Sand', quantity: 0, rate: 500, freight_amount: 100 })] };
    const result = computeGrnValue(zero, 'Sand', 5);
    expect(Number.isFinite(result.value)).toBe(true);
  });
});

describe('computeThreeWayMatch', () => {
  it('is not matched and says so while the vendor invoice is missing', () => {
    const match = computeThreeWayMatch({ poAmount: 100000, grnValue: 50000 });
    expect(match.is_matched).toBe(false);
    expect(match.bill_amount).toBe(0);
    expect(match.warnings.join(' ')).toMatch(/invoice/i);
  });

  it('matches when the bill is within tolerance of the delivered value', () => {
    const withinTolerance = Math.round(50000 * (1 + (THREE_WAY_MATCH_TOLERANCE_PCT - 0.5) / 100));
    const match = computeThreeWayMatch({ poAmount: 100000, grnValue: 50000, billAmount: withinTolerance });
    expect(match.is_matched).toBe(true);
    expect(match.warnings).toEqual([]);
  });

  it('flags an over-billed invoice with the variance percentage', () => {
    const match = computeThreeWayMatch({ poAmount: 100000, grnValue: 100000, billAmount: 150000 });
    expect(match.is_matched).toBe(false);
    expect(match.variance_percentage).toBe(50);
    expect(match.warnings.join(' ')).toMatch(/exceeds/i);
  });

  it('flags an under-billed invoice as a variance too', () => {
    const match = computeThreeWayMatch({ poAmount: 100000, grnValue: 100000, billAmount: 80000 });
    expect(match.is_matched).toBe(false);
    expect(match.variance_percentage).toBe(-20);
  });

  it('honours a custom tolerance', () => {
    const match = computeThreeWayMatch({ poAmount: 100000, grnValue: 100000, billAmount: 105000, tolerancePct: 5 });
    expect(match.is_matched).toBe(true);
  });
});

describe('allocateAdvance', () => {
  it('applies only what is left of the advance and never more than the lot value', () => {
    expect(allocateAdvance({ advanceTotal: 400000, alreadyApplied: 0, lotValue: 100000 })).toBe(100000);
    expect(allocateAdvance({ advanceTotal: 400000, alreadyApplied: 100000, lotValue: 500000 })).toBe(300000);
    expect(allocateAdvance({ advanceTotal: 400000, alreadyApplied: 400000, lotValue: 100000 })).toBe(0);
  });

  it('treats a missing or negative advance as zero', () => {
    expect(allocateAdvance({ advanceTotal: undefined, alreadyApplied: 0, lotValue: 100 })).toBe(0);
    expect(allocateAdvance({ advanceTotal: -5, alreadyApplied: 0, lotValue: 100 })).toBe(0);
  });
});

import {
  paidAmountOf,
  outstandingAmountOf,
  resolveMaterialCategory,
  deliveredValueOfPO,
  totalOutstanding,
} from '@/lib/finance';

describe('paidAmountOf / outstandingAmountOf', () => {
  const base = { amount_to_pay: 100000, amount_paid: 0 };

  it('counts a fully paid bill as paid and nothing outstanding', () => {
    const paid = { ...base, status: 'Paid' as const, amount_paid: 100000, paid_amount: 100000, balance_outstanding: 0 };
    expect(paidAmountOf(paid)).toBe(100000);
    expect(outstandingAmountOf(paid)).toBe(0);
  });

  it('keeps a partially paid bill in both the paid and the outstanding totals', () => {
    const partial = {
      ...base,
      status: 'Partially Paid' as const,
      amount_paid: 40000,
      paid_amount: 40000,
      balance_outstanding: 60000,
    };
    expect(paidAmountOf(partial)).toBe(40000);
    expect(outstandingAmountOf(partial)).toBe(60000);
  });

  it('treats pending and approved bills as fully outstanding when no balance has been recorded', () => {
    expect(outstandingAmountOf({ ...base, status: 'Pending' })).toBe(100000);
    expect(outstandingAmountOf({ ...base, status: 'Approved' })).toBe(100000);
    expect(paidAmountOf({ ...base, status: 'Pending' })).toBe(0);
  });

  it('falls back to amount_to_pay minus amount_paid for a partial bill without a stored balance', () => {
    expect(outstandingAmountOf({ ...base, status: 'Partially Paid', amount_paid: 30000 })).toBe(70000);
  });

  it('never reports a negative outstanding balance', () => {
    expect(outstandingAmountOf({ ...base, status: 'Partially Paid', amount_paid: 130000 })).toBe(0);
  });
});

describe('totalOutstanding: one figure for the Owner dashboard and the Payments screen', () => {
  // The JSPL bill the client saw: PO 47.23 L, advance 10 L, bill 23.76 L. Home showed 13.76 L, Payments 37.22 L.
  const jsplBill = {
    status: 'Pending' as const,
    po_value: 4722872,
    advance_adjusted: 1000000,
    bill_amount: 2375800,
    amount_to_pay: 1375800,
    net_payable: 3722872,
    amount_paid: 0,
  };

  it('counts what was billed less the advance, not the whole PO less the advance', () => {
    expect(totalOutstanding([jsplBill])).toBe(1375800);
  });

  it('owes nothing on a bill settled with TDS and retention, and counts only open bills', () => {
    const settledWithTds = {
      status: 'Paid' as const,
      amount_to_pay: 100000,
      net_payable: 100000,
      amount_paid: 93000,
      tds_amount: 2000,
      retention_amount: 5000,
      balance_outstanding: 0,
    };
    const partWithTds = { ...settledWithTds, status: 'Partially Paid' as const, amount_paid: 49000, tds_amount: 1000, retention_amount: 0, balance_outstanding: 50000 };
    expect(totalOutstanding([jsplBill, settledWithTds, partWithTds])).toBe(1375800 + 50000);
  });

  it('is what every screen uses: one creditors rule on the dashboard, the Creditors tab and Payments', async () => {
    const fs = await import('node:fs');
    const read = (file: string) => fs.readFileSync(`${process.cwd()}/src/components/${file}`, 'utf8');
    const dashboard = read('dashboard/OwnerDashboard.tsx');
    expect(dashboard).toMatch(/creditorsForOwner\(/);
    expect(dashboard).toMatch(/creditors=\{creditors\}/);
    expect(read('dashboard/OwnerCreditorsTab.tsx')).toMatch(/creditors\.buckets/);
    const queue = read('payment/PaymentTaskQueue.tsx');
    expect(queue).toMatch(/creditorsVisibleTo\(/);
    expect(queue).not.toMatch(/net_payable\s*-/);
  });
});

describe('payment tasks before the invoice and with nothing due', () => {
  it('shows an invoice number only once the invoice is in', () => {
    expect(billRefOf({ bill_number: 'JSPL/1', bill_amount: 100000 })).toBe('JSPL/1');
    // Older tasks were given "INV-<vehicle>" at receipt: hidden until a real bill arrives
    expect(billRefOf({ bill_number: 'INV-CG04JB8821', bill_amount: 0 })).toBeNull();
    expect(billRefOf({ bill_number: '', bill_amount: 0 })).toBeNull();
  });

  it('lists billed tasks only, and offers Release Pay where there is something to pay', async () => {
    const fs = await import('node:fs');
    const queue = fs.readFileSync(`${process.cwd()}/src/components/payment/PaymentTaskQueue.tsx`, 'utf8');
    expect(queue).toMatch(/billInPaymentsLedger\(p\) && isPaymentVisibleToUser/);
    const action = queue.slice(queue.indexOf('balanceOS <= 0 ?'), queue.indexOf('<span>Release Pay</span>'));
    expect(action).toMatch(/Nothing due/);
    expect(queue).not.toMatch(/\{p\.bill_number\}/);
    const i18n = fs.readFileSync(`${process.cwd()}/src/lib/i18n.ts`, 'utf8');
    expect(i18n).not.toMatch(/Construction Sites Overview/);
  });
});

describe('resolveMaterialCategory', () => {
  it('maps both spellings of bitumen to one category', () => {
    expect(resolveMaterialCategory({ category: 'Bitumen', item_name: 'VG-30' })).toBe('Bitumen');
    expect(resolveMaterialCategory({ category: 'Bitumin', item_name: 'VG-30' })).toBe('Bitumen');
    expect(resolveMaterialCategory({ category: 'Bitumen Emulsion', item_name: 'RS-1' })).toBe('Bitumen');
  });

  it('puts an item in exactly one category: its own category wins over a name hint', () => {
    expect(resolveMaterialCategory({ category: 'Miscellaneous', item_name: 'TMT binding wire' })).toBe('Miscellaneous');
  });

  it('uses the name hint only when the item has no category', () => {
    expect(resolveMaterialCategory({ item_name: 'TMT 12mm Fe550D' })).toBe('Steel');
    expect(resolveMaterialCategory({ item_name: 'Site tools' })).toBe('Miscellaneous');
  });
});

describe('deliveredValueOfPO', () => {
  const po = {
    id: 'po1',
    status: 'Partially Received' as const,
    ...MULTI_ITEM_PO,
  };

  it('values a fully received PO at its grand total', () => {
    expect(deliveredValueOfPO({ ...po, status: 'Received' }, [])).toBe(po.grand_total);
  });

  it('takes a shortfall closed at receipt off a received PO (QA 1313: the invoice queue valued PO-0140 in full)', () => {
    const closed = { ...po, status: 'Received' as const, short_closures: [{ po_line_id: 'l1', item_name: 'x', unit: 'Bags', qty: 0.22, value: 77.88, at: '', by_name: '' }] };
    expect(deliveredValueOfPO(closed as never, [])).toBe(Math.round((po.grand_total - 77.88) * 100) / 100);
  });

  it('values a partially received PO from what was actually received, not a fixed share', () => {
    const grns = [{ po_id: 'po1', item_name: 'OPC 53 Cement', qty_received: 200 }];
    expect(deliveredValueOfPO(po, grns)).toBe(94400);
  });

  it('ignores receipts for other POs and caps the total at the PO value', () => {
    const grns = [
      { po_id: 'other', item_name: 'OPC 53 Cement', qty_received: 200 },
      { po_id: 'po1', item_name: 'OPC 53 Cement', qty_received: 100000 },
    ];
    expect(deliveredValueOfPO(po, grns)).toBe(po.grand_total);
  });

  it('counts nothing for POs that are not received yet', () => {
    expect(deliveredValueOfPO({ ...po, status: 'Issued' }, [])).toBe(0);
  });
});

import { computeReturnCredit, returnableQty, allocateCredit } from '@/lib/finance';

describe('computeReturnCredit', () => {
  it('credits the goods value plus GST for the returned quantity', () => {
    const po = { grand_total: 0, items: [line({ item_name: 'TMT Steel', rate: 50000, gst_percent: 18, quantity: 20 })] };
    // 10 MT * 50,000 * 1.18 (the old modal credited only 5,00,000)
    expect(computeReturnCredit(po, 'TMT Steel', 10)).toBe(590000);
  });

  it('does not credit freight, which is not refunded when goods go back', () => {
    const po = {
      grand_total: 0,
      items: [line({ item_name: 'Gitti', rate: 600, gst_percent: 5, quantity: 100, freight_amount: 8000 })],
    };
    expect(computeReturnCredit(po, 'Gitti', 10)).toBe(6300);
  });

  it('is zero for an item that is not on the PO', () => {
    expect(computeReturnCredit(MULTI_ITEM_PO, 'Sand', 5)).toBe(0);
  });
});

describe('returnableQty', () => {
  const grns = [
    { po_id: 'po1', item_name: 'OPC 53 Cement', qty_received: 600 },
    { po_id: 'po1', item_name: 'OPC 53 Cement', qty_received: 400 },
    { po_id: 'other', item_name: 'OPC 53 Cement', qty_received: 999 },
  ];

  it('is what was received minus earlier returns of the same item', () => {
    const priorReturns = [{ po_id: 'po1', lines: [{ item_name: 'OPC 53 Cement', qty_returned: 150 }] }];
    expect(returnableQty({ poId: 'po1', itemName: 'OPC 53 Cement', grns, challans: [], priorReturns })).toBe(850);
  });

  it('does not double count a delivery recorded as both a GRN and a challan', () => {
    const challans = [{ po_id: 'po1', lines: [{ item_name: 'OPC 53 Cement', qty_sent_site: 1000 }] }];
    expect(returnableQty({ poId: 'po1', itemName: 'OPC 53 Cement', grns, challans, priorReturns: [] })).toBe(1000);
  });

  it('uses challan deliveries when no GRN exists', () => {
    const challans = [{ po_id: 'po1', lines: [{ item_name: 'OPC 53 Cement', qty_sent_site: 300 }] }];
    expect(returnableQty({ poId: 'po1', itemName: 'OPC 53 Cement', grns: [], challans, priorReturns: [] })).toBe(300);
  });

  it('is zero when nothing was received and never negative', () => {
    expect(returnableQty({ poId: 'po1', itemName: 'Sand', grns, challans: [], priorReturns: [] })).toBe(0);
    const priorReturns = [{ po_id: 'po1', lines: [{ item_name: 'OPC 53 Cement', qty_returned: 5000 }] }];
    expect(returnableQty({ poId: 'po1', itemName: 'OPC 53 Cement', grns, challans: [], priorReturns })).toBe(0);
  });
});

describe('allocateCredit', () => {
  it('spreads a credit over open balances in order', () => {
    expect(allocateCredit([60000, 50000], 80000)).toEqual({ allocations: [60000, 20000], unapplied: 0 });
  });

  it('reports the part of a credit that no open balance can absorb', () => {
    expect(allocateCredit([60000, 50000], 150000)).toEqual({ allocations: [60000, 50000], unapplied: 40000 });
  });

  it('keeps the whole credit unapplied when nothing is open', () => {
    expect(allocateCredit([], 5000)).toEqual({ allocations: [], unapplied: 5000 });
  });
});

import { ageingBucket, ageingDays, bucketOutstanding, oldestOpenAgeingDays } from '@/lib/finance';

describe('payables ageing', () => {
  const now = new Date(2026, 11, 1, 12, 0); // 01-Dec-2026, local noon

  it('counts whole calendar days since the bill date', () => {
    expect(ageingDays('2026-11-01', now)).toBe(30);
    expect(ageingDays('2026-12-01', now)).toBe(0);
    expect(ageingDays(new Date(2026, 10, 20, 23, 30).toISOString(), now)).toBe(11);
  });

  it('never reports negative ageing for a future-dated bill or an unreadable date', () => {
    expect(ageingDays('2026-12-15', now)).toBe(0);
    expect(ageingDays('garbage', now)).toBe(0);
  });

  it('places the boundaries at 30, 31, 60 and 61 days', () => {
    expect(ageingBucket(0)).toBe('0-30');
    expect(ageingBucket(30)).toBe('0-30');
    expect(ageingBucket(31)).toBe('31-60');
    expect(ageingBucket(60)).toBe('31-60');
    expect(ageingBucket(61)).toBe('61+');
  });

  it('totals open balances by how old each bill really is', () => {
    const totals = bucketOutstanding(
      [
        { date: '2026-11-20', balance: 100000 }, // 11 days
        { date: '2026-10-15', balance: 50000 }, // 47 days
        { date: '2026-08-01', balance: 25000 }, // 122 days
        { date: '2026-08-01', balance: 0 }, // settled: ignored
      ],
      now
    );
    expect(totals).toEqual({ '0-30': 100000, '31-60': 50000, '61+': 25000 });
  });

  it('ages a party by its oldest open bill', () => {
    const days = oldestOpenAgeingDays(
      [
        { date: '2026-11-25', balance: 10 },
        { date: '2026-09-01', balance: 10 },
        { date: '2026-01-01', balance: 0 },
      ],
      now
    );
    expect(days).toBe(91);
    expect(oldestOpenAgeingDays([{ date: '2026-01-01', balance: 0 }], now)).toBe(0);
  });
});

import { fuelEfficiency } from '@/lib/finance';

describe('fuelEfficiency', () => {
  it('gives kilometres per litre for tippers', () => {
    // 245 km on 115 L = 2.13 km/L (the old form stored 0.47)
    expect(fuelEfficiency('Tipper', 245, 115)).toBe(2.13);
    expect(fuelEfficiency('Tipper', 100, 40)).toBe(2.5);
  });

  it('gives litres per hour for hour-metered machines', () => {
    expect(fuelEfficiency('Excavator', 8, 146)).toBe(18.25);
    expect(fuelEfficiency('DG Set', 10, 25)).toBe(2.5);
  });

  it('is zero when there is no usage or no fuel to divide by', () => {
    expect(fuelEfficiency('Tipper', 0, 40)).toBe(0);
    expect(fuelEfficiency('Tipper', 100, 0)).toBe(0);
    expect(fuelEfficiency('Excavator', 0, 40)).toBe(0);
  });
});

import { billRefOf, isCommittedPO } from '@/lib/finance';

describe('isCommittedPO', () => {
  it('counts issued and received POs as committed spend', () => {
    expect(isCommittedPO({ status: 'Issued' })).toBe(true);
    expect(isCommittedPO({ status: 'Partially Received' })).toBe(true);
    expect(isCommittedPO({ status: 'Received' })).toBe(true);
  });

  it('does not count POs awaiting approval or cancelled POs', () => {
    expect(isCommittedPO({ status: 'Pending Approval' })).toBe(false);
    expect(isCommittedPO({ status: 'Cancelled' })).toBe(false);
  });
});

import { labelSite, dieselSiteSplit, DIESEL_FALLBACK_RATE_PER_LITRE } from '@/lib/finance';

describe('labelSite', () => {
  const sites = [
    { id: 'site-odi', code: 'OD-01', name: 'OD-01 Narbhangpur Odisha' },
    { id: 'site-rjn', code: 'RJN', name: 'RAJNANDGAON SITE (NHAI)' },
  ];

  it('uses the name and code from the site list, even when the record carries an older name', () => {
    expect(labelSite('site-odi', sites, 'Odisha Mega Highway (Package 4)')).toEqual({
      siteName: 'OD-01 Narbhangpur Odisha',
      siteCode: 'OD-01',
    });
  });

  it('falls back to the name saved on the record when the site is not in the list', () => {
    expect(labelSite('site-gone', sites, 'Old Quarry Site')).toEqual({
      siteName: 'Old Quarry Site',
      siteCode: 'OLD',
    });
  });

  it('still returns a label when nothing is known about the site', () => {
    expect(labelSite('site-gone', sites)).toEqual({ siteName: 'Site', siteCode: 'SIT' });
  });
});

describe('dieselSiteSplit', () => {
  const sites = [
    { id: 'site-odi', code: 'OD-01', name: 'OD-01 Narbhangpur Odisha' },
    { id: 'site-rjn', code: 'RJN', name: 'RAJNANDGAON SITE (NHAI)' },
  ];

  it('groups litres by site using the site list names and the fallback rate', () => {
    const logs = [
      { site_id: 'site-odi', site_name: 'Odisha Mega Highway (Package 4)', litres_filled: 100 },
      { site_id: 'site-rjn', site_name: 'Rajnandgaon Bypass & ROB', litres_filled: 40 },
      { site_id: 'site-odi', site_name: 'Odisha Mega Highway (Package 4)', litres_filled: 60 },
    ];
    expect(dieselSiteSplit(logs, sites)).toEqual([
      {
        siteId: 'site-odi',
        siteName: 'OD-01 Narbhangpur Odisha',
        siteCode: 'OD-01',
        qty: 160,
        spend: Math.round(160 * DIESEL_FALLBACK_RATE_PER_LITRE),
      },
      {
        siteId: 'site-rjn',
        siteName: 'RAJNANDGAON SITE (NHAI)',
        siteCode: 'RJN',
        qty: 40,
        spend: Math.round(40 * DIESEL_FALLBACK_RATE_PER_LITRE),
      },
    ]);
  });

  it('is empty when there are no diesel logs', () => {
    expect(dieselSiteSplit([], sites)).toEqual([]);
  });
});

import { invoiceSettlement } from '@/lib/finance';

describe('invoiceSettlement', () => {
  const invoice = { invoice_number: 'INV-1', amount: 100000 };
  const payment = (extra: Record<string, unknown>) =>
    ({ invoice_number: 'INV-1', bill_number: 'INV-1', amount_paid: 0, tds_amount: 0, retention_amount: 0, advance_adjusted: 0, ...extra }) as never;

  it('has nothing settled and a Payment Ready status before any payment', () => {
    expect(invoiceSettlement(invoice, [])).toEqual({ settled: 0, balance: 100000, status: 'Payment Ready' });
  });

  it('counts cash, TDS, retention and the advance already adjusted as settled', () => {
    const result = invoiceSettlement(invoice, [
      payment({ amount_paid: 60000, tds_amount: 1000, retention_amount: 4000, advance_adjusted: 20000 }),
    ]);
    expect(result).toEqual({ settled: 85000, balance: 15000, status: 'Partially Paid' });
  });

  it('is Paid once the settled amount covers the invoice', () => {
    const result = invoiceSettlement(invoice, [
      payment({ amount_paid: 70000, advance_adjusted: 30000 }),
    ]);
    expect(result).toEqual({ settled: 100000, balance: 0, status: 'Paid' });
  });

  it('adds up several payments and ignores payments of other invoices', () => {
    const result = invoiceSettlement(invoice, [
      payment({ amount_paid: 40000 }),
      payment({ amount_paid: 10000 }),
      payment({ invoice_number: 'INV-2', bill_number: 'INV-2', amount_paid: 99999 }),
    ]);
    expect(result).toEqual({ settled: 50000, balance: 50000, status: 'Partially Paid' });
  });

  it('never reports a negative balance when an invoice is over-settled', () => {
    expect(invoiceSettlement(invoice, [payment({ amount_paid: 130000 })]).balance).toBe(0);
  });
});

import { defaultChallanLines } from '@/lib/finance';

describe('defaultChallanLines', () => {
  const twoLines = {
    id: 'po1',
    items: [
      line({ id: 'steel', item_name: 'TMT Steel', quantity: 10, unit: 'MT' }),
      line({ id: 'cement', item_name: 'Cement', quantity: 1000, unit: 'Bags' }),
    ],
  };
  const matrix = (steelSent: number, cementSent: number) =>
    poDeliveryMatrix(
      twoLines as never,
      [
        {
          po_id: 'po1',
          status: 'Dispatched',
          lines: [
            { po_line_id: 'steel', item_name: 'TMT Steel', qty_sent_site: steelSent },
            { po_line_id: 'cement', item_name: 'Cement', qty_sent_site: cementSent },
          ],
        },
      ],
      []
    );

  it('proposes the whole order on the first challan', () => {
    expect(defaultChallanLines(twoLines as never, poDeliveryMatrix(twoLines as never, [], []))).toEqual([
      { po_line_id: 'steel', item_name: 'TMT Steel', qty_required_po: 10, qty_received_shop: 10, qty_sent_site: 10 },
      { po_line_id: 'cement', item_name: 'Cement', qty_required_po: 1000, qty_received_shop: 1000, qty_sent_site: 1000 },
    ]);
  });

  it('proposes only what is still outstanding after earlier challans', () => {
    const lines = defaultChallanLines(twoLines as never, matrix(6, 1000));
    expect(lines.map((l) => l.qty_sent_site)).toEqual([4, 0]);
  });
});

import { poDeliveryMatrix } from '@/lib/finance';

import { poSettlementSummary } from '@/lib/finance';

describe('poSettlementSummary', () => {
  const invoices = [
    { po_id: 'po1', invoice_number: 'INV-1', amount: 60000 },
    { po_id: 'po1', invoice_number: 'INV-2', amount: 40000 },
    { po_id: 'other', invoice_number: 'INV-9', amount: 999999 },
  ] as never[];
  const payments = [
    { po_id: 'po1', invoice_number: 'INV-1', bill_number: 'INV-1', amount_paid: 60000, tds_amount: 0, retention_amount: 0, advance_adjusted: 0 },
    { po_id: 'po1', invoice_number: 'INV-2', bill_number: 'INV-2', amount_paid: 10000, tds_amount: 0, retention_amount: 0, advance_adjusted: 0 },
  ] as never[];

  it('totals what has been invoiced, settled and is still owed on the invoices of one PO', () => {
    expect(poSettlementSummary({ id: 'po1', grand_total: 150000 } as never, invoices, payments)).toEqual({
      poValue: 150000,
      invoiced: 100000,
      settled: 70000,
      invoiceBalance: 30000,
      yetToInvoice: 50000,
    });
  });

  it('never reports a negative amount yet to invoice', () => {
    expect(poSettlementSummary({ id: 'po1', grand_total: 80000 } as never, invoices, payments).yetToInvoice).toBe(0);
  });

  it('is all zero apart from the PO value before any invoice', () => {
    expect(poSettlementSummary({ id: 'po1', grand_total: 150000 } as never, [], [])).toEqual({
      poValue: 150000,
      invoiced: 0,
      settled: 0,
      invoiceBalance: 0,
      yetToInvoice: 150000,
    });
  });
});

import { poNetPosition, availableReturnCredit, applyDebitNote, isDeliveredChallan } from '@/lib/finance';

describe('poNetPosition: ordered, delivered, returned and net', () => {
  const po = {
    id: 'PO-NET',
    grand_total: 11800,
    items: [{ id: 'pipe', item_name: 'PVC Pipe 4in', specifications: '', unit: 'Nos', quantity: 100, rate: 100, gst_percent: 18, amount: 10000, freight_amount: 0 }],
  };
  const challan = (status: string | undefined, qty: number, received?: number) => ({
    po_id: 'PO-NET',
    status,
    lines: [{ po_line_id: 'pipe', item_name: 'PVC Pipe 4in', qty_sent_site: qty, qty_received_site: received }],
  });
  const ret = (qty: number) => ({
    po_id: 'PO-NET',
    debit_note_amount: qty * 118,
    debit_note_number: `DN-${qty}`,
    lines: [{ item_name: 'PVC Pipe 4in', qty_returned: qty, total_deduction: qty * 118 }],
  });

  it('nets a return off what was delivered, in quantity and in value', () => {
    const net = poNetPosition(po, { challans: [challan('Received', 100)], grns: [], returns: [ret(15)] });
    expect(net.lines[0]).toMatchObject({ ordered: 100, delivered: 100, returned: 15, net: 85, deliveredValue: 11800, returnedValue: 1770, netValue: 10030 });
    expect(net).toMatchObject({ orderedValue: 11800, deliveredValue: 11800, returnedValue: 1770, netValue: 10030, returnCount: 1 });
  });

  it('counts only what reached site: confirmed quantities, not goods in transit or refused', () => {
    const net = poNetPosition(po, {
      challans: [challan('Discrepancy', 60, 55), challan('Dispatched', 20), challan('Rejected', 10)],
      grns: [{ po_id: 'PO-NET', item_name: 'PVC Pipe 4in', qty_received: 55 }],
      returns: [],
    });
    expect(net.lines[0]).toMatchObject({ delivered: 55, returned: 0, net: 55 });
    expect([undefined, 'Received', 'Discrepancy'].map((s) => isDeliveredChallan({ status: s }))).toEqual([true, true, true]);
    expect(['Dispatched', 'Rejected'].map((s) => isDeliveredChallan({ status: s }))).toEqual([false, false]);
  });

  it('ignores returns on other POs', () => {
    const net = poNetPosition(po, { challans: [challan('Received', 100)], grns: [], returns: [{ ...ret(10), po_id: 'PO-OTHER' }] });
    expect(net.lines[0].net).toBe(100);
    expect(net.returnedValue).toBe(0);
  });
});

describe('debit notes on bills', () => {
  const bill = {
    amount_to_pay: 11800,
    net_payable: 11800,
    three_way_match: { po_amount: 11800, grn_calculated_value: 11800, bill_amount: 11800, is_matched: true, variance_percentage: 0, warnings: [] },
  };

  it('takes the credit off what is owed and matches the bill less the debit note against net delivered', () => {
    const after = applyDebitNote(bill, 1770, 'DN-15');
    expect(after).toMatchObject({ amount_to_pay: 10030, net_payable: 10030, debit_note_adjusted: 1770, debit_note_numbers: ['DN-15'] });
    expect(after.three_way_match).toMatchObject({ grn_calculated_value: 10030, bill_amount: 11800, debit_note_amount: 1770, is_matched: true });
    expect(after.three_way_match.warnings.join(' ')).toContain('DN-15');

    const twice = applyDebitNote(after, 1180, 'DN-10');
    expect(twice).toMatchObject({ amount_to_pay: 8850, debit_note_adjusted: 2950, debit_note_numbers: ['DN-15', 'DN-10'] });
    expect(twice.three_way_match).toMatchObject({ grn_calculated_value: 8850, debit_note_amount: 2950, is_matched: true });
  });

  it('carries forward only the credit no bill has absorbed yet', () => {
    const returns = [{ debit_note_amount: 1770 }, { debit_note_amount: 1180 }];
    expect(availableReturnCredit(returns, [])).toBe(2950);
    expect(availableReturnCredit(returns, [{ debit_note_adjusted: 1770 }, {}])).toBe(1180);
    expect(availableReturnCredit(returns, [{ debit_note_adjusted: 5000 }])).toBe(0);
  });
});

describe('mess category', () => {
  it('reports "Mess Items" and "Mess Item" as one category', () => {
    expect(resolveMaterialCategory({ category: 'Mess Items', item_name: 'Onion' })).toBe('Mess Item');
    expect(resolveMaterialCategory({ category: 'mess item', item_name: 'Potato' })).toBe('Mess Item');
  });
});

describe('returns in delivered value and invoice settlement', () => {
  it('takes goods sent back off what a PO delivered', () => {
    const po = { id: 'PO-R', status: 'Received' as const, grand_total: 11800, items: [] };
    expect(deliveredValueOfPO(po, [], [{ po_id: 'PO-R', debit_note_amount: 1770 }, { po_id: 'PO-OTHER', debit_note_amount: 500 }])).toBe(10030);
  });

  it('counts a debit note towards settling the vendor invoice', async () => {
    const { invoiceSettlement } = await import('@/lib/finance');
    const paidNet = { invoice_number: 'INV-9', bill_number: 'INV-9', amount_paid: 10030, tds_amount: 0, retention_amount: 0, advance_adjusted: 0, debit_note_adjusted: 1770 };
    expect(invoiceSettlement({ invoice_number: 'INV-9', amount: 11800 }, [paidNet])).toMatchObject({ balance: 0, status: 'Paid' });
  });
});
