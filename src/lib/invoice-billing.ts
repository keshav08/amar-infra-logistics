import type { Invoice, PaymentRecord } from '@/types';
import { computeThreeWayMatch, debitNoteAgainstBill, debitNoteLeftOutOfBill, isAwaitingInvoice, owedOnBill } from './finance';
import { subtractMoney, sumMoney, sumQty } from './amounts';

/**
 * How a vendor's invoice reaches the Payments tab. Every delivery (GRN) raises its own payment task, priced at its
 * PO line; one invoice often covers several deliveries. The person logging the invoice ticks the deliveries it
 * covers, and those tasks become one Payments row for the invoice: billed with it, worth what they were together.
 */

/** A delivery's payment task still waiting for the vendor's invoice: not billed, and nothing paid on it yet. */
export function isDeliveryAwaitingInvoice(payment: Pick<PaymentRecord, 'bill_amount'> & Partial<Pick<PaymentRecord, 'amount_paid'>>): boolean {
  return isAwaitingInvoice(payment) && !((payment.amount_paid || 0) > 0);
}

/** What a delivery waiting for its invoice is worth: received and kept (after returns), at PO prices with its charges. */
export function deliveryValueOf(delivery: Pick<PaymentRecord, 'amount_to_pay'> & Partial<Pick<PaymentRecord, 'three_way_match'>>): number {
  return delivery.three_way_match?.grn_calculated_value ?? delivery.amount_to_pay;
}

/** A PO's deliveries still waiting for an invoice, oldest first. */
export function deliveriesAwaitingInvoice(poId: string, payments: PaymentRecord[]): PaymentRecord[] {
  return payments
    .filter((p) => p.po_id === poId && isDeliveryAwaitingInvoice(p))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
}

/**
 * The deliveries an invoice covers: those it names, else (an invoice logged without a choice, or before this
 * existed) every delivery on its PO still waiting for one.
 */
export function deliveriesCoveredBy(invoice: Pick<Invoice, 'po_id'> & Partial<Pick<Invoice, 'grn_ids' | 'po_ids'>>, payments: PaymentRecord[]): PaymentRecord[] {
  const poIds = invoice.po_ids && invoice.po_ids.length > 0 ? invoice.po_ids : [invoice.po_id];
  const waiting = poIds.flatMap((id) => deliveriesAwaitingInvoice(id, payments));
  if (!invoice.grn_ids) return waiting;
  const named = new Set(invoice.grn_ids);
  return waiting.filter((p) => (p.grn_ids ?? []).some((id) => named.has(id)));
}

const sum = (tasks: PaymentRecord[], pick: (p: PaymentRecord) => number | undefined) => sumMoney(tasks.map(pick));

/**
 * Several deliveries' tasks folded into the oldest of them: its receipts, value, advance and debit notes are theirs
 * together. The others are then removed, so the invoice has one row. With one task, it is returned unchanged.
 */
export function foldDeliveries(tasks: PaymentRecord[], now: string): PaymentRecord {
  const [first, ...rest] = [...tasks].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (rest.length === 0) return first;
  const all = [first, ...rest];
  const debitNotes = sum(all, (p) => p.debit_note_adjusted);
  const debitNoteNumbers = [...new Set(all.flatMap((p) => p.debit_note_numbers ?? []))];
  const noPhoto = all.map((p) => p.receipt_without_photo).filter(Boolean);
  const hasBalance = all.some((p) => p.balance_outstanding !== undefined);
  return {
    ...first,
    grn_ids: all.flatMap((p) => p.grn_ids ?? []),
    grn_quantity_verified: sumQty(all.map((p) => p.grn_quantity_verified)),
    advance_adjusted: sum(all, (p) => p.advance_adjusted),
    net_payable: sum(all, (p) => p.net_payable),
    amount_to_pay: sum(all, (p) => p.amount_to_pay),
    ...(hasBalance ? { balance_outstanding: sum(all, (p) => p.balance_outstanding ?? p.amount_to_pay) } : {}),
    ...(debitNotes > 0 ? { debit_note_adjusted: debitNotes, debit_note_numbers: debitNoteNumbers } : {}),
    ...(noPhoto.length ? { receipt_without_photo: noPhoto.join('; ') } : {}),
    // Approved only if every delivery was; otherwise the Director approves the invoice as a whole
    status: all.every((p) => p.status === 'Approved') ? 'Approved' : 'Pending',
    is_partial: all.some((p) => p.is_partial),
    three_way_match: {
      ...first.three_way_match,
      grn_calculated_value: sum(all, (p) => p.three_way_match?.grn_calculated_value),
      ...(debitNotes > 0 ? { debit_note_amount: sum(all, (p) => p.three_way_match?.debit_note_amount) } : {}),
    },
    updated_at: now,
  };
}

type BillingInvoice = Pick<Invoice, 'invoice_number' | 'amount'> &
  Partial<Pick<Invoice, 'date' | 'po_amount' | 'returned_in_invoice' | 'difference' | 'difference_reason' | 'difference_note'>>;

/**
 * A delivery's payment row billed with the vendor's invoice: it owes what the invoice says (less the advance and the
 * debit notes for goods the invoice still includes), not what the goods were worth at PO prices. A bill that leaves
 * out goods already sent back does not have their debit note taken off again. The 3-way match compares the net bill
 * with the delivered value, so a difference shows as a variance.
 *
 * An invoice logged against the PO amount (Changes.pdf 5.2) says which returned goods it still bills: their debit
 * notes come off it and the rest were left out. Its difference and reason are written on the row.
 */
export function billPayment(payment: PaymentRecord, invoice: BillingInvoice, now: string): PaymentRecord {
  const billed: PaymentRecord = {
    ...payment,
    bill_number: invoice.invoice_number,
    invoice_number: invoice.invoice_number,
    bill_amount: invoice.amount,
    // The row ages from the invoice's date, as typed, not from when it was logged (QA 1112, K2)
    ...(invoice.date ? { bill_date: invoice.date } : {}),
    ...(invoice.po_amount !== undefined
      ? {
          bill_po_amount: invoice.po_amount,
          bill_difference: invoice.difference ?? 0,
          ...(invoice.difference_reason ? { bill_difference_reason: invoice.difference_reason } : {}),
          ...(invoice.difference_note?.trim() ? { bill_difference_note: invoice.difference_note.trim() } : {}),
        }
      : {}),
    updated_at: now,
  };
  const debit = payment.debit_note_adjusted || 0;
  const leftOut =
    invoice.po_amount !== undefined
      ? Math.max(0, subtractMoney(debit, Math.min(debit, invoice.returned_in_invoice ?? 0)))
      : debitNoteLeftOutOfBill(payment, invoice.amount);
  if (leftOut > 0) billed.debit_note_in_bill = leftOut;
  const match = computeThreeWayMatch({
    poAmount: payment.three_way_match.po_amount,
    grnValue: payment.three_way_match.grn_calculated_value,
    billAmount: Math.max(0, subtractMoney(invoice.amount, debitNoteAgainstBill(billed))),
  });
  billed.three_way_match = payment.debit_note_adjusted
    ? { ...match, bill_amount: invoice.amount, debit_note_amount: payment.three_way_match.debit_note_amount }
    : match;
  const owed = owedOnBill(billed);
  billed.amount_to_pay = owed;
  billed.net_payable = owed;
  if (billed.balance_outstanding !== undefined) {
    billed.balance_outstanding = Math.max(0, subtractMoney(owed, sumMoney([billed.amount_paid, billed.tds_amount, billed.retention_amount])));
  }
  return billed;
}

/**
 * Splits the deliveries a part bill covers (Changes.pdf 5.4): the vendor billed only part of what they were worth.
 * The billed row keeps the deliveries, their debit notes and as much of the advance as the bill can take, and is
 * worth what was billed. The rest waits on the Invoice tab for the vendor's next invoice, as a row of its own worth
 * what is left, with the rest of the advance; it ages from the same delivery.
 */
export function splitForPartBill(
  row: PaymentRecord,
  billedValue: number,
  rest: { id: string; partBill: string },
  now: string
): { billed: PaymentRecord; rest: PaymentRecord } {
  const restValue = Math.max(0, subtractMoney(deliveryValueOf(row), billedValue));
  const advance = row.advance_adjusted || 0;
  const billedAdvance = Math.min(advance, billedValue);
  const restAdvance = subtractMoney(advance, billedAdvance);
  const billed: PaymentRecord = {
    ...row,
    advance_adjusted: billedAdvance,
    amount_to_pay: Math.max(0, subtractMoney(billedValue, billedAdvance)),
    net_payable: Math.max(0, subtractMoney(billedValue, billedAdvance)),
    three_way_match: { ...row.three_way_match, grn_calculated_value: billedValue },
    updated_at: now,
  };
  /* eslint-disable @typescript-eslint/no-unused-vars */
  const {
    debit_note_adjusted,
    debit_note_in_bill,
    debit_note_numbers,
    balance_outstanding,
    approved_by,
    approved_at,
    invoice_number,
    bill_date,
    bill_po_amount,
    bill_difference,
    bill_difference_reason,
    bill_difference_note,
    ...unbilled
  } = row;
  /* eslint-enable @typescript-eslint/no-unused-vars */
  const restRow: PaymentRecord = {
    ...unbilled,
    id: rest.id,
    rest_of_bill: rest.partBill,
    grn_quantity_verified: 0,
    bill_number: '',
    bill_amount: 0,
    advance_adjusted: restAdvance,
    amount_to_pay: Math.max(0, subtractMoney(restValue, restAdvance)),
    net_payable: Math.max(0, subtractMoney(restValue, restAdvance)),
    three_way_match: computeThreeWayMatch({ poAmount: row.three_way_match?.po_amount ?? 0, grnValue: restValue }),
    status: 'Pending',
    approval_requested_at: now,
    updated_at: now,
  };
  return { billed, rest: restRow };
}
