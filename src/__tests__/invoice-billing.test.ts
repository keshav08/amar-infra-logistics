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
import { invoiceSettlement, outstandingAmountOf } from '@/lib/finance';
import { paymentsLedgerRows } from '@/lib/payment-ledger';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

/**
 * One vendor invoice often covers several deliveries. On demo, Badri Prasad Gupta's ₹3,100 invoice for three
 * deliveries (₹600, ₹1,500 and ₹1,000) billed only the ₹1,000 one: Payments showed a ₹3,100 bill with ₹1,000 to pay,
 * and ₹2,100 waited for an invoice already logged. Now the deliveries an invoice covers become one Payments row.
 */
const STEEL_MT = 60000 * 1.18;
const CEMENT_BAG = 400 * 1.18;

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
      uploaded_by_id: 'user-pur-1',
      uploaded_by_name: 'Purchaser',
    },
    'Purchaser',
    'purchaser'
  );
}

/** Two deliveries on one challan (steel and cement), then a second challan with the rest of the steel. */
function threeDeliveries() {
  const po = createTwoLinePO();
  const first = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 4 }, { lineId: 'cement', qty: 500 }])).grns;
  const second = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 6 }])).grns;
  return { po, first, second };
}

const tasksOf = (po: PurchaseOrder) => dbStore.getPayments().filter((p) => p.po_id === po.id);

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('an invoice covering several deliveries', () => {
  it('bills every waiting delivery as one Payments row, worth what they were together', () => {
    const { po, first, second } = threeDeliveries();
    expect(dbStore.getDeliveriesAwaitingInvoice(po.id)).toHaveLength(3);
    const value = 4 * STEEL_MT + 500 * CEMENT_BAG + 6 * STEEL_MT;

    invoice(po, 'BPG/54654', value);

    const [task] = tasksOf(po);
    expect(tasksOf(po)).toHaveLength(1);
    expect(task.grn_ids.sort()).toEqual([...first, ...second].map((g) => g.id).sort());
    expect(task).toMatchObject({ bill_number: 'BPG/54654', bill_amount: value, amount_to_pay: value, status: 'Pending' });
    expect(task.three_way_match).toMatchObject({ grn_calculated_value: value, is_matched: true });
    expect(dbStore.getDeliveriesAwaitingInvoice(po.id)).toEqual([]);
    expect(paymentsLedgerRows(dbStore.getPayments(), []).filter((r) => r.kind === 'bill' && r.payment.po_id === po.id)).toHaveLength(1);

    // Paid in full, nothing is left owed anywhere
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, value, 'NEFT/RTGS', 'UTR-BPG', '', false, 'Purchaser');
    const paid = tasksOf(po)[0];
    expect(outstandingAmountOf(paid)).toBe(0);
    expect(paid.balance_outstanding).toBe(0);
    const inv = dbStore.getInvoices().find((i) => i.invoice_number === 'BPG/54654')!;
    expect(invoiceSettlement(inv, dbStore.getPayments())).toMatchObject({ balance: 0, status: 'Paid' });
    expect(creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments() }).balanceOfPO(po.id)).toBe(0);
  });

  it('bills only the deliveries ticked; the rest wait for their own invoice', () => {
    const { po, first, second } = threeDeliveries();
    const firstValue = 4 * STEEL_MT + 500 * CEMENT_BAG;

    invoice(po, 'BPG/1', firstValue, first.map((g) => g.id));
    const billed = tasksOf(po).find((p) => p.bill_amount > 0)!;
    expect(billed.grn_ids.sort()).toEqual(first.map((g) => g.id).sort());
    expect(billed.amount_to_pay).toBe(firstValue);
    expect(dbStore.getDeliveriesAwaitingInvoice(po.id).flatMap((p) => p.grn_ids)).toEqual(second.map((g) => g.id));

    invoice(po, 'BPG/2', 6 * STEEL_MT);
    expect(tasksOf(po)).toHaveLength(2);
    expect(tasksOf(po).map((p) => [p.bill_number, p.amount_to_pay]).sort()).toEqual(
      [
        ['BPG/1', firstValue],
        ['BPG/2', 6 * STEEL_MT],
      ].sort()
    );
  });

  it('an invoice for one delivery leaves its task as it was, billed', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]));
    const [before] = tasksOf(po);
    invoice(po, 'ONE/1', 5 * STEEL_MT);
    expect(tasksOf(po)).toHaveLength(1);
    expect(tasksOf(po)[0]).toMatchObject({ id: before.id, bill_amount: 5 * STEEL_MT, amount_to_pay: 5 * STEEL_MT });
  });

  it('keeps the removed tasks to tell the server, marked deleted', () => {
    const { po } = threeDeliveries();
    const before = tasksOf(po).map((p) => p.id);
    invoice(po, 'BPG/54654', 1);
    const kept = tasksOf(po)[0].id;
    const pending = JSON.parse(memoryStorage.get('siteprocure_pending_removals') ?? '{}').siteprocure_payments as { id: string; deleted_at?: string }[];
    expect(pending.map((r) => r.id).sort()).toEqual(before.filter((id) => id !== kept).sort());
    expect(pending.every((r) => Boolean(r.deleted_at))).toBe(true);
  });

  it('a delivery already paid something is not folded into a new invoice', () => {
    const { po, second } = threeDeliveries();
    const paidEarly = tasksOf(po).find((p) => p.grn_ids.includes(second[0].id))!;
    dbStore.approvePayment(paidEarly.id, 'Karan', 'director');
    dbStore.markPaymentPaid(paidEarly.id, 1000, 'NEFT/RTGS', 'UTR-EARLY', '', true, 'Purchaser');
    invoice(po, 'BPG/X', 4 * STEEL_MT + 500 * CEMENT_BAG);
    expect(tasksOf(po).find((p) => p.id === paidEarly.id)).toMatchObject({ bill_amount: 0, amount_paid: 1000 });
  });
});

/** Records the return of some cement bags, as the Return to vendor dialog does. */
function returnCement(po: PurchaseOrder, bags: number) {
  return dbStore.addPurchaseReturn(
    {
      return_number: `RET-TEST-${bags}`,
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
      debit_note_amount: Math.round(bags * CEMENT_BAG),
      lines: [{ id: 'rl-1', return_id: '', item_name: 'OPC 53 Cement', qty_returned: bags, unit: 'Bags', unit_rate: 400, total_deduction: Math.round(bags * CEMENT_BAG) }],
      created_by_id: 'user-pur-1',
      created_by_name: 'Purchaser',
    },
    'Purchaser',
    'purchaser'
  );
}

const owedOnPO = (po: PurchaseOrder) =>
  creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments() }).balanceOfPO(po.id);

describe('a payment short of the bill', () => {
  it('keeps the bill open for the balance, even when not ticked as partial', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]));
    invoice(po, 'NAYAK/1', 5 * STEEL_MT);
    const [task] = tasksOf(po);
    dbStore.approvePayment(task.id, 'Karan', 'director');

    dbStore.markPaymentPaid(task.id, 100000, 'NEFT/RTGS', 'UTR-1', '', false, 'Purchaser');
    const part = tasksOf(po)[0];
    expect(part).toMatchObject({ status: 'Partially Paid', balance_outstanding: 5 * STEEL_MT - 100000, is_partial: true });
    expect(outstandingAmountOf(part)).toBe(5 * STEEL_MT - 100000);

    // Paying the rest closes it
    dbStore.markPaymentPaid(task.id, 5 * STEEL_MT - 100000, 'NEFT/RTGS', 'UTR-2', '', false, 'Purchaser');
    expect(tasksOf(po)[0]).toMatchObject({ status: 'Paid', balance_outstanding: 0 });
  });

  it('is released only once the Director approves the bill; the rest of a part-paid bill follows without asking again', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]));
    invoice(po, 'WAIT/1', 5 * STEEL_MT);
    const [task] = tasksOf(po);
    expect(() => dbStore.markPaymentPaid(task.id, 1000, 'NEFT/RTGS', 'UTR-W0', '', true, 'Purchaser')).toThrow(/Director has not approved/);
    expect(tasksOf(po)[0].status).toBe('Pending');
    expect(tasksOf(po)[0].amount_paid ?? 0).toBe(0);

    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 1000, 'NEFT/RTGS', 'UTR-W1', '', true, 'Purchaser');
    expect(tasksOf(po)[0].status).toBe('Partially Paid');
    dbStore.markPaymentPaid(task.id, 5 * STEEL_MT - 1000, 'NEFT/RTGS', 'UTR-W2', '', false, 'Purchaser');
    expect(tasksOf(po)[0].status).toBe('Paid');
  });

  it('a rupee of rounding does not keep a bill open', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]));
    invoice(po, 'ROUND/1', 5 * STEEL_MT);
    const [task] = tasksOf(po);
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 5 * STEEL_MT - 0.6, 'NEFT/RTGS', 'UTR-R', '', false, 'Purchaser');
    expect(tasksOf(po)[0].status).toBe('Paid');
  });
});

describe('goods sent back reduce what is owed', () => {
  it('after the invoice and a short payment: the return comes off the balance', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'cement', qty: 1000 }]));
    invoice(po, 'NAYAK/2', 1000 * CEMENT_BAG);
    const [task] = tasksOf(po);
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 200000, 'NEFT/RTGS', 'UTR-1', '', false, 'Purchaser');
    const owedBefore = 1000 * CEMENT_BAG - 200000;
    expect(owedOnPO(po)).toBe(owedBefore);

    const ret = returnCement(po, 100);
    expect(ret.credit_applied).toBe(100 * CEMENT_BAG);
    expect(ret.credit_unapplied).toBe(0);
    const after = tasksOf(po)[0];
    expect(outstandingAmountOf(after)).toBe(owedBefore - 100 * CEMENT_BAG);
    expect(after.debit_note_numbers).toEqual([ret.debit_note_number]);
    expect(owedOnPO(po)).toBe(owedBefore - 100 * CEMENT_BAG);
  });

  it('before the invoice: the return comes off the deliveries, and the invoice for what was kept is owed in full', () => {
    const { po } = threeDeliveries();
    const delivered = 4 * STEEL_MT + 500 * CEMENT_BAG + 6 * STEEL_MT;
    const ret = returnCement(po, 100);
    expect(ret.credit_applied).toBe(100 * CEMENT_BAG);

    // The vendor bills only what was kept
    const kept = delivered - 100 * CEMENT_BAG;
    invoice(po, 'BPG/NET', kept);
    const [task] = tasksOf(po);
    expect(tasksOf(po)).toHaveLength(1);
    expect(task).toMatchObject({ amount_to_pay: kept, bill_amount: kept, debit_note_adjusted: 100 * CEMENT_BAG });
    expect(outstandingAmountOf(task)).toBe(kept);
    expect(owedOnPO(po)).toBe(kept);
  });

  it('before the invoice, when the vendor bills everything delivered: the return still comes off', () => {
    const { po } = threeDeliveries();
    const delivered = 4 * STEEL_MT + 500 * CEMENT_BAG + 6 * STEEL_MT;
    returnCement(po, 100);
    invoice(po, 'BPG/GROSS', delivered);
    const [task] = tasksOf(po);
    expect(outstandingAmountOf(task)).toBe(delivered - 100 * CEMENT_BAG);
    expect(owedOnPO(po)).toBe(delivered - 100 * CEMENT_BAG);
  });
});
