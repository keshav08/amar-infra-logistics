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
import { invoiceSettlement, outstandingAmountOf, poBalancePayable } from '@/lib/finance';
import { buildPurchaseRows } from '@/lib/purchase-trail';
import { lineAmount, sumMoney } from '@/lib/amounts';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, dispatchLines, line, raisePOWith, receiveAll, receiveLines } from './helpers/lifecycle-fixtures';

/**
 * Item 40 of the client's list: what is owed to a vendor must be the same on the Payments row, the pay form,
 * Creditors, the Director's home and the PO card: the invoice, less the advance, goods sent back and what was paid.
 * Logging an invoice used to set the bill but leave the row asking for the goods at PO prices.
 */
const DIRECTOR_ACTOR = { id: 'user-karan', name: 'Karan', role: 'director' as const };

function invoice(po: PurchaseOrder, invoiceNumber: string, amount: number, grnIds?: string[]) {
  return dbStore.addInvoice(
    {
      invoice_number: invoiceNumber,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: '2026-12-08',
      amount,
      status: 'Payment Ready',
      ...(grnIds ? { grn_ids: grnIds } : {}),
      files: [],
      uploaded_by_id: 'user-purchaser',
      uploaded_by_name: 'Alok Khandelwal',
    },
    'Alok Khandelwal',
    'purchaser'
  );
}

function sendBack(po: PurchaseOrder, itemName: string, qty: number, unit: string, credit: number, from: { challan_id?: string; grn_id?: string } = {}) {
  return dbStore.addPurchaseReturn(
    {
      ...from,
      return_number: `RET-${itemName}-${qty}`,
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
      debit_note_amount: credit,
      lines: [{ id: 'rl-1', return_id: '', item_name: itemName, qty_returned: qty, unit, unit_rate: 0, total_deduction: credit }],
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
    },
    'Alok Khandelwal',
    'purchaser'
  );
}

const rowsOf = (po: PurchaseOrder) => dbStore.getPayments().filter((p) => p.po_id === po.id);
const ledger = () =>
  creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments(), returns: dbStore.getPurchaseReturns() });
/** The purchase trail's money figures for the PO's purchase. */
const trailOf = (po: PurchaseOrder) =>
  buildPurchaseRows({
    requirements: dbStore.getRequirements(),
    pos: dbStore.getPOs(),
    challans: dbStore.getChallans(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    returns: dbStore.getPurchaseReturns(),
  }).find((r) => r.pos.some((p) => p.id === po.id))!;
const invoiceStatus = (number: string) => {
  const inv = dbStore.getInvoices().find((i) => i.invoice_number === number)!;
  return invoiceSettlement(inv, dbStore.getPayments());
};
/** Every screen's figure for what is owed on the PO. */
const owedEverywhere = (po: PurchaseOrder) => ({
  paymentsRows: sumMoney(rowsOf(po).filter((p) => p.bill_amount > 0).map(outstandingAmountOf)),
  creditors: ledger().balanceOfPO(po.id),
  poCard: poBalancePayable(dbStore.getPOById(po.id)!, dbStore.getPayments()),
});

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('Badri Prasad Gupta & Sons: a ₹3,100 invoice for three deliveries, nothing paid', () => {
  it('owes ₹3,100 on Payments, Creditors and the PO, never ₹1,000', () => {
    // Deliveries of ₹1,500, ₹600 and ₹1,000 (demo PO-0084), at ₹100 a bag with no GST
    const po = raisePOWith([line('bag', 'Cement OPC 53', 'Bags', 31, 100, 0)]);
    for (const qty of [15, 6, 10]) receiveLines(dispatchLines(po, [{ lineId: 'bag', qty }]));
    expect(rowsOf(po).map((p) => p.amount_to_pay).sort((a, b) => a - b)).toEqual([600, 1000, 1500]);

    invoice(po, 'BPG/54654', 3100);

    expect(rowsOf(po)).toHaveLength(1);
    expect(rowsOf(po)[0]).toMatchObject({ bill_amount: 3100, amount_to_pay: 3100, status: 'Pending' });
    expect(owedEverywhere(po)).toEqual({ paymentsRows: 3100, creditors: 3100, poCard: 3100 });
    expect(ledger().total).toBeGreaterThanOrEqual(3100);
  });
});

describe('an invoice that differs from the goods at PO prices', () => {
  // 1 line, ₹4,864 delivered at PO prices; the vendor bills ₹4,700.50 (walkthrough steps 5 to 7)
  const raise = () => raisePOWith([line('agg', 'Gitti 20mm', 'CUM', 4, 1030.51, 18)]);

  it('is owed at the invoice: ₹4,700.50, to the paisa, everywhere', () => {
    const po = raise();
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    expect(rowsOf(po)[0].amount_to_pay).toBe(4864.01);

    invoice(po, 'GT/4700', 4700.5);

    const [row] = rowsOf(po);
    expect(row).toMatchObject({ bill_amount: 4700.5, amount_to_pay: 4700.5, net_payable: 4700.5 });
    expect(row.three_way_match.variance_percentage).not.toBe(0);
    expect(owedEverywhere(po)).toEqual({ paymentsRows: 4700.5, creditors: 4700.5, poCard: 4700.5 });
  });

  it('a return after the invoice comes off it, and paying what is left closes it with nothing overpaid', () => {
    const po = raise();
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    invoice(po, 'GT/4700', 4700.5);
    sendBack(po, 'Gitti 20mm', 0.8, 'CUM', 973);

    expect(owedEverywhere(po)).toEqual({ paymentsRows: 3727.5, creditors: 3727.5, poCard: 3727.5 });

    const [row] = rowsOf(po);
    dbStore.approvePayment(row.id, 'Karan', 'director');
    dbStore.markPaymentPaid(row.id, 3727.5, 'NEFT/RTGS', 'UTR-GT-1', '', false, 'Alok Khandelwal');
    expect(rowsOf(po)[0]).toMatchObject({ status: 'Paid', amount_paid: 3727.5, balance_outstanding: 0 });
    expect(owedEverywhere(po)).toEqual({ paymentsRows: 0, creditors: 0, poCard: 0 });
    const inv = dbStore.getInvoices().find((i) => i.invoice_number === 'GT/4700')!;
    expect(invoiceSettlement(inv, dbStore.getPayments())).toMatchObject({ balance: 0, status: 'Paid' });
  });
});

describe('DB Commercial on live: 15.13 MT ordered, the challan box took only 15.1', () => {
  it('owes the ₹11,38,828 invoice on Payments as in Creditors, and the last 0.03 MT can still be received', () => {
    const po = raisePOWith([line('steel', 'Steel', 'MT', 15.13, 63787.84, 18)]);
    receiveLines(dispatchLines(po, [{ lineId: 'steel', qty: 15.1 }]));
    // 15.1 MT at ₹63,787.84 + 18% GST, to the paisa (live has ₹11,36,572, rounded to the rupee)
    expect(rowsOf(po)[0].amount_to_pay).toBe(1136571.73);

    invoice(po, '1786/26-27', 1138828);
    expect(rowsOf(po)[0]).toMatchObject({ bill_amount: 1138828, amount_to_pay: 1138828 });
    expect(owedEverywhere(po).paymentsRows).toBe(1138828);
    expect(owedEverywhere(po).creditors).toBe(1138828);

    receiveLines(dispatchLines(po, [{ lineId: 'steel', qty: 0.03 }]));
    expect(dbStore.getPOById(po.id)?.status).toBe('Received');
  });
});

describe('an invoice logged before the goods arrive', () => {
  it('bills them when they are received, at the invoice', () => {
    const po = raisePOWith([line('agg', 'Gitti 20mm', 'CUM', 4, 1030.51, 18)]);
    invoice(po, 'EARLY/1', 4700.5);
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    const [row] = rowsOf(po);
    expect(row).toMatchObject({ bill_number: 'EARLY/1', bill_amount: 4700.5, amount_to_pay: 4700.5 });
    expect(owedEverywhere(po)).toEqual({ paymentsRows: 4700.5, creditors: 4700.5, poCard: 4700.5 });
  });
});

describe('an advance, goods sent back before the bill, and a bill that leaves them out', () => {
  it('takes the returned goods off once, not twice', () => {
    const po = createTwoLinePO(); // steel 10 MT at ₹60,000 + 18%, cement 1,000 bags; ₹11,80,000 in all
    const advance = dbStore.requestPOAdvance(po.id, { amount: 118000 }, DIRECTOR_ACTOR);
    dbStore.approvePOAdvance(advance.id, DIRECTOR_ACTOR);
    dbStore.payPOAdvance(advance.id, { payment_mode: 'NEFT/RTGS', utr_reference: 'UTR-ADV-1' }, DIRECTOR_ACTOR);

    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }])); // ₹7,08,000; the ₹1,18,000 advance comes off
    expect(rowsOf(po)[0]).toMatchObject({ advance_adjusted: 118000, amount_to_pay: 590000 });
    const oneMT = sumMoney([lineAmount(1, 60000), 10800]);
    sendBack(po, 'TMT Steel Fe550D', 1, 'MT', oneMT);
    expect(rowsOf(po)[0].amount_to_pay).toBe(519200);

    // The vendor bills the 9 MT kept: ₹6,37,200
    invoice(po, 'STEEL/9MT', 637200);
    const [row] = rowsOf(po);
    expect(row.debit_note_in_bill).toBe(70800);
    expect(row.amount_to_pay).toBe(519200);
    expect(ledger().balanceOfPO(po.id)).toBe(519200);
  });
});

/**
 * Item 41: "When I return goods the effect must reach the payment side. It must show on the PO and at the invoice.
 * Whatever is returned must be minus." Payments, Creditors, the PO, the invoice and the purchase trail must agree.
 * 4 CUM of Gitti at ₹1,030.51 + 18% GST is ₹4,864.01; 0.8 CUM goes back, a debit note of ₹973.
 */
describe('goods returned', () => {
  const raise = () => raisePOWith([line('agg', 'Gitti 20mm', 'CUM', 4, 1030.51, 18)]);

  it('before the invoice: the vendor bills what was kept, and every screen owes that', () => {
    const po = raise();
    const challan = dispatchLines(po, [{ lineId: 'agg', qty: 4 }]);
    receiveLines(challan);
    sendBack(po, 'Gitti 20mm', 0.8, 'CUM', 973, { challan_id: challan.id });
    expect(rowsOf(po)[0].amount_to_pay).toBe(3891.01);

    invoice(po, 'GT/KEPT', 3891.01);
    expect(owedEverywhere(po)).toEqual({ paymentsRows: 3891.01, creditors: 3891.01, poCard: 3891.01 });
    expect(invoiceStatus('GT/KEPT')).toMatchObject({ balance: 3891.01, status: 'Payment Ready' });
    expect(trailOf(po)).toMatchObject({ invoiced: 3891.01, paid: 0, outstanding: 3891.01 });
  });

  it('before the invoice, with a bill that still includes the returned goods: the debit note comes off it', () => {
    const po = raise();
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    sendBack(po, 'Gitti 20mm', 0.8, 'CUM', 973);
    invoice(po, 'GT/ALL', 4864.01);
    expect(owedEverywhere(po)).toEqual({ paymentsRows: 3891.01, creditors: 3891.01, poCard: 3891.01 });
    expect(trailOf(po)).toMatchObject({ invoiced: 3891.01, outstanding: 3891.01 });
  });

  it('after the invoice, before payment: it comes off that bill, which is still to pay, not part paid', () => {
    const po = raise();
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    invoice(po, 'GT/4700', 4700.5);
    sendBack(po, 'Gitti 20mm', 0.8, 'CUM', 973);

    expect(owedEverywhere(po)).toEqual({ paymentsRows: 3727.5, creditors: 3727.5, poCard: 3727.5 });
    expect(invoiceStatus('GT/4700')).toMatchObject({ settled: 973, balance: 3727.5, status: 'Payment Ready' });
    expect(trailOf(po)).toMatchObject({ invoiced: 3727.5, paid: 0, outstanding: 3727.5 });
    expect(ledger().credit).toBe(0);
  });

  it('after the invoice: the credit comes off the bill of the delivery the goods came back from', () => {
    const po = raise();
    const first = receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 2 }])).grns[0];
    const second = dispatchLines(po, [{ lineId: 'agg', qty: 2 }]);
    receiveLines(second);
    const firstRow = rowsOf(po).find((p) => p.grn_ids.includes(first.id))!;
    invoice(po, 'GT/A', 2432, [first.id]);
    invoice(po, 'GT/B', 2432.01);
    sendBack(po, 'Gitti 20mm', 0.8, 'CUM', 973, { challan_id: second.id });

    const rows = rowsOf(po);
    expect(rows.find((p) => p.id === firstRow.id)).toMatchObject({ bill_number: 'GT/A', amount_to_pay: 2432 });
    expect(rows.find((p) => p.id !== firstRow.id)).toMatchObject({ bill_number: 'GT/B', amount_to_pay: 1459.01, debit_note_adjusted: 973 });
  });

  it('after payment: the vendor owes it back, shown against the vendor in Creditors, until the next delivery takes it off', () => {
    const po = raisePOWith([line('agg', 'Gitti 20mm', 'CUM', 8, 1030.51, 18)]);
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    invoice(po, 'GT/PAID', 4864.01);
    const [row] = rowsOf(po);
    dbStore.approvePayment(row.id, 'Karan', 'director');
    dbStore.markPaymentPaid(row.id, 4864.01, 'NEFT/RTGS', 'UTR-P1', '', false, 'Alok Khandelwal');
    const ret = sendBack(po, 'Gitti 20mm', 0.8, 'CUM', 973);

    expect(ret).toMatchObject({ credit_applied: 0, credit_unapplied: 973 });
    expect(rowsOf(po)[0]).toMatchObject({ status: 'Paid', amount_paid: 4864.01 });
    const vendor = ledger().vendors.find((v) => v.bills.some((b) => b.poId === po.id))!;
    expect(vendor).toMatchObject({ credit: 973, creditNotes: [ret.debit_note_number] });
    expect(ledger().credit).toBe(973);
    expect(ledger().balanceOfPO(po.id)).toBe(0);

    // The PO's next delivery is billed net of it, and the vendor no longer owes it
    receiveLines(dispatchLines(po, [{ lineId: 'agg', qty: 4 }]));
    const next = rowsOf(po).find((p) => p.status !== 'Paid')!;
    // The second 4 CUM is ₹4,864.00: the two lots add up to the PO's ₹9,728.01 exactly
    expect(next).toMatchObject({ amount_to_pay: 3891, debit_note_adjusted: 973 });
    expect(ledger().credit).toBe(0);
  });
});
