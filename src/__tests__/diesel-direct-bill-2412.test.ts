import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { isDieselOnlyPO, isDirectBillPO } from '@/lib/diesel-po';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import { poStage } from '@/lib/lifecycle';
import { poEndToEnd } from '@/lib/po-check';
import { stuckWork } from '@/lib/stuck-work';
import { getTabBadges } from '@/lib/badges';
import { outstandingAmountOf, poBalancePayable } from '@/lib/finance';
import { sumMoney } from '@/lib/amounts';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { POLineItem, PurchaseOrder } from '@/types';
import { createTwoLinePO } from './helpers/lifecycle-fixtures';

/**
 * Karan's PDF of 24 Dec, point 5: a PO of diesel, petrol or bio-diesel alone goes from the PO to its invoice and then
 * to payment, with no challan or GRN between.
 */

const head = { id: 'user-ph-steel', name: 'Purchase Head' };

function line(over: Partial<POLineItem> = {}): POLineItem {
  return { id: 'l1', item_name: 'Diesel', specifications: '', category: 'Diesel', quantity: 1000, unit: 'Ltr', rate: 90, freight_amount: 0, gst_percent: 0, amount: 90000, ...over };
}

function raise(items: POLineItem[] = [line()], over: Partial<PurchaseOrder> = {}): PurchaseOrder {
  const template = createTwoLinePO({ category: 'Diesel' });
  const total = sumMoney(items.map((i) => i.amount));
  return dbStore.createPO(
    { ...template, items, total_base_amount: total, total_tax_amount: 0, grand_total: total, balance_payable: total, created_by_id: head.id, created_by_name: head.name, ...over },
    head.name,
    'director'
  );
}

let bill = 0;
function invoice(po: PurchaseOrder, amount: number, over: Record<string, unknown> = {}) {
  const poAmount = sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf));
  return dbStore.addInvoice(
    {
      invoice_number: `DSL/${++bill}`,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: '2026-12-24',
      amount,
      po_amount: poAmount,
      difference: amount - poAmount,
      status: 'Payment Ready',
      files: [],
      uploaded_by_id: head.id,
      uploaded_by_name: head.name,
      ...over,
    } as never,
    head.name,
    'purchase_head'
  );
}

const now = (po: PurchaseOrder) => dbStore.getPOs().find((p) => p.id === po.id)!;
const rows = (po: PurchaseOrder) => dbStore.getPayments().filter((p) => p.po_id === po.id);
const data = () => ({
  grns: dbStore.getGRNs(),
  invoices: dbStore.getInvoices(),
  returns: dbStore.getPurchaseReturns(),
  challans: dbStore.getChallans(),
  payments: dbStore.getPayments(),
});
const queued = (po: PurchaseOrder) => posAwaitingInvoice([now(po)], data())[0];
const stage = (po: PurchaseOrder) => poStage(now(po), data());

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('which POs skip the challan and GRN', () => {
  it('diesel, petrol and bio-diesel lines alone, never a mixed or in-house store PO', () => {
    expect(isDieselOnlyPO({ items: [line(), line({ id: 'l2', item_name: 'Petrol', category: 'Petrol' })] })).toBe(true);
    expect(isDieselOnlyPO({ items: [line(), line({ id: 'l2', item_name: 'TMT 12mm', category: 'Steel' })] })).toBe(false);
    expect(isDieselOnlyPO({ items: [line()], is_inhouse_store: true })).toBe(false);
    expect(isDieselOnlyPO({ items: [] })).toBe(false);
  });

  it('only once issued, and not one with a challan already raised or goods already received', () => {
    const po = { id: 'p1', status: 'Issued' as const, items: [line()] };
    expect(isDirectBillPO(po, [])).toBe(true);
    expect(isDirectBillPO({ ...po, status: 'Pending Approval' }, [])).toBe(false);
    expect(isDirectBillPO({ ...po, status: 'Partially Received' }, [])).toBe(false);
    expect(isDirectBillPO(po, [{ po_id: 'p1', status: 'Dispatched' }])).toBe(false);
    expect(isDirectBillPO(po, [{ po_id: 'p1', status: 'Rejected' }])).toBe(true);
    expect(isDirectBillPO(po, [{ po_id: 'p2', status: 'Dispatched' }])).toBe(true);
  });
});

describe('PO, invoice, payment', () => {
  it('is on the Invoice tab as soon as it is issued, and nowhere on Challan or GRN', () => {
    const before = getTabBadges(dbStore.getUsers().find((u) => u.role === 'purchase_head')!, { ...data(), requirements: [], pos: [], users: dbStore.getUsers() });
    const po = raise();
    expect(queued(po)).toMatchObject({ directBill: true, receivedValue: 90000, balanceToInvoice: 90000, material: '1,000 Ltr Diesel' });
    expect(stage(po)).toBe('PO Issued');
    expect(dbStore.getPOsAwaitingDirectReceipt().some((p) => p.id === po.id)).toBe(false);
    const noChallan = raise([line()], { challan_required: false });
    expect(dbStore.getPOsAwaitingDirectReceipt().some((p) => p.id === noChallan.id)).toBe(false);
    const after = getTabBadges(dbStore.getUsers().find((u) => u.role === 'purchase_head')!, { ...data(), requirements: [], pos: [now(po)], users: dbStore.getUsers() });
    expect(after.challan).toBe(before.challan);
    // Nothing is saved until the invoice comes
    expect(rows(po)).toEqual([]);
  });

  it('a full bill makes one payment row for the Director to approve, then settles the PO', () => {
    const po = raise();
    invoice(po, 90000);
    const [row, ...others] = rows(po);
    expect(others).toEqual([]);
    expect(row).toMatchObject({ status: 'Pending', bill_amount: 90000, amount_to_pay: 90000, grn_ids: [] });
    expect(row.three_way_match.is_matched).toBe(true);
    expect(queued(po)).toBeUndefined();
    expect(stage(po)).toBe('Invoiced');
    expect(dbStore.getFinalChecklistStatus(po.id)).toMatchObject({ has_challan: true, has_invoice: true });
    expect(dbStore.paymentVerifyHold(row)).toBeNull();
    dbStore.approvePayment(row.id, 'Director', 'director');
    dbStore.markPaymentPaid(row.id, 90000, 'NEFT/RTGS', 'UTR1', '', false, 'Purchase Head');
    expect(outstandingAmountOf(rows(po)[0])).toBe(0);
    expect(stage(po)).toBe('Settled');
    expect(poEndToEnd(now(po), data()).checks.some((c) => c.status === 'fail' || c.status === 'warn' && c.step !== 'Invoice')).toBe(false);
  });

  it('part bills stay on the list for the rest until the PO amount is covered', () => {
    const po = raise();
    invoice(po, 30000, { difference_reason: 'part_bill' });
    expect(queued(po)).toMatchObject({ balanceToInvoice: 60000, invoicedSoFar: 30000 });
    expect(rows(po)).toHaveLength(1);
    expect(sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf))).toBe(60000);
    invoice(po, 60000);
    expect(queued(po)).toBeUndefined();
    expect(rows(po).map((r) => r.bill_amount).sort()).toEqual([30000, 60000]);
    expect(poBalancePayable(now(po), rows(po))).toBe(90000);
  });

  it('a bill above the PO amount needs its reason and goes to the Director', () => {
    const po = raise();
    expect(() => invoice(po, 99000)).toThrow(/reason/i);
    invoice(po, 99000, { difference_reason: 'rate_difference' });
    expect(rows(po)[0]).toMatchObject({ status: 'Pending', amount_to_pay: 99000, bill_difference: 9000 });
    expect(queued(po)).toBeUndefined();
  });

  it('takes the advance off across part bills, never twice', () => {
    const po = raise([line()], { advance_amount_paid: 40000 });
    invoice(po, 30000, { difference_reason: 'part_bill' });
    invoice(po, 60000);
    expect(sumMoney(rows(po).map((r) => r.advance_adjusted))).toBe(40000);
    expect(sumMoney(rows(po).map((r) => r.amount_to_pay))).toBe(50000);
  });

  it('the rest of a part bill can be closed', () => {
    const po = raise();
    expect(() => dbStore.closePOInvoicing(po.id, { reason: 'other', note: 'x' }, { ...head, role: 'purchase_head' })).toThrow();
    invoice(po, 30000, { difference_reason: 'part_bill' });
    const closure = dbStore.closePOInvoicing(po.id, { reason: 'other', note: 'Rest not supplied' }, { ...head, role: 'purchase_head' });
    expect(closure.amount).toBe(60000);
    expect(queued(po)).toBeUndefined();
    expect(poBalancePayable(now(po), rows(po))).toBe(30000);
  });

  it('one vendor bill covers a diesel PO and another', () => {
    const a = raise();
    const b = raise([line({ quantity: 500, amount: 45000 })]);
    dbStore.addInvoiceGroup(
      { invoice_number: 'DSL/GROUP', date: '2026-12-24', amount: 135000, files: [], uploaded_by_id: head.id, uploaded_by_name: head.name } as never,
      [{ po_id: a.id, grn_ids: [] }, { po_id: b.id, grn_ids: [] }],
      head.name,
      'purchase_head'
    );
    expect([rows(a)[0].bill_amount, rows(b)[0].bill_amount]).toEqual([90000, 45000]);
    expect([queued(a), queued(b)]).toEqual([undefined, undefined]);
  });

  it('deleting the invoice puts the PO back on the list, with no row left behind', () => {
    const po = raise();
    const inv = invoice(po, 90000);
    dbStore.setAllowDeletingEntries(true, { id: 'user-director', name: 'Director', role: 'director' } as never);
    dbStore.deleteEntry('invoice', inv.id, 'Wrong bill', { id: 'user-director', name: 'Director', role: 'director' } as never);
    expect(rows(po)).toEqual([]);
    expect(queued(po)).toMatchObject({ balanceToInvoice: 90000 });
  });
});

describe('what it refuses, and what it says', () => {
  it('takes no challan and no receipt', () => {
    const po = raise();
    expect(() => dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'l1', qty_received: 10 }] }, { id: 'user-director', name: 'Director', role: 'director' })).toThrow(/no challan or GRN/);
    const without = raise([line()], { challan_required: false });
    expect(() => dbStore.receivePODirect(without.id, { lines: [], attachments: {}, receivedById: 'x', receivedByName: 'x' } as never)).toThrow(/no challan or GRN/);
    expect(dbStore.challanRequiredChangeProblem(now(po))).toMatch(/diesel/i);
  });

  it('keeps to diesel once billed; before that, another material brings the GRN back', () => {
    const steel = line({ id: 'l2', item_name: 'TMT 12mm', category: 'Steel', quantity: 1, unit: 'MT', rate: 50000, amount: 50000 });
    const open = raise();
    dbStore.editPO(open.id, { items: [line(), steel], grand_total: 140000 }, 'Steel too', head.id, head.name, 'director');
    expect(dbStore.isDirectBill(now(open))).toBe(false);
    expect(queued(open)).toBeUndefined();
    const billed = raise();
    invoice(billed, 90000);
    expect(() => dbStore.editPO(billed.id, { items: [line(), steel], grand_total: 140000 }, 'Steel too', head.id, head.name, 'director')).toThrow(/another PO/);
  });

  it('is never a late delivery, and is stuck work when no invoice comes for 3 days', () => {
    const po = { ...raise(), po_date: '2026-12-10', created_at: '2026-12-10T05:00:00Z', delivery_date: '2026-12-12' };
    const base = { requirements: [], pos: [po], payments: [], advances: [], vendors: [], awaitsOrder: () => false };
    expect(stuckWork({ ...base, challans: [], invoices: [] }, '2026-12-24').map((l) => [l.id, l.count, l.oldestDays])).toEqual([['diesel_not_invoiced', 1, 14]]);
    expect(stuckWork({ ...base, challans: [{ po_id: po.id, status: 'Dispatched', lines: [] }], invoices: [] }, '2026-12-24').map((l) => l.id)).toEqual(['late_deliveries']);
  });
});

describe('money recorded after the bill has come (Karan, 25 Dec, 1:21 PM)', () => {
  const key = () => dbStore.getDirectorChoices()[0].key;
  const actor = { id: head.id, name: head.name, role: 'purchase_head' as const };
  const paid = (amount: number, utr: string) => ({ amount, directorKey: key(), paid: true, mode: 'NEFT/RTGS' as const, utr, datePaid: '2026-12-24' });
  const task = (po: PurchaseOrder) => dbStore.getPayments().find((p) => p.po_id === po.id)!;
  const billed = () => {
    const po = raise();
    const inv = invoice(po, po.grand_total);
    return { po: now(po), inv };
  };

  it('comes off the unapproved bill, in parts, by a Purchase Head', () => {
    const { po, inv } = billed();
    const half = Math.round(po.grand_total / 2);
    expect(dbStore.takesAdvance(po)).toBe(true);
    const before = structuredClone(task(po));
    dbStore.recordPOAdvance(po.id, paid(half, 'U1'), actor);
    expect(task(po)).toMatchObject({ status: 'Pending', amount_to_pay: po.grand_total - half, advance_adjusted: half });
    expect(authorizeWrite({ ...head } as never, { collection: 'siteprocure_payments', record: task(po) as never }, before as never).ok).toBe(true);
    expect(dbStore.getInvoices().find((i) => i.id === inv.id)!.status).toBe('Partially Paid');
    dbStore.recordPOAdvance(po.id, paid(po.grand_total - half, 'U2'), actor);
    expect(task(po).amount_to_pay).toBe(0);
    expect(dbStore.getInvoices().find((i) => i.id === inv.id)!.status).toBe('Paid');
    expect(dbStore.takesAdvance(now(po))).toBe(false);
  });

  it('never goes over what the bill owes, and is money already paid', () => {
    const { po } = billed();
    expect(() => dbStore.recordPOAdvance(po.id, { amount: 100, directorKey: key(), paid: false }, actor)).toThrow(/billed already/);
    expect(() => dbStore.recordPOAdvance(po.id, paid(po.grand_total + 1, 'U1'), actor)).toThrow();
    expect(task(po).amount_to_pay).toBe(po.grand_total);
  });

  it('leaves a bill part paid with Release Pay to Release Pay', () => {
    const { po } = billed();
    dbStore.approvePayment(task(po).id, 'Karan', 'director');
    dbStore.markPaymentPaid(task(po).id, 100, 'NEFT/RTGS', 'R1', '', true, head.name);
    expect(dbStore.takesAdvance(now(po))).toBe(false);
  });
});
