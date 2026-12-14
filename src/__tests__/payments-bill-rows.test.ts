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
import { invoiceDifference } from '@/lib/invoice-difference';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { billInPaymentsLedger, ledgerRowAmounts, ledgerTotals, paymentsLedgerRows } from '@/lib/payment-ledger';
import { subtractMoney, sumMoney } from '@/lib/amounts';
import { dateKeyDaysFromToday, todayDateKey } from '@/lib/utils';
import type { Invoice, PurchaseOrder } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 1 (design A, Payments): one row per bill with Bill | Advance | Credit note | Paid | Balance O/S;
 * an advance has a row only while no bill has taken it ("Advance to pay", owed; "Advance, not yet billed", owing
 * nothing). The tile, the Total row, Creditors and Home agree to the paisa.
 */
const PURCHASER = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };
const KARAN = 'user-karan';

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const cementPO = (bags = 100) => raisePOWith([line('cem', 'Cement', 'Bags', bags, 400)]);
const paidAdvance = (po: PurchaseOrder, amount: number) =>
  dbStore.recordPOAdvance(po.id, { amount, directorKey: KARAN, paid: true, mode: 'Cash', utr: 'V-1', datePaid: dateKeyDaysFromToday(-1) }, PURCHASER);

function invoice(po: PurchaseOrder, number: string, amount: number, extra: Partial<Invoice> = {}) {
  const poAmount = sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf));
  return dbStore.addInvoice(
    {
      invoice_number: number, po_id: po.id, po_number: po.po_number, site_id: po.site_id, site_name: po.site_name,
      vendor_id: po.vendor_id, vendor_name: po.vendor_name, date: todayDateKey(), amount, po_amount: poAmount,
      difference: invoiceDifference({ poAmount, amount }), status: 'Payment Ready', files: [],
      uploaded_by_id: PURCHASER.id, uploaded_by_name: PURCHASER.name, ...extra,
    },
    PURCHASER.name,
    PURCHASER.role
  );
}

const rows = () => paymentsLedgerRows(dbStore.getPayments().filter(billInPaymentsLedger), dbStore.getAdvancePayments());
/** What the test added to the seed data's figures: the Total row and the tile. */
let seed: { totals: ReturnType<typeof ledgerTotals>; tile: number };
beforeEach(() => {
  seed = { totals: ledgerTotals(rows()), tile: creditors().total };
});
const added = () => {
  const now = ledgerTotals(rows());
  const less = (key: keyof typeof now) => subtractMoney(now[key], seed.totals[key]);
  return {
    bill: less('bill'), advance: less('advance'), creditNote: less('creditNote'), paid: less('paid'), balance: less('balance'),
    owesBack: less('owesBack'), advancesToPay: less('advancesToPay'), advancesUnbilled: less('advancesUnbilled'),
    tile: subtractMoney(creditors().total, seed.tile),
  };
};
/** A PO's rows, oldest first (the list itself opens newest first). */
const rowsOf = (po: PurchaseOrder) =>
  rows()
    .filter((r) => (r.kind === 'bill' ? r.payment.po_id : r.advance.po_id) === po.id)
    .map((r) => ({ kind: r.kind, stage: r.kind === 'advance' ? r.stage : undefined, ...ledgerRowAmounts(r) }))
    .reverse();
const creditors = () =>
  creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments(), returns: dbStore.getPurchaseReturns(), advances: dbStore.getAdvancePayments() });

describe("his case: ₹20,000 paid at the PO, invoice ₹45,000", () => {
  it('waits as "Advance, not yet billed" owing nothing, then becomes one bill row owing ₹25,000', () => {
    const po = cementPO();
    paidAdvance(po, 20000);
    expect(rowsOf(po)).toEqual([{ kind: 'advance', stage: 'unbilled', advance: 20000, creditNote: 0, paid: 0, balance: 0, owesBack: 0, returnOwedBack: 0 }]);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    // Received, not yet invoiced: still not billed
    expect(rowsOf(po).map((r) => r.stage)).toEqual(['unbilled']);

    invoice(po, '6849498', 45000, { difference_reason: 'discount' });
    expect(rowsOf(po)).toEqual([{ kind: 'bill', stage: undefined, bill: 45000, advance: 20000, creditNote: 0, paid: 0, balance: 25000, owesBack: 0, returnOwedBack: 0 }]);
    expect(creditors().balanceOfPO(po.id)).toBe(25000);
    expect(added()).toMatchObject({ balance: 25000, tile: 25000 });
  });

  it("with the design page's other two rows: an advance not yet billed and one to pay, the Total is ₹35,000 owed, as the tile", () => {
    const his = cementPO();
    paidAdvance(his, 20000);
    receiveLines(dispatchLines(his, [{ lineId: 'cem', qty: 100 }]));
    invoice(his, '6849498', 45000, { difference_reason: 'discount' });
    paidAdvance(cementPO(), 15000);
    dbStore.recordPOAdvance(cementPO().id, { amount: 10000, directorKey: KARAN, paid: false }, PURCHASER);

    expect(added()).toEqual({
      bill: 45000, advance: 45000, creditNote: 0, paid: 0, balance: 35000, owesBack: 0, advancesToPay: 10000, advancesUnbilled: 15000, tile: 35000,
    });
    const tile = creditors();
    expect(tile.advancesToPay).toBe(10000);
    const vendor = tile.vendors.find((v) => v.advanceToPay > 0)!;
    expect(vendor.advancesDue.map((a) => a.amount)).toEqual([10000]);
  });
});

describe('a bill row adds up', () => {
  it('Balance O/S = Bill − Advance − Credit note − Paid, with TDS and retention in Paid', () => {
    const po = cementPO();
    paidAdvance(po, 7200);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    invoice(po, 'B-1', 47200);
    const bill = dbStore.getPayments().find((p) => p.po_id === po.id && p.bill_amount > 0)!;
    dbStore.approvePayment(bill.id, 'Karan', 'director');
    bill.amount_paid = 30000;
    bill.tds_amount = 400;
    bill.retention_amount = 600;
    bill.balance_outstanding = subtractMoney(40000, 31000);
    bill.status = 'Partially Paid';
    const [row] = rowsOf(po);
    expect(row).toMatchObject({ bill: 47200, advance: 7200, creditNote: 0, paid: 31000, balance: 9000 });
    expect(subtractMoney(row.bill!, sumMoney([row.advance, row.creditNote, row.paid]))).toBe(row.balance);
  });
});

describe('an advance part used, and one bigger than its bill', () => {
  it('a bill that takes part of the advance leaves the rest as "not yet billed" until the next bill', () => {
    const po = cementPO();
    paidAdvance(po, 30000);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 50 }])); // ₹23,600: takes ₹23,600 of the advance
    invoice(po, 'HALF-1', 23600);
    expect(rowsOf(po)).toEqual(
      expect.arrayContaining([
        { kind: 'bill', stage: undefined, bill: 23600, advance: 23600, creditNote: 0, paid: 0, balance: 0, owesBack: 0, returnOwedBack: 0 },
        { kind: 'advance', stage: 'unbilled', advance: 6400, creditNote: 0, paid: 0, balance: 0, owesBack: 0, returnOwedBack: 0 },
      ])
    );
    expect(rowsOf(po)).toHaveLength(2);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 50 }]));
    invoice(po, 'HALF-2', 23600);
    expect(rowsOf(po).map((r) => [r.kind, r.advance, r.balance])).toEqual([
      ['bill', 23600, 0],
      ['bill', 6400, 17200],
    ]);
    expect(added()).toMatchObject({ balance: 17200, tile: 17200, advancesUnbilled: 0 });
  });

  it('an advance bigger than the bill closes it at ₹0, and the vendor owes the rest back, not taken off their next bill', () => {
    const po = raisePOWith([line('cem', 'Cement', 'Bags', 100, 400), line('snd', 'Sand', 'CUM', 10, 1000)]);
    paidAdvance(po, 20000);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }])); // ₹47,200 lot takes the whole ₹20,000
    invoice(po, 'LOW-15K', 15000, { difference_reason: 'discount' });
    receiveLines(dispatchLines(po, [{ lineId: 'snd', qty: 10 }]));
    invoice(po, 'SAND-1', 11800);

    expect(rowsOf(po).map((r) => [r.bill, r.advance, r.balance, r.owesBack])).toEqual([
      [15000, 20000, 0, 5000],
      [11800, 0, 11800, 0],
    ]);
    expect(added()).toMatchObject({ balance: 11800, owesBack: 5000, tile: 11800 });
    const ledger = creditors();
    expect(ledger.credit).toBe(5000);
    const vendor = ledger.vendors.find((v) => v.credit > 0)!;
    expect(vendor.creditNotes).toEqual(['LOW-15K (advance more than the bill)']);
  });
});

describe('an advance to pay', () => {
  it('is owed on the tile and in Creditors until paid; once the bill closes it (A2) the bill alone is owed', () => {
    const po = cementPO();
    dbStore.recordPOAdvance(po.id, { amount: 10000, directorKey: KARAN, paid: false }, PURCHASER);
    expect(rowsOf(po)).toEqual([{ kind: 'advance', stage: 'to_pay', advance: 10000, creditNote: 0, paid: 0, balance: 10000, owesBack: 0, returnOwedBack: 0 }]);
    expect(added()).toMatchObject({ balance: 10000, tile: 10000 });

    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    invoice(po, 'FULL', 47200);
    expect(rowsOf(po).map((r) => [r.kind, r.balance])).toEqual([['bill', 47200]]);
    expect(added()).toMatchObject({ balance: 47200, tile: 47200, advancesToPay: 0 });
  });
});
