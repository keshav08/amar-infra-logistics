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
export function deliveriesCoveredBy(invoice: Pick<Invoice, 'po_id'> & Partial<Pick<Invoice, 'grn_ids'>>, payments: PaymentRecord[]): PaymentRecord[] {
  const waiting = deliveriesAwaitingInvoice(invoice.po_id, payments);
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

/**
 * A delivery's payment row billed with the vendor's invoice: it owes what the invoice says (less the advance and the
 * debit notes for goods the invoice still includes), not what the goods were worth at PO prices. A bill that leaves
 * out goods already sent back does not have their debit note taken off again. The 3-way match compares the net bill
 * with the delivered value, so a difference shows as a variance.
 */
export function billPayment(payment: PaymentRecord, invoice: Pick<Invoice, 'invoice_number' | 'amount'>, now: string): PaymentRecord {
  const billed: PaymentRecord = {
    ...payment,
    bill_number: invoice.invoice_number,
    invoice_number: invoice.invoice_number,
    bill_amount: invoice.amount,
    updated_at: now,
  };
  const leftOut = debitNoteLeftOutOfBill(payment, invoice.amount);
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
