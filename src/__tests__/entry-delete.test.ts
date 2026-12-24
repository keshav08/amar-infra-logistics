import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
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
import { CHAIN_DELETED_PO_ID, billRefText, creditorsLedger, creditorsPosition, paidAmountOf } from '@/lib/finance';
import { billInPaymentsLedger, ledgerTotals, paymentsLedgerRows, withReturnsOwedBack } from '@/lib/payment-ledger';
import { creditorsVisibleTo } from '@/lib/creditors-view';
import { ledgerStatusText } from '@/lib/payments-ledger-export';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

/** Changes.pdf 3.1: a wrong entry goes with everything after it, and what it did is undone. */
const director = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const purchaser = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };
const engineer = { id: 'user-se-1', name: 'Raju Goyal', role: 'site_engineer' as const };

const logInvoice = (po: PurchaseOrder, number: string, amount: number, grnIds: string[]) =>
  dbStore.addInvoice(
    {
      invoice_number: number,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: '2026-12-06',
      amount,
      status: 'Payment Ready',
      grn_ids: grnIds,
      uploaded_by_id: purchaser.id,
      uploaded_by_name: purchaser.name,
    } as never,
    purchaser.name,
    'purchaser'
  );

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the delete switch', () => {
  it('is off by default, and only the Director turns it on, with who and when kept for the banner', () => {
    expect(dbStore.isDeletingOn()).toBe(false);
    expect(() => dbStore.setAllowDeletingEntries(true, purchaser)).toThrow(/Only the Director/);
    const on = dbStore.setAllowDeletingEntries(true, director);
    expect(on).toMatchObject({ allow_deleting_entries: true, deleting_turned_on_by: 'Karan' });
    expect(on.deleting_turned_on_at).toBeTruthy();
    expect(dbStore.setAllowDeletingEntries(false, director).allow_deleting_entries).toBe(false);
  });

  it('must be on before anything is deleted, even by the Director', () => {
    const po = createTwoLinePO();
    expect(() => dbStore.deleteEntry('po', po.id, 'wrong party', director)).toThrow(/Deleting is off/);
    expect(dbStore.getPOs().some((p) => p.id === po.id)).toBe(true);
  });
});

describe('deleting a PO', () => {
  beforeEach(() => void dbStore.setAllowDeletingEntries(true, director));

  it('lists its challan, GRNs, invoice and payment row first, and needs a remark', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/9', 708000, grns.map((g) => g.id));

    const plan = dbStore.planDeletion('po', po.id);
    expect(plan.root.label).toBe(po.po_number);
    expect(plan.entries.map((e) => e.kind)).toEqual(['challan', 'grn', 'invoice', 'payment']);
    expect(plan.entries.find((e) => e.kind === 'invoice')?.amount).toBe(708000);
    expect(plan.backToAwaitingPO).toEqual([po.requirement_id]);
    expect(plan.paid).toBe(0);
    expect(plan.creditorsFall).toBe(708000);
    expect(() => dbStore.deleteEntry('po', po.id, '   ', director)).toThrow(/remark/);
  });

  it('takes everything after it out of every list and total, and the requirement waits for a PO again', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/9', 708000, grns.map((g) => g.id));
    const owedBefore = creditorsPosition(dbStore.getPayments()).total;

    dbStore.deleteEntry('po', po.id, 'Raised on the wrong party', director);

    expect(dbStore.getPOs().some((p) => p.id === po.id)).toBe(false);
    expect(dbStore.getChallans().some((c) => c.po_id === po.id)).toBe(false);
    expect(dbStore.getGRNs().some((g) => g.po_id === po.id)).toBe(false);
    expect(dbStore.getInvoices().some((i) => i.po_id === po.id)).toBe(false);
    expect(dbStore.getPayments().some((p) => p.po_id === po.id)).toBe(false);
    expect(creditorsPosition(dbStore.getPayments()).total).toBeCloseTo(owedBefore - 708000);
    const req = dbStore.getRequirementById(po.requirement_id)!;
    expect(req.po_id).toBeUndefined();
    expect(req.po_ids).toBeUndefined();
    // Kept in the audit log, with the remark and the full list, for the Director's Deleted entries
    const [log] = dbStore.getDeletedEntries();
    expect(log.comment).toBe(`${po.po_number} deleted with 4 more: Raised on the wrong party`);
    expect((log.metadata as { entries: unknown[] }).entries).toHaveLength(4);
  });

  it('is open to whoever raised it, but money paid in the chain is for the Director alone', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/9', 708000, grns.map((g) => g.id));
    const other = { id: 'user-pur-2', name: 'Alok', role: 'purchaser' as const };
    expect(dbStore.deleteRefusal(dbStore.planDeletion('po', po.id), other)).toMatch(/Only whoever made this entry/);
    expect(dbStore.deleteRefusal(dbStore.planDeletion('po', po.id), purchaser)).toBeNull();

    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 700000, 'NEFT/RTGS', 'UTR-1', '', false, 'Alok');
    const plan = dbStore.planDeletion('po', po.id);
    expect(plan.paid).toBe(700000);
    expect(dbStore.deleteRefusal(plan, purchaser)).toMatch(/Only the Director/);
    const site = () => dbStore.getSites().find((s) => s.id === po.site_id)!.spent_amount;
    const spent = site();
    dbStore.deleteEntry('po', po.id, 'Duplicate PO', director);
    // The money paid stays paid, so it stays in the site's spend (QA 1112, J5)
    expect(site()).toBeCloseTo(spent);
  });

  it('keeps the requirement on its other PO when one of two goes', () => {
    const po = createTwoLinePO();
    const { id: _id, po_number: _n, ...order } = po;
    const second = dbStore.createPO({ ...order, items: [po.items[1]], grand_total: 472000 } as never);
    expect(dbStore.getRequirementById(po.requirement_id)!.po_ids).toEqual([po.id, second.id]);
    dbStore.deleteEntry('po', second.id, 'Second party not needed', director);
    const req = dbStore.getRequirementById(po.requirement_id)!;
    expect(req.po_ids).toEqual([po.id]);
    expect(req.po_id).toBe(po.id);
  });
});

describe('deleting a receipt or an invoice', () => {
  beforeEach(() => void dbStore.setAllowDeletingEntries(true, director));

  it('a challan takes its GRNs and payment rows, and the PO is open to receive again', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }]);
    receiveAll(challan);
    expect(dbStore.getPOById(po.id)?.status).toBe('Partially Received');
    dbStore.deleteEntry('challan', challan.id, 'Entered against the wrong PO', purchaser);
    expect(dbStore.getGRNs().some((g) => g.po_id === po.id)).toBe(false);
    expect(dbStore.getPayments().some((p) => p.po_id === po.id)).toBe(false);
    expect(dbStore.getPOById(po.id)?.status).toBe('Issued');
  });

  it("a GRN alone sends its challan back to be received, unless another GRN of it stays", () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }, { lineId: 'cement', qty: 1000 }]);
    const { grns } = receiveAll(challan);
    dbStore.deleteEntry('grn', grns[0].id, 'Typed twice', director);
    expect(dbStore.getChallanById(challan.id)?.status).toBe('Received');
    dbStore.deleteEntry('grn', grns[1].id, 'Typed twice', director);
    const back = dbStore.getChallanById(challan.id)!;
    expect(back.status).toBe('Dispatched');
    expect(back.lines.every((l) => l.qty_received_site === undefined)).toBe(true);
  });

  it("an invoice goes and its deliveries come back as rows waiting for an invoice", () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }, { lineId: 'cement', qty: 1000 }]));
    const invoice = logInvoice(po, 'JSPL/10', 1180000, grns.map((g) => g.id));
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(1);

    const plan = dbStore.planDeletion('invoice', invoice.id);
    expect(plan.rebuilt.flatMap((p) => p.grn_ids).sort()).toEqual(grns.map((g) => g.id).sort());
    dbStore.deleteEntry('invoice', invoice.id, 'Wrong invoice amount', purchaser);

    const rows = dbStore.getPayments().filter((p) => p.po_id === po.id);
    expect(rows).toHaveLength(2);
    expect(rows.every((p) => p.bill_amount === 0 && p.bill_number === '')).toBe(true);
    expect(dbStore.getDeliveriesAwaitingInvoice(po.id)).toHaveLength(2);
    // The same invoice number can be logged again once the wrong one is gone
    expect(() => logInvoice(po, 'JSPL/10', 1180000, grns.map((g) => g.id))).not.toThrow();
  });

  it('a GRN that an invoice billed with others takes the invoice; the others wait for a new one', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }, { lineId: 'cement', qty: 1000 }]));
    logInvoice(po, 'JSPL/11', 1180000, grns.map((g) => g.id));
    const plan = dbStore.planDeletion('grn', grns[0].id);
    expect(plan.entries.map((e) => e.kind)).toEqual(['invoice', 'payment']);
    expect(plan.rebuilt.map((p) => p.grn_ids)).toEqual([[grns[1].id]]);
    // A site engineer cannot delete a receipt already invoiced
    expect(dbStore.deleteRefusal(plan, engineer)).toMatch(/already invoiced/);
  });
});

describe('deleting a payment', () => {
  beforeEach(() => void dbStore.setAllowDeletingEntries(true, director));

  it('takes only the money paid: the bill stays approved and is owed again', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/12', 708000, grns.map((g) => g.id));
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 708000, 'NEFT/RTGS', 'UTR-9', '', false, 'Alok');
    expect(dbStore.deleteRefusal(dbStore.planDeletion('payment', task.id), purchaser)).toMatch(/Only the Director/);

    dbStore.deleteEntry('payment', task.id, 'UTR entered on the wrong row', director);
    const row = dbStore.getPayments().find((p) => p.id === task.id)!;
    expect(row).toMatchObject({ status: 'Approved', amount_paid: 0, bill_number: 'JSPL/12', bill_amount: 708000 });
    expect(row.utr_number).toBeUndefined();
    expect(creditorsPosition([row]).total).toBe(708000);
  });
});

describe('money paid in a chain the Director deletes (QA 1112, J5, defect 3)', () => {
  beforeEach(() => void dbStore.setAllowDeletingEntries(true, director));
  const paidTotal = () => dbStore.getPayments().reduce((sum, p) => sum + paidAmountOf(p), 0);
  const ledger = () =>
    creditorsLedger({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments(), returns: dbStore.getPurchaseReturns() });

  const partPaidPO = () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/9', 708000, grns.map((g) => g.id));
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 1000, 'NEFT/RTGS', 'UTR-J5', '', true, 'Alok');
    return { po, task };
  };

  it('keeps the ₹1,000 paid in Paid, on a row the vendor owes back, and the chain still goes in one step', () => {
    const { po, task } = partPaidPO();
    const paidBefore = paidTotal();
    const owedBefore = ledger();

    const plan = dbStore.planDeletion('po', po.id);
    expect(plan.paid).toBe(1000);
    expect(plan.keptAsCredit).toEqual([{ id: task.id, vendorName: po.vendor_name, amount: 1000 }]);
    // The row is not in the list of what goes, and Creditors falls by what was still owed
    expect(plan.entries.map((e) => e.kind)).toEqual(['challan', 'grn', 'invoice']);
    expect(plan.creditorsFall).toBe(707000);

    dbStore.deleteEntry('po', po.id, 'Raised on the wrong party', director);

    expect(dbStore.getPOs().some((p) => p.id === po.id)).toBe(false);
    expect(dbStore.getPayments().some((p) => p.po_id === po.id)).toBe(false);
    expect(paidTotal()).toBe(paidBefore);
    const kept = dbStore.getPayments().find((p) => p.id === task.id)!;
    expect(kept).toMatchObject({ po_id: CHAIN_DELETED_PO_ID, status: 'Paid', amount_paid: 1000, bill_amount: 0, balance_outstanding: 0, utr_number: 'UTR-J5' });
    expect(kept.chain_deleted).toMatchObject({ po_id: po.id, bill_amount: 708000, bill_number: 'JSPL/9', owed_back: 1000, root_label: po.po_number, remark: 'Raised on the wrong party', by_name: 'Karan' });

    // Payments lists it, paid, as owed back; Creditors shows the vendor owing it back and nothing owed to them
    expect(billInPaymentsLedger(kept)).toBe(true);
    expect(billRefText(kept)).toBe('Chain deleted (was invoice JSPL/9)');
    expect(ledgerStatusText({ kind: 'bill', id: kept.id, payment: kept })).toBe('Paid, vendor owes back (chain deleted)');
    const { total, credit, vendors } = ledger();
    expect(total).toBeCloseTo(owedBefore.total - 707000, 2);
    expect(credit).toBeCloseTo(owedBefore.credit + 1000, 2);
    expect(vendors.find((v) => v.vendorName === po.vendor_name)?.creditNotes).toContain(`${task.id} (chain deleted)`);
    // The Payments list's Total row counts it too, so it agrees with the figure at the top (24 Dec)
    const rowOf = { kind: 'bill' as const, id: kept.id, payment: kept };
    expect(ledgerTotals([rowOf]).owesBack).toBe(1000);
    const listed = withReturnsOwedBack(paymentsLedgerRows(dbStore.getPayments(), dbStore.getAdvancePayments()), dbStore.getPurchaseReturns(), dbStore.getPayments());
    expect(ledgerTotals(listed).owesBack).toBeCloseTo(credit, 2);
    // The Payments screen's figure, over the POs a user may see, still counts it though its PO has gone
    const records = { pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments(), returns: dbStore.getPurchaseReturns() };
    const karan = dbStore.getUsers().find((u) => u.role === 'director')!;
    expect(creditorsVisibleTo(karan, dbStore.getUsers(), records).credit).toBeCloseTo(credit, 2);
    expect(creditorsVisibleTo(karan, dbStore.getUsers(), records, po.site_id).credit).toBeGreaterThanOrEqual(1000);

    const [log] = dbStore.getDeletedEntries();
    expect((log.metadata as { kept_as_credit: unknown }).kept_as_credit).toEqual(plan.keptAsCredit);
  });

  it('keeps a paid advance of the PO in Payments, no longer tied to it', () => {
    const po = createTwoLinePO();
    const adv = dbStore.createAdvancePayment({
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      amount: 5000,
      payment_mode: 'NEFT/RTGS',
      utr_reference: 'UTR-ADV-J5',
      paid_at: '2026-12-11',
      paid_by: 'Alok',
      status: 'Paid',
    } as never);
    const plan = dbStore.planDeletion('po', po.id);
    expect(plan.keptAdvances).toEqual([{ id: adv.id, amount: 5000 }]);
    expect(plan.entries.some((e) => e.kind === 'advance')).toBe(false);
    dbStore.deleteEntry('po', po.id, 'Duplicate PO', director);
    const left = dbStore.getAdvancePayments().find((a) => a.id === adv.id)!;
    expect(left).toMatchObject({ status: 'Paid', amount: 5000 });
    expect(left.po_id).toBeUndefined();
  });

  it('a row with nothing paid still goes with its chain', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/13', 708000, grns.map((g) => g.id));
    const plan = dbStore.planDeletion('po', po.id);
    expect(plan.keptAsCredit).toEqual([]);
    expect(plan.entries.map((e) => e.kind)).toContain('payment');
  });

  it('on the server, only the Director turns a paid row into what the vendor owes back', () => {
    const { po, task } = partPaidPO();
    const before = dbStore.getPayments().find((p) => p.id === task.id)!;
    dbStore.deleteEntry('po', po.id, 'Raised on the wrong party', director);
    const after = dbStore.getPayments().find((p) => p.id === task.id)!;
    const item = { collection: 'siteprocure_payments', record: after as unknown as Record<string, unknown> };
    const existing = before as unknown as Record<string, unknown>;
    const user = (role: 'director' | 'purchase_head' | 'purchaser') => ({ id: `u-${role}`, name: role, role, site_id: 'all' }) as never;
    expect(authorizeWrite(user('director'), item, existing)).toMatchObject({ ok: true });
    expect(authorizeWrite(user('purchaser'), item, existing)).toMatchObject({ ok: false });
    expect(authorizeWrite(user('purchase_head'), item, existing)).toMatchObject({ ok: false });
  });
});
