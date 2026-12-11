import type { Invoice, InvoiceDifferenceReason, PaymentRecord, PurchaseOrder } from '@/types';
import { subtractMoney, sumMoney } from './amounts';
import { THREE_WAY_MATCH_TOLERANCE_PCT } from './match-tolerance';
import { formatINR } from './utils';

/**
 * When the vendor's invoice differs from the PO (Changes.pdf 5.2 to 5.4). The invoice form shows the PO amount (what
 * was received and kept, after returns, for the deliveries the invoice covers), the invoice amount and the
 * difference; a difference needs a reason. The invoice amount is what is owed. A part bill leaves the rest waiting
 * for the next invoice; any other reason closes the PO for invoicing.
 */

export const INVOICE_DIFFERENCE_REASONS: { value: InvoiceDifferenceReason; label: string }[] = [
  { value: 'discount', label: 'Discount' },
  { value: 'rate_difference', label: 'Rate difference' },
  { value: 'part_bill', label: 'Part bill (more invoices to come)' },
  { value: 'extra_charges', label: 'Extra charges' },
  { value: 'other', label: 'Other' },
];

/** The reasons someone can close a part-billed PO for invoicing with: every reason but a part bill. */
export const CLOSING_REASONS = INVOICE_DIFFERENCE_REASONS.filter((r) => r.value !== 'part_bill');

export function differenceReasonLabel(reason: InvoiceDifferenceReason | undefined): string {
  return INVOICE_DIFFERENCE_REASONS.find((r) => r.value === reason)?.label ?? '';
}

/** A difference under a rupee is the vendor rounding the bill: it needs no reason. */
export const ROUNDING_LIMIT = 1;

/**
 * The invoice against the PO amount: the invoice, less any returned goods it still bills (their debit notes come off
 * it), less the PO amount. Negative when the invoice is lower.
 */
export function invoiceDifference({ poAmount, amount, returnedInInvoice = 0 }: { poAmount: number; amount: number; returnedInInvoice?: number }): number {
  return subtractMoney(subtractMoney(amount, returnedInInvoice), poAmount);
}

export function differenceNeedsReason(difference: number): boolean {
  return Math.abs(difference) >= ROUNDING_LIMIT;
}

/**
 * An invoice above the PO amount by more than the 3-way-match tolerance (2%) needs the Director's approval before it
 * is paid, even when its deliveries were approved already.
 */
export function differenceNeedsDirector({ poAmount, difference }: { poAmount: number; difference: number }): boolean {
  return difference >= ROUNDING_LIMIT && difference > (poAmount * THREE_WAY_MATCH_TOLERANCE_PCT) / 100;
}

/** What stops the invoice being logged, for its difference; null when it can be. */
export function invoiceDifferenceProblem({
  difference,
  reason,
  note,
}: {
  difference: number;
  reason?: InvoiceDifferenceReason | '';
  note?: string;
}): string | null {
  if (!differenceNeedsReason(difference)) return null;
  const by = `${formatINR(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than the PO amount`;
  if (!reason) return `The invoice is ${by}: pick the reason for the difference.`;
  if (reason === 'part_bill' && difference > 0) return `The invoice is ${by}. A part bill is less than the PO amount: pick another reason.`;
  if (reason === 'other' && !note?.trim()) return 'Write a note saying why the invoice differs: it is needed for "Other".';
  return null;
}

type DifferenceFields = Pick<Invoice, 'amount'> & Partial<Pick<Invoice, 'po_amount' | 'difference' | 'difference_reason'>>;

/** Whether the invoice closes its PO for invoicing: it has a difference and the reason is not a part bill. */
export function closesInvoicing(invoice: Partial<Pick<Invoice, 'difference_reason'>>): boolean {
  return Boolean(invoice.difference_reason) && invoice.difference_reason !== 'part_bill';
}

/**
 * How much of the received value an invoice accounts for. An invoice logged before the PO amount was shown covers its
 * amount. A part bill covers what it bills. An invoice whose difference has another reason covers the whole PO amount
 * it was compared with, so the PO has nothing left to invoice for those deliveries.
 */
export function invoiceCovers(invoice: DifferenceFields): number {
  if (invoice.po_amount === undefined) return invoice.amount;
  const billed = sumMoney([invoice.po_amount, invoice.difference]);
  return closesInvoicing(invoice) ? Math.max(invoice.po_amount, billed) : billed;
}

/** A PO's invoicing closed by hand, in all: what the closures wrote off. */
export function closedForInvoicing(po: Partial<Pick<PurchaseOrder, 'invoicing_closures'>>): number {
  return sumMoney((po.invoicing_closures ?? []).map((c) => c.amount));
}

/** "₹3,000 less than the PO amount (₹1,00,000): Discount, early payment". Empty when there is no difference. */
export function differenceText(
  bill: { po_amount?: number; difference?: number; difference_reason?: InvoiceDifferenceReason; difference_note?: string }
): string {
  if (bill.po_amount === undefined || !differenceNeedsReason(bill.difference ?? 0)) return '';
  const difference = bill.difference ?? 0;
  const reason = [differenceReasonLabel(bill.difference_reason), bill.difference_note?.trim()].filter(Boolean).join(', ');
  return `${formatINR(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than the PO amount (${formatINR(bill.po_amount)})${reason ? `: ${reason}` : ''}`;
}

/** The same for a Payments row, from what its invoice wrote on it. */
export function paymentDifferenceText(
  payment: Partial<Pick<PaymentRecord, 'bill_po_amount' | 'bill_difference' | 'bill_difference_reason' | 'bill_difference_note'>>
): string {
  return differenceText({
    po_amount: payment.bill_po_amount,
    difference: payment.bill_difference,
    difference_reason: payment.bill_difference_reason,
    difference_note: payment.bill_difference_note,
  });
}

/**
 * How a Payments row's invoice compares with the PO amount, as the Director reads it before approving (QA 1112, D5):
 * "₹500 more than the PO amount (₹10,000), 5%: Extra charges", and whether it is over the tolerance. Null for a row
 * whose invoice was logged before the PO amount was shown, which has nothing to compare.
 */
export function paymentAgainstPO(
  payment: Partial<Pick<PaymentRecord, 'bill_po_amount' | 'bill_difference' | 'bill_difference_reason' | 'bill_difference_note'>>
): { text: string; differs: boolean; overTolerance: boolean } | null {
  const poAmount = payment.bill_po_amount;
  if (poAmount === undefined) return null;
  const difference = payment.bill_difference ?? 0;
  if (!differenceNeedsReason(difference)) return { text: `Same as the PO amount (${formatINR(poAmount)})`, differs: false, overTolerance: false };
  const pct = poAmount > 0 ? Math.round((Math.abs(difference) / poAmount) * 10000) / 100 : undefined;
  const reason = [differenceReasonLabel(payment.bill_difference_reason), payment.bill_difference_note?.trim()].filter(Boolean).join(', ');
  return {
    text: `${formatINR(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than the PO amount (${formatINR(poAmount)})${
      pct !== undefined ? `, ${pct.toLocaleString('en-IN', { maximumFractionDigits: 2 })}%` : ''
    }${reason ? `: ${reason}` : ': no reason given'}`,
    differs: true,
    overTolerance: paymentNeedsDirectorForDifference(payment),
  };
}

/** Whether a Payments row's invoice is over the PO amount beyond the tolerance, so only the Director may approve it. */
export function paymentNeedsDirectorForDifference(payment: Partial<Pick<PaymentRecord, 'bill_po_amount' | 'bill_difference'>>): boolean {
  return payment.bill_po_amount !== undefined && differenceNeedsDirector({ poAmount: payment.bill_po_amount, difference: payment.bill_difference ?? 0 });
}
