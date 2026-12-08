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
    dbStore.markPaymentPaid(paidEarly.id, 1000, 'NEFT/RTGS', 'UTR-EARLY', '', true, 'Purchaser');
    invoice(po, 'BPG/X', 4 * STEEL_MT + 500 * CEMENT_BAG);
    expect(tasksOf(po).find((p) => p.id === paidEarly.id)).toMatchObject({ bill_amount: 0, amount_paid: 1000 });
  });
});
