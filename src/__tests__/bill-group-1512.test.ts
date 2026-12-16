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
import { allocateBillPayment, billGroupProblem, billGroups, splitByReceivedValue } from '@/lib/invoice-group';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { outstandingAmountOf } from '@/lib/finance';
import { sumMoney } from '@/lib/amounts';
import { todayDateKey } from '@/lib/utils';
import type { PurchaseOrder } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/** Client 15 Dec, item 2: one vendor invoice for several POs. */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

function receivedPO(bags: number): PurchaseOrder {
  const po = raisePOWith([line('cem', 'Cement', 'Bags', bags, 400)]);
  const challan = dispatchLines(po, [{ lineId: 'cem', qty: bags }]);
  receiveLines(challan);
  return dbStore.getPOs().find((p) => p.id === po.id)!;
}
const waitingGrns = (po: PurchaseOrder) => dbStore.getDeliveriesAwaitingInvoice(po.id).flatMap((d) => d.grn_ids ?? []);
const receivedOf = (po: PurchaseOrder) => sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf));
const common = (amount: number, number = 'VB/77') => ({
  invoice_number: number,
  date: todayDateKey(),
  amount,
  files: [],
  uploaded_by_id: 'user-pur-1',
  uploaded_by_name: 'Purchaser',
});

describe('one invoice for several POs', () => {
  it('splits the amount by received value, to the paisa, the last PO taking the rounding', () => {
    expect(splitByReceivedValue(100, [1, 1, 1])).toEqual([33.33, 33.33, 33.34]);
    expect(sumMoney(splitByReceivedValue(1234.57, [300, 700.5, 12]))).toBe(1234.57);
  });

  it('refuses one PO, a PO twice, different vendors, or a PO with nothing ticked', () => {
    expect(billGroupProblem([{ po_id: 'a', vendor_id: 'v', received: 1 }])).toMatch(/at least two/);
    expect(billGroupProblem([{ po_id: 'a', vendor_id: 'v', received: 1 }, { po_id: 'a', vendor_id: 'v', received: 1 }])).toMatch(/only once/);
    expect(billGroupProblem([{ po_id: 'a', vendor_id: 'v', received: 1 }, { po_id: 'b', vendor_id: 'w', received: 1 }])).toMatch(/different vendors/);
    expect(billGroupProblem([{ po_id: 'a', vendor_id: 'v', received: 1 }, { po_id: 'b', vendor_id: 'v', received: 0 }])).toMatch(/every PO/);
  });

  it('logs one invoice record per PO, bills each PO’s deliveries and tags the payment rows', () => {
    const a = receivedPO(100);
    const b = receivedPO(300);
    const total = receivedOf(a) + receivedOf(b);
    const saved = dbStore.addInvoiceGroup(common(total), [
      { po_id: a.id, grn_ids: waitingGrns(a) },
      { po_id: b.id, grn_ids: waitingGrns(b) },
    ], 'Purchaser', 'purchaser');
    expect(saved).toHaveLength(2);
    expect(new Set(saved.map((s) => s.bill_group_id)).size).toBe(1);
    expect(sumMoney(saved.map((s) => s.amount))).toBe(total);
    expect(saved[0].group_po_numbers).toEqual([a.po_number, b.po_number]);
    const rows = dbStore.getBillGroupRows(saved[0].bill_group_id!);
    expect(rows.map((r) => r.po_id)).toEqual([a.id, b.id]);
    expect(rows.every((r) => r.invoice_number === 'VB/77')).toBe(true);
    expect(billGroups(dbStore.getInvoices())).toHaveLength(1);
    expect(dbStore.getAuditLogs().filter((l) => /one bill for/.test(l.comment ?? ''))).toHaveLength(1);
    // The number is taken for the vendor now, on any PO
    const c = receivedPO(10);
    expect(() =>
      dbStore.addInvoice(
        { ...common(receivedOf(c)), po_id: c.id, po_number: c.po_number, site_id: c.site_id, site_name: c.site_name, vendor_id: c.vendor_id, vendor_name: c.vendor_name, status: 'Payment Ready' },
        'Purchaser',
        'purchaser'
      )
    ).toThrow(/already logged/);
  });

  it('asks the reason for a difference from what the POs received, and saves nothing without it', () => {
    const a = receivedPO(100);
    const b = receivedPO(100);
    const parts = [{ po_id: a.id, grn_ids: waitingGrns(a) }, { po_id: b.id, grn_ids: waitingGrns(b) }];
    const total = receivedOf(a) + receivedOf(b);
    expect(() => dbStore.addInvoiceGroup(common(total + 500), parts, 'Purchaser', 'purchaser')).toThrow(/what the POs received/);
    expect(dbStore.getInvoices().filter((i) => i.bill_group_id)).toHaveLength(0);
    const saved = dbStore.addInvoiceGroup({ ...common(total + 500), difference_reason: 'extra_charges' as const }, parts, 'Purchaser', 'purchaser');
    expect(saved.every((s) => s.difference_reason === 'extra_charges')).toBe(true);
    expect(sumMoney(saved.map((s) => s.difference ?? 0))).toBe(500);
  });

  it('the Director approves the bill whole; a payment on it goes oldest PO first', () => {
    const a = receivedPO(100);
    const b = receivedPO(100);
    const total = receivedOf(a) + receivedOf(b);
    const [first] = dbStore.addInvoiceGroup(common(total), [
      { po_id: a.id, grn_ids: waitingGrns(a) },
      { po_id: b.id, grn_ids: waitingGrns(b) },
    ], 'Purchaser', 'purchaser');
    const groupId = first.bill_group_id!;
    expect(() => dbStore.approveBillGroup(groupId, 'Purchaser', 'purchaser')).toThrow(/Director/);
    if (dbStore.getBillGroupRows(groupId).some((r) => r.status === 'Pending')) dbStore.approveBillGroup(groupId, 'Karan', 'director');
    expect(dbStore.getBillGroupRows(groupId).every((r) => r.status === 'Approved')).toBe(true);

    const owedA = outstandingAmountOf(dbStore.getBillGroupRows(groupId)[0]);
    expect(allocateBillPayment(owedA + 10, dbStore.getBillGroupRows(groupId)).map((p) => p.amount)).toEqual([owedA, 10]);
    expect(() => dbStore.payBillGroup(groupId, total + 100, 'NEFT/RTGS', 'UTR1', '', 'Purchaser')).toThrow(/owes/);
    dbStore.payBillGroup(groupId, owedA + 10, 'NEFT/RTGS', 'UTR1', '', 'Purchaser');
    const [ra, rb] = dbStore.getBillGroupRows(groupId);
    expect(ra.status).toBe('Paid');
    expect(rb.status).toBe('Partially Paid');
    expect(rb.amount_paid).toBe(10);
    expect(rb.utr_number).toBe('UTR1');
  });

  it('deleting one PO’s record deletes the whole invoice', () => {
    const a = receivedPO(100);
    const b = receivedPO(100);
    const saved = dbStore.addInvoiceGroup(common(receivedOf(a) + receivedOf(b)), [
      { po_id: a.id, grn_ids: waitingGrns(a) },
      { po_id: b.id, grn_ids: waitingGrns(b) },
    ], 'Purchaser', 'purchaser');
    dbStore.setAllowDeletingEntries(true, { name: 'Karan', role: 'director' });
    dbStore.deleteEntry('invoice', saved[1].id, 'wrong number', { id: 'user-karan', name: 'Karan', role: 'director' });
    expect(dbStore.getInvoices().filter((i) => i.bill_group_id)).toHaveLength(0);
  });
});
