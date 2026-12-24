import type { CreditNoteReason, GoodsReceiptNote, PaymentRecord, PurchaseReturn, VendorCreditNote } from '@/types';
import { formatQty, roundMoney, subtractMoney, sumMoney } from './amounts';
import { financialYearOf, invoiceNumberKey, sameVendor } from './invoice-numbers';
import { formatINR } from './utils';

/**
 * A vendor's credit note (client 11 Dec, item 11): the vendor agreeing to lower one of its bills. It is uploaded
 * against the bill, takes effect at once (A4) and sits in the bill's Credit note column beside our own debit notes for
 * goods sent back (A5). Balance O/S = Bill − Advance − Credit note − Paid.
 */

export const CREDIT_NOTE_REASONS: { value: CreditNoteReason; label: string }[] = [
  { value: 'short_supply', label: 'Short supply' },
  { value: 'rate_difference', label: 'Rate difference' },
  { value: 'damaged', label: 'Damaged / returned' },
  { value: 'other', label: 'Other' },
];

export const creditNoteReasonLabel = (reason: CreditNoteReason): string =>
  CREDIT_NOTE_REASONS.find((r) => r.value === reason)?.label ?? reason;

/** A credit note counts until the Director deletes it. */
export const isCreditNoteActive = (note: Pick<VendorCreditNote, 'status'>): boolean => note.status !== 'Deleted';

type NumberedNote = Pick<VendorCreditNote, 'credit_note_number' | 'credit_note_date' | 'vendor_name'> & Partial<Pick<VendorCreditNote, 'vendor_id'>>;

/**
 * The credit note already saved with this number from this vendor: numbers are taken once per vendor in a financial
 * year, compared ignoring case and spaces, as invoice numbers are.
 */
export function creditNoteNumberTaken<T extends NumberedNote & Pick<VendorCreditNote, 'status'>>(note: NumberedNote, saved: readonly T[]): T | undefined {
  const key = invoiceNumberKey(note.credit_note_number);
  if (!key) return undefined;
  const year = financialYearOf(note.credit_note_date);
  return saved.find(
    (s) =>
      isCreditNoteActive(s) &&
      invoiceNumberKey(s.credit_note_number) === key &&
      financialYearOf(s.credit_note_date) === year &&
      sameVendor({ vendor_id: note.vendor_id, vendor_name: note.vendor_name }, { vendor_id: s.vendor_id, vendor_name: s.vendor_name })
  );
}

/** What is typed into "Upload credit note". */
export interface CreditNoteInput {
  paymentId: string;
  number: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  reason: CreditNoteReason | '';
  reasonNote?: string;
  fileUrl: string;
  shortGrnId?: string;
  returnId?: string;
}

/** What stops a credit note being saved, or null. `today` is YYYY-MM-DD. */
export function creditNoteFormProblem(input: CreditNoteInput, today: string): string | null {
  if (!input.number.trim()) return 'Enter the credit note number, as printed on it.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return 'Enter the date on the credit note.';
  if (input.date > today) return 'The credit note date cannot be after today.';
  if (!(input.amount > 0)) return 'Enter the amount of the credit note.';
  if (!input.reason) return 'Pick the reason for the credit note.';
  if (input.reason === 'damaged' && !input.returnId) return 'Pick the return it covers. Record the return first with "Return goods to vendor".';
  if (input.reason === 'other' && !input.reasonNote?.trim()) return 'Say what the credit note is for.';
  if (!input.fileUrl) return 'Attach the credit note: a photo or PDF.';
  return null;
}

/**
 * The most a new credit note on a bill can be (demo test, 23 Dec: ₹99,999 was taken on an ₹11,800 bill): the bill's own
 * amount, less the credit notes already on it. What is left to pay does not limit it: on a bill already paid, the
 * vendor owes the credit back. For one invoice over several POs it is the whole invoice, as the vendor's note is.
 */
export function creditNoteRoom(
  bills: readonly Pick<PaymentRecord, 'id' | 'bill_amount'>[],
  notes: readonly Pick<VendorCreditNote, 'payment_id' | 'amount' | 'status'>[]
): { bill: number; credited: number; room: number } {
  const ids = new Set(bills.map((b) => b.id));
  const bill = sumMoney(bills.map((b) => b.bill_amount));
  const credited = sumMoney(notes.filter((n) => isCreditNoteActive(n) && ids.has(n.payment_id)).map((n) => n.amount));
  return { bill, credited, room: Math.max(0, subtractMoney(bill, credited)) };
}

/** Why a credit note of this amount is more than its bill allows (₹1 rounding aside), or null. */
export function creditNoteTooBig(amount: number, limit: ReturnType<typeof creditNoteRoom>): string | null {
  if (!(amount > limit.room + 1)) return null;
  return limit.credited > 0
    ? `The bill is ${formatINR(limit.bill)} and credit notes of ${formatINR(limit.credited)} are already on it: this one can be at most ${formatINR(limit.room)}.`
    : `The credit note cannot be more than the bill, ${formatINR(limit.bill)}. Check the amount.`;
}

/**
 * What a credit note does to its bill. For returned goods it replaces that return's debit note, which already counts,
 * so only the difference changes anything (never the same goods twice). The rest comes off what is left on the bill,
 * and anything beyond it the vendor owes back. A vendor figure below our debit note adds the difference back to the
 * bill: the vendor's figure counts.
 */
export function creditNoteEffect(amount: number, leftOnBill: number, replacedDebitNote = 0): { net: number; applied: number; owesBack: number } {
  const net = subtractMoney(amount, replacedDebitNote);
  if (net < 0) return { net, applied: net, owesBack: 0 };
  const applied = Math.min(net, Math.max(0, roundMoney(leftOnBill)));
  return { net, applied, owesBack: subtractMoney(net, applied) };
}

type CreditedPayment = Pick<PaymentRecord, 'amount_to_pay' | 'net_payable' | 'status'> &
  Partial<Pick<PaymentRecord, 'balance_outstanding' | 'amount_paid' | 'credit_note_adjusted' | 'credit_note_ids' | 'credit_note_owes_back'>>;

/**
 * A bill with a credit note's effect taken off (or, with `remove`, put back when the Director deletes it): what is
 * owed falls by `applied`, what the vendor owes back rises by `owesBack`, and the note is named on the bill. A
 * part-paid bill the note settles is paid; a paid bill the change leaves owing again is part paid.
 */
export function applyCreditNoteToPayment<P extends CreditedPayment>(
  payment: P,
  effect: { applied: number; owesBack?: number },
  noteId: string,
  remove = false
): P {
  const change = remove ? -effect.applied : effect.applied;
  const owedBack = remove ? -(effect.owesBack ?? 0) : effect.owesBack ?? 0;
  const ids = (payment.credit_note_ids ?? []).filter((id) => id !== noteId);
  const amountToPay = Math.max(0, subtractMoney(payment.amount_to_pay, change));
  const balance =
    payment.balance_outstanding !== undefined
      ? Math.max(0, subtractMoney(payment.balance_outstanding, change))
      : payment.status === 'Paid' && change < 0
        ? -change
        : undefined;
  const left = balance ?? Math.max(0, subtractMoney(amountToPay, payment.amount_paid || 0));
  const status =
    payment.status === 'Partially Paid' && left <= 0 ? 'Paid' : payment.status === 'Paid' && left > 0 ? 'Partially Paid' : payment.status;
  return {
    ...payment,
    amount_to_pay: amountToPay,
    net_payable: Math.max(0, subtractMoney(payment.net_payable, change)),
    ...(balance !== undefined ? { balance_outstanding: balance } : {}),
    credit_note_adjusted: sumMoney([payment.credit_note_adjusted, change]),
    ...(owedBack !== 0 || payment.credit_note_owes_back !== undefined
      ? { credit_note_owes_back: Math.max(0, sumMoney([payment.credit_note_owes_back, owedBack])) }
      : {}),
    credit_note_ids: remove ? ids : [...ids, noteId],
    status,
  };
}

/** The short receipts of a PO a credit note can cover: GRNs that arrived short, not yet taken by another credit note. */
export function shortReceiptsForCreditNote<G extends Pick<GoodsReceiptNote, 'id' | 'po_id'> & Partial<Pick<GoodsReceiptNote, 'short_qty'>>>(
  poId: string,
  grns: readonly G[],
  notes: readonly Pick<VendorCreditNote, 'short_grn_id' | 'status'>[]
): G[] {
  const taken = new Set(notes.filter(isCreditNoteActive).map((n) => n.short_grn_id).filter(Boolean));
  return grns.filter((g) => g.po_id === poId && (g.short_qty ?? 0) > 0 && !taken.has(g.id));
}

/** The returns of a PO a "Damaged / returned" credit note can name: each is covered once. */
export function returnsForCreditNote<R extends Pick<PurchaseReturn, 'id' | 'po_id'>>(
  poId: string,
  returns: readonly R[],
  notes: readonly Pick<VendorCreditNote, 'return_id' | 'status'>[]
): R[] {
  const taken = new Set(notes.filter(isCreditNoteActive).map((n) => n.return_id).filter(Boolean));
  return returns.filter((r) => r.po_id === poId && !taken.has(r.id));
}

/** A short receipt as the credit note form lists it: "GRN-2026-0201-LY · Cement, 0.22 Bags short". */
export function shortReceiptLabel(grn: Pick<GoodsReceiptNote, 'id' | 'item_name' | 'unit'> & Partial<Pick<GoodsReceiptNote, 'short_qty'>>): string {
  return `${grn.id} · ${grn.item_name}, ${formatQty(grn.short_qty ?? 0)} ${grn.unit} short`;
}

/** A return as the credit note form lists it, with the debit note it replaces. */
export function returnLabel(ret: Pick<PurchaseReturn, 'return_number' | 'debit_note_amount'> & Partial<Pick<PurchaseReturn, 'debit_note_number'>>): string {
  return `${ret.return_number}${ret.debit_note_number ? ` · ${ret.debit_note_number}` : ''} · ${formatINR(ret.debit_note_amount)}`;
}

/** The credit notes on a bill that count, oldest first. */
export function creditNotesOfBill<N extends Pick<VendorCreditNote, 'payment_id' | 'status' | 'created_at'>>(paymentId: string, notes: readonly N[]): N[] {
  return notes.filter((n) => n.payment_id === paymentId && isCreditNoteActive(n)).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** What vendors owe back from credit notes bigger than what was left on their bills. */
export function creditNotesOwedBack(notes: readonly Pick<VendorCreditNote, 'owes_back' | 'status'>[]): number {
  return sumMoney(notes.filter(isCreditNoteActive).map((n) => n.owes_back));
}
