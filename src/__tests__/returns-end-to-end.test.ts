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
import { creditorsLedger, invoiceSettlement, outstandingAmountOf, vendorOwesBackOnPO } from '@/lib/finance';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { invoiceDifference } from '@/lib/invoice-difference';
import { billInPaymentsLedger } from '@/lib/payment-ledger';
import { buildPurchaseRows } from '@/lib/purchase-trail';
import { sumMoney } from '@/lib/amounts';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

/**
 * Changes.pdf 3.2: a purchase return shows in the Invoice and Payment sections, in three cases: before the invoice,
 * after the invoice and before payment, and after payment (the vendor then owes it back). Payments, Creditors, the PO
 * net view, the invoice screen and the purchase trail agree in each.
 */
const STEEL_MT = 60000 * 1.18;
const CEMENT_BAG = 400 * 1.18;
const DELIVERED = 4 * STEEL_MT + 500 * CEMENT_BAG;
const RETURNED = 100 * CEMENT_BAG;
const KEPT = DELIVERED - RETURNED;
const PURCHASER = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };

const ofPO = <T extends { po_id: string }>(po: PurchaseOrder, list: T[]) => list.filter((r) => r.po_id === po.id);

function logInvoice(po: PurchaseOrder, number: string, amount: number) {
  const poAmount = sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf));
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
      difference: invoiceDifference({ poAmount, amount }),
      status: 'Payment Ready',
      files: [],
      uploaded_by_id: PURCHASER.id,
      uploaded_by_name: PURCHASER.name,
    },
    PURCHASER.name,
    PURCHASER.role
  );
}

function returnCement(po: PurchaseOrder, bags: number) {
  return dbStore.addPurchaseReturn(
    {
      return_number: `RET-${bags}`,
      po_id: po.id,
      po_number: po.po_number,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      site_id: po.site_id,
      site_name: po.site_name,
      date: '2026-12-10',
      reason: 'damaged',
      status: 'Raised',
      photos: [],
      debit_note_amount: bags * CEMENT_BAG,
      lines: [{ id: 'rl-1', return_id: '', item_name: 'OPC 53 Cement', qty_returned: bags, unit: 'Bags', unit_rate: 400, total_deduction: bags * CEMENT_BAG }],
      created_by_id: PURCHASER.id,
      created_by_name: PURCHASER.name,
    },
    PURCHASER.name,
    PURCHASER.role
  );
}

/** Every screen's figures for one PO. */
function figures(po: PurchaseOrder) {
  const payments = ofPO(po, dbStore.getPayments('all'));
  const invoices = ofPO(po, dbStore.getInvoices());
  const returns = ofPO(po, dbStore.getPurchaseReturns());
  const pos = dbStore.getPOs().filter((p) => p.id === po.id);
  const ledger = creditorsLedger({ pos, invoices, payments, returns });
  const trail = buildPurchaseRows({
    requirements: dbStore.getRequirements(),
    pos: dbStore.getPOs(),
    challans: dbStore.getChallans(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments('all'),
    returns: dbStore.getPurchaseReturns(),
  }).find((r) => r.id === po.requirement_id)!;
  return {
    payments: sumMoney(payments.filter(billInPaymentsLedger).map(outstandingAmountOf)),
    creditors: ledger.total,
    invoiceScreen: sumMoney(invoices.map((inv) => invoiceSettlement(inv, payments).balance)),
    trail: trail.outstanding,
    owedBack: {
      creditors: ledger.credit,
      po: vendorOwesBackOnPO(po.id, returns, payments).amount,
      trail: trail.owedBack,
    },
    netKept: dbStore.getPONetPosition(po.id)?.netValue,
  };
}

const owes = (amount: number) => ({ payments: amount, creditors: amount, invoiceScreen: amount, trail: amount });
const owesBack = (amount: number) => ({ creditors: amount, po: amount, trail: amount });

function delivered() {
  const po = createTwoLinePO();
  receiveAll(dispatch(po, [{ lineId: 'steel', qty: 4 }, { lineId: 'cement', qty: 500 }]));
  return po;
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('a purchase return, end to end', () => {
  it('before the invoice: the invoice is for what was kept, and every screen owes that', () => {
    const po = delivered();
    returnCement(po, 100);
    logInvoice(po, 'C1/1', KEPT);
    expect(figures(po)).toEqual({ ...owes(KEPT), owedBack: owesBack(0), netKept: KEPT });
  });

  it('after the invoice and before payment: the debit note comes off the bill on every screen', () => {
    const po = delivered();
    logInvoice(po, 'C2/1', DELIVERED);
    expect(figures(po)).toMatchObject(owes(DELIVERED));
    const ret = returnCement(po, 100);
    expect(ret).toMatchObject({ credit_applied: RETURNED, credit_unapplied: 0 });
    expect(figures(po)).toEqual({ ...owes(KEPT), owedBack: owesBack(0), netKept: KEPT });
    // The Payments row says so
    expect(ofPO(po, dbStore.getPayments())[0]).toMatchObject({ debit_note_adjusted: RETURNED, debit_note_numbers: [ret.debit_note_number] });
  });

  it('after payment: nothing is owed, and the vendor owes the debit note back on every screen', () => {
    const po = delivered();
    logInvoice(po, 'C3/1', DELIVERED);
    const [row] = ofPO(po, dbStore.getPayments());
    dbStore.approvePayment(row.id, 'Karan', 'director');
    dbStore.markPaymentPaid(row.id, DELIVERED, 'NEFT/RTGS', 'UTR-C3', '', false, 'Purchaser');
    const ret = returnCement(po, 100);
    expect(ret).toMatchObject({ credit_applied: 0, credit_unapplied: RETURNED });
    expect(figures(po)).toEqual({ ...owes(0), owedBack: owesBack(RETURNED), netKept: KEPT });
    expect(vendorOwesBackOnPO(po.id, dbStore.getPurchaseReturns(), dbStore.getPayments('all')).debitNotes).toEqual([ret.debit_note_number]);

    // The PO's next delivery takes the credit off, and the vendor then owes nothing back
    receiveAll(dispatch(po, [{ lineId: 'cement', qty: 500 }]));
    expect(figures(po).owedBack).toEqual(owesBack(0));
    const next = ofPO(po, dbStore.getPayments()).find((p) => p.id !== row.id)!;
    expect(next.debit_note_adjusted).toBe(RETURNED);
    expect(next.amount_to_pay).toBe(500 * CEMENT_BAG - RETURNED);
  });
});
