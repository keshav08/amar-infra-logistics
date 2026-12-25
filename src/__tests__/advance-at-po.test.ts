import { readFileSync } from 'node:fs';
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
import { outstandingAmountOf } from '@/lib/finance';
import { invoiceDifference } from '@/lib/invoice-difference';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { advanceFormProblem, advanceDetailsInput, EMPTY_ADVANCE_DETAILS, paidOnProblem } from '@/lib/advance-record';
import { draftProblem, newDraft } from '@/lib/po-drafts';
import { emptyPOLine } from '@/lib/po-lines';
import { sumMoney } from '@/lib/amounts';
import { dateKeyDaysFromToday, formatDate, todayDateKey } from '@/lib/utils';
import type { Invoice, PurchaseOrder } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 1: an advance is recorded once, at the PO (or with "Record advance"), naming the Director who
 * approved it and saying whether it is paid already. His case: PO ₹47,200, advance ₹20,000, invoice ₹45,000 after a
 * discount, so ₹25,000 is owed on one bill row.
 */
const PURCHASER = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };
const KARAN = { id: 'user-karan', name: 'Karan', role: 'director' as const };

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

/** 100 Bags of cement at ₹400 + 18% GST: ₹47,200. */
const cementPO = () => raisePOWith([line('cem', 'Cement', 'Bags', 100, 400)]);
const poNow = (po: PurchaseOrder) => dbStore.getPOById(po.id)!;
const billsOf = (po: PurchaseOrder) => dbStore.getPayments().filter((p) => p.po_id === po.id);
const advancesOf = (po: PurchaseOrder) => dbStore.getAdvancesForPO(po.id);

function invoice(po: PurchaseOrder, number: string, amount: number, extra: Partial<Invoice> = {}) {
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
      date: todayDateKey(),
      amount,
      po_amount: poAmount,
      difference: invoiceDifference({ poAmount, amount }),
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

const paidAt = (po: PurchaseOrder, extra: Partial<Parameters<typeof dbStore.recordPOAdvance>[1]> = {}) =>
  dbStore.recordPOAdvance(
    po.id,
    { amount: 20000, directorKey: KARAN.id, paid: true, mode: 'NEFT/RTGS', utr: 'UTR20K', datePaid: dateKeyDaysFromToday(-2), ...extra },
    PURCHASER
  );

const newNotices = (run: () => void) => {
  const before = new Set(dbStore.getNotifications().map((n) => n.id));
  run();
  return dbStore.getNotifications().filter((n) => !before.has(n.id));
};

describe('his case: PO ₹47,200, ₹20,000 paid at the PO, invoice ₹45,000 after a discount', () => {
  it('needs no approval step, and owes ₹25,000 on the one bill row', () => {
    const po = cementPO();
    expect(po.grand_total).toBe(47200);
    const advance = paidAt(po);
    expect(advance).toMatchObject({
      status: 'Paid',
      amount: 20000,
      recorded_at_po: true,
      approved_by_name: 'Karan',
      approved_by_id: KARAN.id,
      payment_mode: 'NEFT/RTGS',
      utr_reference: 'UTR20K',
      paid_on: dateKeyDaysFromToday(-2),
      paid_by: 'Purchaser',
    });
    expect(poNow(po)).toMatchObject({ advance_amount_paid: 20000, balance_payable: 27200 });

    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    invoice(po, 'INV-4500', 45000, { difference_reason: 'discount' });
    const bills = billsOf(po);
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ bill_number: 'INV-4500', advance_adjusted: 20000 });
    expect(outstandingAmountOf(bills[0])).toBe(25000);
  });

  it('tells the Director named at once, with the amount, how and when it was paid, and who entered it', () => {
    const po = cementPO();
    const notes = newNotices(() => paidAt(po));
    const told = notes.filter((n) => n.type === 'ADVANCE_PAID');
    expect(told).toHaveLength(1);
    expect(told[0].targetUserIds).toEqual([KARAN.id]);
    expect(told[0].message).toBe(
      `Advance ₹20,000 recorded on ${po.po_number} (${po.vendor_name}), approved by you, paid by NEFT/RTGS on ${formatDate(
        dateKeyDaysFromToday(-2)
      )}, reference UTR20K, entered by Purchaser.`
    );
  });

  it('a Director recording it themselves is not told; a listed Director with no login is told through every Director', () => {
    const po = cementPO();
    const own = newNotices(() =>
      dbStore.recordPOAdvance(po.id, { amount: 5000, directorKey: KARAN.id, paid: false }, KARAN)
    );
    expect(own.filter((n) => n.type.startsWith('ADVANCE_'))).toHaveLength(0);

    dbStore.setDirectorNames(['Anil Sharma'], KARAN);
    const other = cementPO();
    const listed = newNotices(() =>
      dbStore.recordPOAdvance(other.id, { amount: 5000, directorKey: 'name:Anil Sharma', paid: false }, PURCHASER)
    );
    const note = listed.find((n) => n.type === 'ADVANCE_APPROVED')!;
    expect(note.targetRoles).toEqual(['director']);
    expect(note.message).toContain('approved by Anil Sharma, to be paid, entered by Purchaser.');
    expect(advancesOf(other)[0]).toMatchObject({ status: 'Approved', approved_by_name: 'Anil Sharma' });
    expect(advancesOf(other)[0].approved_by_id).toBeUndefined();
  });
});

describe('to be paid', () => {
  it('waits as approved, nothing off the PO yet; paid later on an earlier day, never a later one', () => {
    const po = cementPO();
    const advance = dbStore.recordPOAdvance(po.id, { percent: 10, directorKey: KARAN.id, paid: false }, PURCHASER);
    expect(advance).toMatchObject({ status: 'Approved', amount: 4720, percent_of_po: 10, utr_reference: '' });
    expect(advance.paid_on).toBeUndefined();
    expect(poNow(po).advance_amount_paid).toBe(0);

    const pay = (date_paid?: string) =>
      dbStore.payPOAdvance(advance.id, { payment_mode: 'UPI', utr_reference: 'UPI-77', ...(date_paid ? { date_paid } : {}) }, PURCHASER);
    expect(() => pay(dateKeyDaysFromToday(1))).toThrow('The date paid cannot be after today.');
    expect(pay(dateKeyDaysFromToday(-5))).toMatchObject({ status: 'Paid', paid_on: dateKeyDaysFromToday(-5), payment_mode: 'UPI' });
    expect(poNow(po).advance_amount_paid).toBe(4720);
  });

  it('closes when the bill arrives still unpaid, and the bill is owed in full (A2)', () => {
    const po = cementPO();
    const advance = dbStore.recordPOAdvance(po.id, { amount: 20000, directorKey: KARAN.id, paid: false }, PURCHASER);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    invoice(po, 'INV-FULL', 45000, { difference_reason: 'discount' });

    const closed = advancesOf(po).find((a) => a.id === advance.id)!;
    expect(closed).toMatchObject({ status: 'Closed', closed_reason: 'Not paid when invoice INV-FULL arrived: the bill is owed in full.' });
    expect(() =>
      dbStore.payPOAdvance(advance.id, { payment_mode: 'UPI', utr_reference: 'LATE' }, PURCHASER)
    ).toThrow();
    const [bill] = billsOf(po);
    expect(bill.advance_adjusted ?? 0).toBe(0);
    expect(outstandingAmountOf(bill)).toBe(45000);
  });

  it('once closed, does not stop another advance on the goods still to come', () => {
    const po = cementPO();
    dbStore.recordPOAdvance(po.id, { amount: 5000, directorKey: KARAN.id, paid: false }, PURCHASER);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 50 }]));
    invoice(po, 'INV-HALF', 23600);
    expect(advancesOf(po).map((a) => a.status)).toEqual(['Closed']);
    expect(paidAt(po, { amount: 1000 }).status).toBe('Paid');
  });
});

describe('what is refused', () => {
  it('a paid advance without the Director, the mode, the reference, or with a day after today', () => {
    const po = cementPO();
    const tryRecord = (patch: Partial<Parameters<typeof dbStore.recordPOAdvance>[1]>) => () => paidAt(po, patch);
    expect(tryRecord({ directorKey: '' })).toThrow('Pick the Director who approved the advance.');
    expect(tryRecord({ directorKey: 'user-nobody' })).toThrow('Pick the Director who approved the advance.');
    expect(tryRecord({ mode: undefined })).toThrow('Pick how the advance was paid.');
    expect(tryRecord({ utr: ' ' })).toThrow('Enter the bank UTR / reference of the advance.');
    expect(tryRecord({ datePaid: undefined })).toThrow('Enter the date the advance was paid.');
    expect(tryRecord({ datePaid: dateKeyDaysFromToday(1) })).toThrow('The date paid cannot be after today.');
    expect(advancesOf(po)).toHaveLength(0);
    expect(tryRecord({ datePaid: todayDateKey() })).not.toThrow();
  });

  it('a Site Engineer recording one', () => {
    const po = cementPO();
    expect(() =>
      dbStore.recordPOAdvance(po.id, { amount: 100, directorKey: KARAN.id, paid: false }, { id: 'user-engineer', name: 'Ramesh', role: 'site_engineer' })
    ).toThrow('Advances are recorded by the purchase team.');
  });

  it('the date rule on its own', () => {
    expect(paidOnProblem('2026-12-11', '2026-12-11')).toBeNull();
    expect(paidOnProblem('2026-11-30', '2026-12-11')).toBeNull();
    expect(paidOnProblem('2026-12-12', '2026-12-11')).toBe('The date paid cannot be after today.');
  });
});

describe('the form', () => {
  it('picks nothing for the person, and asks for each choice in turn', () => {
    expect(advanceFormProblem(EMPTY_ADVANCE_DETAILS)).toBe('Pick the Director who approved the advance.');
    expect(advanceFormProblem({ ...EMPTY_ADVANCE_DETAILS, directorKey: KARAN.id })).toBe('Say whether the advance is paid already or to be paid.');
    expect(advanceFormProblem({ ...EMPTY_ADVANCE_DETAILS, directorKey: KARAN.id, paidState: 'to_pay' })).toBeNull();
    expect(advanceFormProblem({ ...EMPTY_ADVANCE_DETAILS, directorKey: KARAN.id, paidState: 'paid' })).toBe('Pick how the advance was paid.');
    expect(
      advanceDetailsInput({ directorKey: KARAN.id, paidState: 'to_pay', mode: 'UPI', utr: 'x', datePaid: '2026-12-01', proofUrl: 'u' })
    ).toEqual({ directorKey: KARAN.id, paid: false });
  });

  it('stops a PO draft with an advance until the Director and the payment are given: a new PO takes only money already paid', () => {
    const draft = newDraft('po-1', {
      vendorId: 'v1',
      deliveryDate: dateKeyDaysFromToday(5),
      lineItems: [{ ...emptyPOLine('l1'), item_name: 'Cement', unit: 'Bags', quantity: 100, rate: 400, gst_percent: 18 }],
      gstPicked: ['l1'],
      advanceWanted: true,
      advanceBasis: 'amount',
      advanceValue: '20000',
    });
    const opts = { vendorExists: () => true, needsMaterial: false };
    expect(draftProblem(draft, opts)).toBe('Advance: Pick the Director who approved the advance.');
    const named = { ...draft, advanceDetails: { ...draft.advanceDetails, directorKey: KARAN.id } };
    expect(draftProblem(named, opts)).toBe('Advance: Pick how the advance was paid.');
    expect(draftProblem({ ...named, advanceDetails: { ...named.advanceDetails, mode: 'UPI', utr: 'U1', datePaid: todayDateKey() } }, opts)).toBeNull();
  });

  it('the PO form records the advance once; the PO and Payments offer "Record advance"', () => {
    const form = readFileSync('src/components/po/POCreateForm.tsx', 'utf8');
    expect(form).toContain('dbStore.recordPOAdvance(');
    expect(form).not.toContain('requestPOAdvance');
    expect(readFileSync('src/components/po/POPartyTerms.tsx', 'utf8')).not.toContain('The Director approves it before it is paid.');
    expect(readFileSync('src/components/po/POAdvanceSection.tsx', 'utf8')).toContain('<RecordAdvanceForm');
    expect(readFileSync('src/components/payment/PaymentTaskQueue.tsx', 'utf8')).toContain('<RecordAdvanceModal');
    expect(readFileSync('src/components/po/AdvancePayForm.tsx', 'utf8')).toContain('max={todayDateKey()}');
  });
});

describe('the invoice screen (part 2)', () => {
  it('his case: shows the ₹20,000 advance with its number, and a net payable of ₹25,000, as the bill row owes', async () => {
    const { billAdvance, billNetPayable } = await import('@/lib/invoice-advance');
    const po = cementPO();
    const advance = paidAt(po);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    const ticked = dbStore.getDeliveriesAwaitingInvoice(po.id);
    const shown = billAdvance(ticked, advancesOf(po), { partBill: false, billedValue: 45000 });
    expect(shown).toEqual({ advance: 20000, advanceIds: [advance.id], unpaid: [] });
    expect(billNetPayable({ amount: 45000, advance: shown.advance })).toEqual({ net: 25000, owesBack: 0 });

    invoice(po, 'INV-4500', 45000, { difference_reason: 'discount' });
    expect(outstandingAmountOf(billsOf(po)[0])).toBe(25000);
  });

  it('says when an advance is still to be paid, and an advance bigger than the bill leaves the vendor owing back', async () => {
    const { billAdvance, billNetPayable } = await import('@/lib/invoice-advance');
    const po = cementPO();
    const toPay = dbStore.recordPOAdvance(po.id, { amount: 3000, directorKey: KARAN.id, paid: false }, PURCHASER);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
    const shown = billAdvance(dbStore.getDeliveriesAwaitingInvoice(po.id), advancesOf(po), { partBill: false, billedValue: 47200 });
    expect(shown.advance).toBe(0);
    expect(shown.unpaid.map((a) => a.id)).toEqual([toPay.id]);

    expect(billNetPayable({ amount: 15000, advance: 20000 })).toEqual({ net: 0, owesBack: 5000 });
    expect(billNetPayable({ amount: 45000, advance: 20000, returnedInInvoice: 1180 })).toEqual({ net: 23820, owesBack: 0 });
    // A part bill takes no more of the advance than it bills
    expect(billAdvance([{ advance_adjusted: 20000 }], [], { partBill: true, billedValue: 12000 }).advance).toBe(12000);
  });

  it('the panel shows the advance lines and the net payable once an amount is typed', () => {
    const src = readFileSync('src/components/invoice/InvoiceUploadPanel.tsx', 'utf8');
    expect(src).toContain('Advance paid on this PO');
    expect(src).toContain('data-testid="invoice-net-payable"');
    expect(src).toContain('const netHere = amountEntered && advanceHere');
    expect(src).toContain('Logging this invoice closes it: the bill is');
  });
});
