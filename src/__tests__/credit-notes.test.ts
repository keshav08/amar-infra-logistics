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
import { creditorsLedger, invoiceSettlement, outstandingAmountOf, owedOnBill } from '@/lib/finance';
import { ledgerRowAmounts } from '@/lib/payment-ledger';
import { invoiceDifference } from '@/lib/invoice-difference';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { sumMoney } from '@/lib/amounts';
import { todayDateKey, dateKeyDaysFromToday } from '@/lib/utils';
import {
  applyCreditNoteToPayment,
  creditNoteEffect,
  creditNoteFormProblem,
  creditNoteNumberTaken,
  type CreditNoteInput,
} from '@/lib/credit-notes';
import { authorizeWrite, creditNoteWrite, filterForRead } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import type { PaymentRecord, PurchaseOrder, VendorCreditNote } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 11: the vendor's credit note is uploaded against a bill and lowers its Balance O/S at once (A4),
 * in the Credit note column beside our own debit notes (A5). Balance O/S = Bill − Advance − Credit note − Paid.
 */
const PURCHASER = { id: 'user-pur-1', name: 'Purchaser', role: 'purchaser' as const };
const KARAN = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const FILE = 'https://files.example/credit-note.jpg';

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

/** 100 Bags of cement at ₹400 + 18% GST: ₹47,200, received in full and billed at that. */
function billedCement(): { po: PurchaseOrder; bill: () => PaymentRecord } {
  const po = raisePOWith([line('cem', 'Cement', 'Bags', 100, 400)]);
  receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 100 }]));
  const poAmount = sumMoney(dbStore.getDeliveriesAwaitingInvoice(po.id).map(deliveryValueOf));
  dbStore.addInvoice(
    {
      invoice_number: 'INV-4720',
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: todayDateKey(),
      amount: 47200,
      po_amount: poAmount,
      difference: invoiceDifference({ poAmount, amount: 47200 }),
      status: 'Payment Ready',
      files: [],
      uploaded_by_id: PURCHASER.id,
      uploaded_by_name: PURCHASER.name,
    },
    PURCHASER.name,
    PURCHASER.role
  );
  const bill = () => dbStore.getPayments().find((p) => p.po_id === po.id && (p.bill_amount ?? 0) > 0)!;
  return { po, bill };
}

const input = (paymentId: string, extra: Partial<CreditNoteInput> = {}): CreditNoteInput => ({
  paymentId,
  number: 'CN/101',
  date: dateKeyDaysFromToday(-1),
  amount: 1180,
  reason: 'rate_difference',
  fileUrl: FILE,
  ...extra,
});

const owedToCreditors = () =>
  creditorsLedger({
    pos: dbStore.getPOs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    returns: dbStore.getPurchaseReturns(),
    advances: dbStore.getAdvancePayments(),
    creditNotes: dbStore.getCreditNotes(),
  });

const newNotices = (run: () => void) => {
  const before = new Set(dbStore.getNotifications().map((n) => n.id));
  run();
  return dbStore.getNotifications().filter((n) => !before.has(n.id));
};

describe('what a credit note does to its bill', () => {
  it('comes off what is left; anything beyond it the vendor owes back', () => {
    expect(creditNoteEffect(1180, 47200)).toEqual({ net: 1180, applied: 1180, owesBack: 0 });
    expect(creditNoteEffect(5000, 3000)).toEqual({ net: 5000, applied: 3000, owesBack: 2000 });
    expect(creditNoteEffect(5000, 0)).toEqual({ net: 5000, applied: 0, owesBack: 5000 });
  });

  it('for returned goods only the difference from our debit note counts, either way: the vendor figure counts', () => {
    expect(creditNoteEffect(1500, 40000, 1200)).toEqual({ net: 300, applied: 300, owesBack: 0 });
    expect(creditNoteEffect(1200, 40000, 1200)).toEqual({ net: 0, applied: 0, owesBack: 0 });
    expect(creditNoteEffect(1000, 40000, 1200)).toEqual({ net: -200, applied: -200, owesBack: 0 });
  });

  it('settles a part-paid bill it clears, and a paid bill it leaves owing again is part paid', () => {
    const partPaid = { amount_to_pay: 1000, net_payable: 1000, amount_paid: 800, balance_outstanding: 200, status: 'Partially Paid' as const };
    expect(applyCreditNoteToPayment(partPaid, { applied: 200 }, 'CN-1')).toMatchObject({ balance_outstanding: 0, status: 'Paid', credit_note_adjusted: 200, credit_note_ids: ['CN-1'] });
    const paid = { amount_to_pay: 800, net_payable: 800, amount_paid: 800, status: 'Paid' as const, credit_note_ids: ['CN-1'], credit_note_adjusted: 200 };
    expect(applyCreditNoteToPayment(paid, { applied: 200 }, 'CN-1', true)).toMatchObject({ amount_to_pay: 1000, balance_outstanding: 200, status: 'Partially Paid', credit_note_adjusted: 0, credit_note_ids: [] });
  });
});

describe('the credit note form', () => {
  it('needs the number, a date not after today, the amount, the reason and the file', () => {
    const today = todayDateKey();
    expect(creditNoteFormProblem(input('p', { number: ' ' }), today)).toMatch(/number/);
    expect(creditNoteFormProblem(input('p', { date: '' }), today)).toMatch(/date/);
    expect(creditNoteFormProblem(input('p', { date: dateKeyDaysFromToday(1) }), today)).toMatch(/after today/);
    expect(creditNoteFormProblem(input('p', { amount: 0 }), today)).toMatch(/amount/);
    expect(creditNoteFormProblem(input('p', { reason: '' }), today)).toMatch(/reason/);
    expect(creditNoteFormProblem(input('p', { fileUrl: '' }), today)).toMatch(/Attach/);
    expect(creditNoteFormProblem(input('p'), today)).toBeNull();
  });

  it('"Damaged / returned" names the return; "Other" says what it is for', () => {
    const today = todayDateKey();
    expect(creditNoteFormProblem(input('p', { reason: 'damaged' }), today)).toMatch(/return it covers/);
    expect(creditNoteFormProblem(input('p', { reason: 'other' }), today)).toMatch(/what the credit note is for/);
    expect(creditNoteFormProblem(input('p', { reason: 'other', reasonNote: 'Freight refund' }), today)).toBeNull();
  });

  it('takes a number once per vendor in a financial year, ignoring case and spaces', () => {
    const saved = [
      { credit_note_number: 'CN / 101', credit_note_date: '2026-11-02', vendor_id: 'v-1', vendor_name: 'Bol Bam', status: 'Active' as const },
      { credit_note_number: 'CN/202', credit_note_date: '2026-11-02', vendor_id: 'v-1', vendor_name: 'Bol Bam', status: 'Deleted' as const },
    ];
    const ask = (number: string, date: string, vendor_id = 'v-1') => creditNoteNumberTaken({ credit_note_number: number, credit_note_date: date, vendor_id, vendor_name: 'x' }, saved);
    expect(ask('cn/101', '2027-01-15')).toBe(saved[0]);
    expect(ask('CN/101', '2027-04-02')).toBeUndefined(); // the next financial year
    expect(ask('CN/101', '2026-12-01', 'v-2')).toBeUndefined(); // another vendor
    expect(ask('CN/202', '2026-12-01')).toBeUndefined(); // a deleted one frees its number
  });
});

describe('a credit note on a bill (his case: short supply, the vendor credits ₹1,180)', () => {
  it('lowers Balance O/S at once and shows in the Credit note column; the tile falls by the same', () => {
    const { po, bill } = billedCement();
    const before = owedToCreditors().total;
    expect(outstandingAmountOf(bill())).toBe(47200);

    const note = dbStore.addVendorCreditNote(input(bill().id, { reason: 'short_supply' }), PURCHASER);
    expect(note).toMatchObject({ status: 'Active', applied: 1180, owes_back: 0, po_id: po.id, bill_number: 'INV-4720', vendor_name: po.vendor_name });
    expect(outstandingAmountOf(bill())).toBe(46020);
    expect(owedOnBill(bill())).toBe(46020);
    const amounts = ledgerRowAmounts({ kind: 'bill', id: bill().id, payment: bill() });
    expect(amounts).toMatchObject({ bill: 47200, advance: 0, creditNote: 1180, paid: 0, balance: 46020 });
    expect(owedToCreditors().total).toBe(before - 1180);
    expect(invoiceSettlement({ invoice_number: 'INV-4720', amount: 47200 }, dbStore.getPayments()).balance).toBe(46020);
  });

  it('tells the Director, who can delete it with a reason; the bill is owed in full again and the uploader is told', () => {
    const { bill } = billedCement();
    let note!: VendorCreditNote;
    const told = newNotices(() => (note = dbStore.addVendorCreditNote(input(bill().id), PURCHASER)));
    expect(told.filter((n) => n.type === 'CREDIT_NOTE_RECORDED').map((n) => [n.targetRoles, n.entity_id])).toEqual([[['director'], bill().id]]);

    expect(() => dbStore.deleteVendorCreditNote(note.id, 'Wrong vendor', PURCHASER)).toThrow(/Only the Director/);
    expect(() => dbStore.deleteVendorCreditNote(note.id, ' ', KARAN)).toThrow(/reason/);
    const back = newNotices(() => dbStore.deleteVendorCreditNote(note.id, 'Wrong vendor', KARAN));
    expect(dbStore.getCreditNotes().find((n) => n.id === note.id)).toMatchObject({ status: 'Deleted', removed_by_name: 'Karan', removed_reason: 'Wrong vendor' });
    expect(outstandingAmountOf(bill())).toBe(47200);
    expect(bill().credit_note_ids).toEqual([]);
    expect(back.filter((n) => n.type === 'CREDIT_NOTE_DELETED').map((n) => n.targetUserIds)).toEqual([[PURCHASER.id]]);
  });

  it('a Director saving one is not told of it', () => {
    const { bill } = billedCement();
    const told = newNotices(() => dbStore.addVendorCreditNote(input(bill().id), KARAN));
    expect(told.filter((n) => n.type === 'CREDIT_NOTE_RECORDED')).toHaveLength(0);
  });

  it('refuses the same number from the same vendor a second time', () => {
    const { bill } = billedCement();
    dbStore.addVendorCreditNote(input(bill().id, { amount: 100 }), PURCHASER);
    expect(() => dbStore.addVendorCreditNote(input(bill().id, { number: 'cn / 101', amount: 50 }), PURCHASER)).toThrow(/already saved/);
    expect(outstandingAmountOf(bill())).toBe(47100);
  });

  it('bigger than what is left: the bill closes at ₹0 and the vendor owes the rest back, on the Creditors tab', () => {
    const { po, bill } = billedCement();
    dbStore.approvePayment(bill().id, 'Karan', 'director');
    dbStore.markPaymentPaid(bill().id, 47000, 'NEFT/RTGS', 'UTR-1', '', true, 'Purchaser');
    expect(outstandingAmountOf(bill())).toBe(200);
    const note = dbStore.addVendorCreditNote(input(bill().id, { amount: 1180 }), PURCHASER);
    expect(note).toMatchObject({ applied: 200, owes_back: 980 });
    expect(bill()).toMatchObject({ status: 'Paid', credit_note_owes_back: 980 });
    expect(outstandingAmountOf(bill())).toBe(0);
    // The row says so, as for an advance bigger than its bill, and so does the vendor on the Creditors tab
    expect(ledgerRowAmounts({ kind: 'bill', id: bill().id, payment: bill() })).toMatchObject({ creditNote: 200, balance: 0, owesBack: 980 });
    const vendor = owedToCreditors().vendors.find((v) => v.vendorName === po.vendor_name)!;
    expect(vendor.credit).toBe(980);
    expect(vendor.creditNotes).toContain('CN/101 (credit note more than the bill)');
    // Deleted by the Director: the bill is as it was, and nothing is owed back
    dbStore.deleteVendorCreditNote(note.id, 'Sent twice', KARAN);
    expect(bill()).toMatchObject({ status: 'Partially Paid', credit_note_owes_back: 0 });
    expect(outstandingAmountOf(bill())).toBe(200);
    expect(owedToCreditors().vendors.find((v) => v.vendorName === po.vendor_name)?.credit ?? 0).toBe(0);
  });

  it('needs a billed row', () => {
    const po = raisePOWith([line('cem', 'Cement', 'Bags', 10, 400)]);
    receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: 10 }]));
    const unbilled = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(() => dbStore.addVendorCreditNote(input(unbilled.id), PURCHASER)).toThrow(/log the vendor's invoice first/);
  });

  it('links a short receipt, which then takes no second credit note', () => {
    const { po, bill } = billedCement();
    const grn = dbStore.getGRNs().find((g) => g.po_id === po.id)!;
    grn.short_qty = 0.22;
    const note = dbStore.addVendorCreditNote(input(bill().id, { reason: 'short_supply', shortGrnId: grn.id }), PURCHASER);
    expect(note.short_grn_id).toBe(grn.id);
    expect(() => dbStore.addVendorCreditNote(input(bill().id, { number: 'CN/102', reason: 'short_supply', shortGrnId: grn.id }), PURCHASER)).toThrow(
      /another credit note already covers it/
    );
  });

  it('for returned goods names the return and replaces its debit note: the same goods never come off twice', () => {
    const { po, bill } = billedCement();
    const ret = dbStore.addPurchaseReturn(
      {
        return_number: 'RET-3',
        po_id: po.id,
        po_number: po.po_number,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_id: po.site_id,
        site_name: po.site_name,
        date: todayDateKey(),
        reason: 'damaged',
        status: 'Raised',
        photos: [],
        debit_note_amount: 1416,
        lines: [{ id: 'rl-1', return_id: '', item_name: 'Cement', qty_returned: 3, unit: 'Bags', unit_rate: 400, total_deduction: 1416 }],
        created_by_id: PURCHASER.id,
        created_by_name: PURCHASER.name,
      },
      PURCHASER.name,
      PURCHASER.role
    );
    expect(outstandingAmountOf(bill())).toBe(45784);
    expect(() => dbStore.addVendorCreditNote(input(bill().id, { reason: 'damaged' }), PURCHASER)).toThrow(/return it covers/);

    // The vendor credits ₹1,300 for the 3 bags: its figure counts, so the bill owes ₹116 more than after our debit note
    const note = dbStore.addVendorCreditNote(input(bill().id, { reason: 'damaged', returnId: ret.id, amount: 1300 }), PURCHASER);
    expect(note).toMatchObject({ return_id: ret.id, replaces_debit_note: 1416, applied: -116 });
    expect(outstandingAmountOf(bill())).toBe(45900);
    expect(ledgerRowAmounts({ kind: 'bill', id: bill().id, payment: bill() }).creditNote).toBe(1300);
    expect(() => dbStore.addVendorCreditNote(input(bill().id, { number: 'CN/9', reason: 'damaged', returnId: ret.id }), PURCHASER)).toThrow(
      /another credit note already covers it/
    );
  });
});

describe('the server and a credit note', () => {
  const record = (extra: Record<string, unknown> = {}) => ({
    id: 'CN-1',
    credit_note_number: 'CN/101',
    credit_note_date: '2026-12-10',
    amount: 1180,
    reason: 'short_supply',
    file_url: FILE,
    payment_id: 'PAY-1',
    po_id: 'po-1',
    applied: 1180,
    owes_back: 0,
    status: 'Active',
    ...extra,
  });

  it('takes a new one with its number, date, amount, bill and file', () => {
    expect(creditNoteWrite(record(), undefined, false)).toEqual({ ok: true });
    expect(creditNoteWrite(record({ file_url: '' }), undefined, false).ok).toBe(false);
    expect(creditNoteWrite(record({ amount: 0 }), undefined, false).ok).toBe(false);
    expect(creditNoteWrite(record({ status: 'Deleted' }), undefined, false).ok).toBe(false);
    expect(creditNoteWrite(record({ reason: 'damaged' }), undefined, false).ok).toBe(false);
  });

  it('never changes its figures; only the Director deletes one, with a reason, and it stays deleted', () => {
    const saved = record();
    expect(creditNoteWrite(record({ amount: 2000 }), saved, true).ok).toBe(false);
    expect(creditNoteWrite(record({ status: 'Deleted', removed_reason: 'Wrong' }), saved, false).ok).toBe(false);
    expect(creditNoteWrite(record({ status: 'Deleted' }), saved, true).ok).toBe(false);
    expect(creditNoteWrite(record({ status: 'Deleted', removed_reason: 'Wrong' }), saved, true)).toEqual({ ok: true });
    expect(creditNoteWrite(record({ status: 'Active' }), record({ status: 'Deleted' }), true).ok).toBe(false);
  });

  it('a Site Engineer neither downloads nor writes credit notes; the purchase team and the Director do', () => {
    const engineer = { id: 'u-se', name: 'Raju', phone: '9826100001', role: 'site_engineer', site_id: 'site-1', assigned_site_ids: ['site-1'] } as PublicUser;
    const head = { id: 'user-yogesh', name: 'Yogesh Sir', phone: '9826110001', role: 'purchase_head' } as PublicUser;
    const director = { id: 'u-dir', name: 'Karan', phone: '9826100002', role: 'director' } as PublicUser;
    const rows = [{ collection: 'siteprocure_credit_notes', payload: record({ site_id: 'site-1' }) }];
    expect(filterForRead(engineer, rows).siteprocure_credit_notes).toBeUndefined();
    expect(filterForRead(head, rows).siteprocure_credit_notes).toHaveLength(1);
    const write = (user: PublicUser, rec: Record<string, unknown>, existing?: Record<string, unknown>) =>
      authorizeWrite(user, { collection: 'siteprocure_credit_notes', record: rec }, existing).ok;
    expect(write(engineer, record({ site_id: 'site-1' }))).toBe(false);
    expect(write(head, record())).toBe(true);
    expect(write(head, record({ status: 'Deleted', removed_reason: 'x' }), record())).toBe(false);
    expect(write(director, record({ status: 'Deleted', removed_reason: 'Wrong vendor' }), record())).toBe(true);
    expect(write(director, record({ amount: 5 }), record())).toBe(false);
  });
});
