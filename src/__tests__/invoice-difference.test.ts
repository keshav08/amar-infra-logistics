import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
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
import { creditorsForOwner } from '@/lib/creditors-view';
import { outstandingAmountOf, paymentAgeDays, poBalancePayable, poSettlementSummary } from '@/lib/finance';
import { pendingWork, waitBucket } from '@/lib/pending-work';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import { deliveryValueOf, splitForPartBill } from '@/lib/invoice-billing';
import { paymentsLedgerRows } from '@/lib/payment-ledger';
import { buildPurchaseRows } from '@/lib/purchase-trail';
import {
  differenceNeedsDirector,
  differenceText,
  invoiceCovers,
  invoiceDifference,
  invoiceDifferenceProblem,
  paymentAgainstPO,
} from '@/lib/invoice-difference';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { sumMoney } from '@/lib/amounts';
import type { Invoice, PaymentRecord, PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

/**
 * Changes.pdf 5.2 to 5.4: the invoice shows the PO amount, the invoice amount and the difference, with a reason; the
 * invoice amount is what is owed; a part bill keeps the PO waiting for the rest.
 */
const STEEL_MT = 60000 * 1.18;
const CEMENT_BAG = 400 * 1.18;
const PURCHASER = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };

const poNow = (po: PurchaseOrder) => dbStore.getPOs().find((p) => p.id === po.id)!;
const tasksOf = (po: PurchaseOrder) => dbStore.getPayments().filter((p) => p.po_id === po.id);
const queueRow = (po: PurchaseOrder) =>
  posAwaitingInvoice([poNow(po)], { grns: dbStore.getGRNs(), invoices: dbStore.getInvoices(), returns: dbStore.getPurchaseReturns() })[0];
const owedOnPO = (po: PurchaseOrder) =>
  creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments() }).balanceOfPO(po.id);

/** Logs an invoice as the form does: against what the deliveries waiting are worth, with the reason given. */
function logInvoice(po: PurchaseOrder, number: string, amount: number, extra: Partial<Invoice> = {}) {
  const poAmount = extra.po_amount ?? sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf));
  const difference = invoiceDifference({ poAmount, amount, returnedInInvoice: extra.returned_in_invoice });
  return dbStore.addInvoice(
    {
      invoice_number: number,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: '2026-12-10',
      amount,
      po_amount: poAmount,
      difference,
      status: 'Payment Ready',
      files: [],
      uploaded_by_id: PURCHASER.id,
      uploaded_by_name: PURCHASER.name,
      ...extra,
    },
    PURCHASER.name,
    PURCHASER.role
  );
}

/** 10 MT of steel received (₹7,08,000 with GST); the cement is still to come. */
function steelReceived() {
  const po = createTwoLinePO();
  receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
  return po;
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the difference and its reason', () => {
  it('is the invoice less any returned goods it still bills, less the PO amount', () => {
    expect(invoiceDifference({ poAmount: 100000, amount: 97000 })).toBe(-3000);
    expect(invoiceDifference({ poAmount: 90000, amount: 100000, returnedInInvoice: 10000 })).toBe(0);
  });

  it('needs a reason from a rupee up; a note for Other; a part bill only below the PO amount', () => {
    expect(invoiceDifferenceProblem({ difference: -0.6 })).toBeNull();
    expect(invoiceDifferenceProblem({ difference: -3000 })).toBe('The invoice is ₹3,000 less than the PO amount: pick the reason for the difference.');
    expect(invoiceDifferenceProblem({ difference: -3000, reason: 'other', note: ' ' })).toMatch(/Write a note/);
    expect(invoiceDifferenceProblem({ difference: 500, reason: 'part_bill' })).toMatch(/A part bill is less than the PO amount/);
    expect(invoiceDifferenceProblem({ difference: -3000, reason: 'discount' })).toBeNull();
  });

  it('sends an invoice more than 2% above the PO amount to the Director', () => {
    expect(differenceNeedsDirector({ poAmount: 100000, difference: 2000 })).toBe(false);
    expect(differenceNeedsDirector({ poAmount: 100000, difference: 2000.01 })).toBe(true);
    expect(differenceNeedsDirector({ poAmount: 100000, difference: -50000 })).toBe(false);
  });

  it('reads as words', () => {
    expect(differenceText({ po_amount: 100000, difference: -3000, difference_reason: 'discount', difference_note: 'early payment' })).toBe(
      '₹3,000 less than the PO amount (₹1,00,000): Discount, early payment'
    );
    expect(differenceText({ po_amount: 100000, difference: 0 })).toBe('');
    expect(differenceText({ difference: -3000 })).toBe('');
  });

  it('decides how much of the received value an invoice covers', () => {
    expect(invoiceCovers({ amount: 50000 })).toBe(50000);
    expect(invoiceCovers({ amount: 50000, po_amount: 200000, difference: -150000, difference_reason: 'part_bill' })).toBe(50000);
    expect(invoiceCovers({ amount: 194000, po_amount: 200000, difference: -6000, difference_reason: 'discount' })).toBe(200000);
    expect(invoiceCovers({ amount: 210000, po_amount: 200000, difference: 10000, difference_reason: 'extra_charges' })).toBe(210000);
  });

  it('is refused by the store without its reason, as in the form', () => {
    const po = steelReceived();
    expect(() => logInvoice(po, 'NO/1', 700000)).toThrow(/pick the reason/);
    expect(() => logInvoice(po, 'NO/2', 720000, { difference_reason: 'part_bill' })).toThrow(/A part bill is less/);
    expect(dbStore.getInvoices().filter((i) => i.po_id === po.id)).toHaveLength(0);
  });
});

describe('an invoice with a difference other than a part bill (5.3)', () => {
  it('is owed at the invoice amount and closes the PO for invoicing', () => {
    const po = steelReceived();
    logInvoice(po, 'D/1', 700000, { difference_reason: 'discount', difference_note: 'Cash discount' });
    const [row] = tasksOf(po);
    expect(row).toMatchObject({ bill_amount: 700000, amount_to_pay: 700000, bill_po_amount: 10 * STEEL_MT, bill_difference: -8000, bill_difference_reason: 'discount' });
    expect(outstandingAmountOf(row)).toBe(700000);
    expect(owedOnPO(po)).toBe(700000);
    expect(queueRow(po)).toBeUndefined();
    // The PO owes the invoice for the steel and the cement still to come
    expect(poBalancePayable(poNow(po), tasksOf(po))).toBe(700000 + 1000 * CEMENT_BAG);
    expect(poSettlementSummary(poNow(po), dbStore.getInvoices(), tasksOf(po)).yetToInvoice).toBe(1000 * CEMENT_BAG);
    // The purchase trail owes the same, and says why the bill is lower
    const trail = buildPurchaseRows({
      requirements: dbStore.getRequirements(),
      pos: dbStore.getPOs(),
      challans: dbStore.getChallans(),
      grns: dbStore.getGRNs(),
      invoices: dbStore.getInvoices(),
      payments: dbStore.getPayments(),
      returns: dbStore.getPurchaseReturns(),
    }).find((r) => r.id === po.requirement_id)!;
    expect(trail.outstanding).toBe(700000);
    expect(trail.invoiceDifferences).toEqual(['D/1: ₹8,000 less than the PO amount (₹7,08,000): Discount, Cash discount']);
  });

  it('above the PO amount by more than 2% waits for the Director, even on an approved delivery', () => {
    const po = steelReceived();
    dbStore.approvePayment(tasksOf(po)[0].id, 'Karan', 'director');
    logInvoice(po, 'X/1', 730000, { difference_reason: 'extra_charges', difference_note: 'Unloading' });
    const [row] = tasksOf(po);
    expect(row.status).toBe('Pending');
    expect(row.approved_by).toBeUndefined();
    const notice = dbStore.getNotifications().find((n) => n.title === `Approve payment: ${po.po_number}`);
    expect(notice?.message).toContain('₹22,000 more than the PO amount (₹7,08,000): Extra charges, Unloading');
  });

  it('within 2% keeps the approval it had', () => {
    const po = steelReceived();
    dbStore.approvePayment(tasksOf(po)[0].id, 'Karan', 'director');
    logInvoice(po, 'X/2', 715000, { difference_reason: 'rate_difference' });
    expect(tasksOf(po)[0].status).toBe('Approved');
  });

  it('cannot be kept approved by the purchase team on the server once it is more than 2% over', () => {
    const associate = { id: 'u-assoc', name: 'Alok', phone: '9000000002', role: 'purchaser' } as PublicUser;
    const director = { id: 'u-dir', name: 'Karan', phone: '9000000004', role: 'director' } as PublicUser;
    const approved = { id: 'PAY-1', po_id: 'PO-1', site_id: 'site-odi', status: 'Approved', bill_amount: 0 };
    const billed = { ...approved, bill_amount: 730000, bill_po_amount: 708000, bill_difference: 22000 };
    const write = (user: PublicUser, record: Record<string, unknown>) => authorizeWrite(user, { collection: 'siteprocure_payments', record }, approved).ok;
    expect(write(associate, billed)).toBe(false);
    expect(write(associate, { ...billed, status: 'Pending' })).toBe(true);
    expect(write(associate, { ...billed, bill_amount: 715000, bill_difference: 7000 })).toBe(true);
    expect(write(director, billed)).toBe(true);
  });
});

describe('a part bill (5.4)', () => {
  it('bills part of the deliveries; the rest waits on the Invoice tab for the next invoice', () => {
    const po = steelReceived();
    logInvoice(po, 'P/1', 200000, { difference_reason: 'part_bill' });

    const billed = tasksOf(po).find((p) => p.bill_number === 'P/1')!;
    const rest = tasksOf(po).find((p) => p.rest_of_bill === 'P/1')!;
    expect(billed).toMatchObject({ bill_amount: 200000, amount_to_pay: 200000, bill_difference_reason: 'part_bill' });
    expect(billed.three_way_match).toMatchObject({ grn_calculated_value: 200000, is_matched: true });
    expect(rest).toMatchObject({ bill_amount: 0, amount_to_pay: 10 * STEEL_MT - 200000, status: 'Pending' });
    // Payments shows the bill only; Creditors owes the invoice
    expect(paymentsLedgerRows(tasksOf(po), [])).toHaveLength(1);
    expect(owedOnPO(po)).toBe(200000);
    expect(queueRow(po)).toMatchObject({ balanceToInvoice: 10 * STEEL_MT - 200000, partBills: ['P/1'] });
    expect(poBalancePayable(poNow(po), tasksOf(po))).toBe(poNow(po).grand_total);

    // The next invoice, with its own number, takes the rest
    expect(dbStore.getDeliveriesAwaitingInvoice(po.id).map((p) => p.id)).toEqual([rest.id]);
    logInvoice(po, 'P/2', 10 * STEEL_MT - 200000);
    expect(tasksOf(po).filter((p) => p.bill_amount > 0).map((p) => [p.bill_number, p.bill_amount])).toEqual([
      ['P/1', 200000],
      ['P/2', 10 * STEEL_MT - 200000],
    ]);
    expect(queueRow(po)).toBeUndefined();
    expect(owedOnPO(po)).toBe(10 * STEEL_MT);
    expect(poBalancePayable(poNow(po), tasksOf(po))).toBe(poNow(po).grand_total);
  });

  it('can be closed with a reason: the rest is written off and leaves the Invoice tab', () => {
    const po = steelReceived();
    logInvoice(po, 'P/1', 200000, { difference_reason: 'part_bill' });
    expect(() => dbStore.closePOInvoicing(po.id, { reason: 'other' }, PURCHASER)).toThrow(/Write a note/);

    const closure = dbStore.closePOInvoicing(po.id, { reason: 'discount', note: 'Vendor waived the rest' }, PURCHASER);
    expect(closure).toMatchObject({ amount: 10 * STEEL_MT - 200000, rows_value: 10 * STEEL_MT - 200000, reason: 'discount', closed_by_name: 'Purchaser' });
    expect(tasksOf(po).some((p) => p.rest_of_bill)).toBe(false);
    expect(queueRow(po)).toBeUndefined();
    expect(poNow(po).invoicing_closures).toHaveLength(1);
    // Owed: the part bill, and the cement still to come
    expect(poBalancePayable(poNow(po), tasksOf(po))).toBe(200000 + 1000 * CEMENT_BAG);
    expect(() => dbStore.closePOInvoicing(po.id, { reason: 'discount' }, PURCHASER)).toThrow(/Nothing a part bill left/);
  });

  it('shares the advance: the bill takes what it can, the rest keeps the remainder', () => {
    const row = {
      id: 'PAY-1',
      po_id: 'PO-1',
      advance_adjusted: 100000,
      amount_to_pay: 608000,
      net_payable: 608000,
      bill_number: '',
      bill_amount: 0,
      three_way_match: { po_amount: 1180000, grn_calculated_value: 708000, bill_amount: 0, is_matched: false, variance_percentage: 0, warnings: [] },
      created_at: '2026-12-05T10:00:00Z',
    } as unknown as PaymentRecord;
    const { billed, rest } = splitForPartBill(row, 50000, { id: 'PAY-2', partBill: 'P/1' }, '2026-12-10T10:00:00Z');
    expect(billed).toMatchObject({ advance_adjusted: 50000, amount_to_pay: 0 });
    expect(rest).toMatchObject({ id: 'PAY-2', rest_of_bill: 'P/1', advance_adjusted: 50000, amount_to_pay: 608000, created_at: '2026-12-05T10:00:00Z' });
    expect(rest.three_way_match.grn_calculated_value).toBe(658000);
  });
});

describe('an invoice for deliveries with goods sent back before it (3.2, case 1)', () => {
  function steelAndCementWithReturn() {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 4 }, { lineId: 'cement', qty: 500 }]));
    dbStore.addPurchaseReturn(
      {
        return_number: 'RET-T-1',
        po_id: po.id,
        po_number: po.po_number,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_id: po.site_id,
        site_name: po.site_name,
        date: '2026-12-08',
        reason: 'damaged',
        status: 'Raised',
        photos: [],
        debit_note_amount: 100 * CEMENT_BAG,
        lines: [{ id: 'rl-1', return_id: '', item_name: 'OPC 53 Cement', qty_returned: 100, unit: 'Bags', unit_rate: 400, total_deduction: 100 * CEMENT_BAG }],
        created_by_id: PURCHASER.id,
        created_by_name: PURCHASER.name,
      },
      PURCHASER.name,
      PURCHASER.role
    );
    return po;
  }
  const kept = 4 * STEEL_MT + 400 * CEMENT_BAG;

  it('shows the PO amount after the return; an invoice for what was kept is owed in full', () => {
    const po = steelAndCementWithReturn();
    expect(sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf))).toBe(kept);
    logInvoice(po, 'NET/1', kept);
    const [row] = tasksOf(po);
    expect(row).toMatchObject({ bill_amount: kept, amount_to_pay: kept, bill_difference: 0 });
    expect(owedOnPO(po)).toBe(kept);
  });

  it('an invoice that still bills the returned goods has their debit note taken off, with no difference', () => {
    const po = steelAndCementWithReturn();
    const gross = kept + 100 * CEMENT_BAG;
    logInvoice(po, 'GROSS/1', gross, { returned_in_invoice: 100 * CEMENT_BAG });
    const [row] = tasksOf(po);
    expect(row).toMatchObject({ bill_amount: gross, amount_to_pay: kept, bill_difference: 0 });
    expect(outstandingAmountOf(row)).toBe(kept);
    expect(owedOnPO(po)).toBe(kept);
  });
});

describe("the Director's approval says how the invoice compares with the PO (QA 1112, D5)", () => {
  it('a ₹10,500 invoice on a ₹10,000 PO with "Extra charges": 5% more, over the tolerance', () => {
    expect(paymentAgainstPO({ bill_po_amount: 10000, bill_difference: 500, bill_difference_reason: 'extra_charges' })).toEqual({
      text: '₹500 more than the PO amount (₹10,000), 5%: Extra charges',
      differs: true,
      overTolerance: true,
    });
  });

  it('within the tolerance, the same amount, or nothing compared', () => {
    expect(paymentAgainstPO({ bill_po_amount: 10000, bill_difference: -300, bill_difference_reason: 'discount', bill_difference_note: ' early payment ' })).toMatchObject({
      text: '₹300 less than the PO amount (₹10,000), 3%: Discount, early payment',
      overTolerance: false,
    });
    expect(paymentAgainstPO({ bill_po_amount: 10000, bill_difference: 150, bill_difference_reason: 'rate_difference' })?.overTolerance).toBe(false);
    expect(paymentAgainstPO({ bill_po_amount: 10000, bill_difference: 0.4 })).toEqual({ text: 'Same as the PO amount (₹10,000)', differs: false, overTolerance: false });
    expect(paymentAgainstPO({})).toBeNull();
  });
});

describe("an invoice's date is the date its payment ages from (QA 1112, K2)", () => {
  // 11 Dec, midday in India: an invoice dated 30 Nov has waited 11 days
  const ON_11_DEC = new Date('2026-12-11T12:00:00+05:30');

  it('puts the invoice date on the payment row, so a 30 Nov bill waits 8-15 days, not "today"', () => {
    const po = steelReceived();
    logInvoice(po, 'K2/1', 10 * STEEL_MT, { date: '2026-11-30' });
    const row = tasksOf(po).find((p) => p.bill_number === 'K2/1')!;
    expect(row.bill_date).toBe('2026-11-30');
    expect(paymentAgeDays(row, ON_11_DEC)).toBe(11);
    expect(waitBucket(paymentAgeDays(row, ON_11_DEC))).toBe('8-15');

    const home = pendingWork({ pos: dbStore.getPOs(), grns: dbStore.getGRNs(), invoices: dbStore.getInvoices(), returns: dbStore.getPurchaseReturns(), payments: dbStore.getPayments() }, 'all', ON_11_DEC);
    expect(home.payments.rows.find((r) => r.paymentId === row.id)?.days).toBe(11);
  });

  it('leaves the rest of a part bill undated: it waits for its own invoice', () => {
    const po = steelReceived();
    logInvoice(po, 'K2/P1', 200000, { date: '2026-11-30', difference_reason: 'part_bill' });
    const rest = tasksOf(po).find((p) => p.rest_of_bill === 'K2/P1')!;
    expect(tasksOf(po).find((p) => p.bill_number === 'K2/P1')?.bill_date).toBe('2026-11-30');
    expect(rest.bill_date).toBeUndefined();
  });
});
