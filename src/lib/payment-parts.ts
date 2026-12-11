import type { PaymentPart, PaymentRecord } from '@/types';
import { subtractMoney, sumMoney } from './amounts';

type PaidFields = Pick<PaymentRecord, 'amount_paid'> &
  Partial<Pick<PaymentRecord, 'payment_parts' | 'payment_mode' | 'utr_number' | 'payment_proof_url' | 'paid_by' | 'payment_date' | 'tds_amount' | 'retention_amount' | 'updated_at'>>;

/**
 * The disbursals of a payment row, oldest first (QA 1112, E6). A row paid before parts were kept has one part made
 * from its own fields: what was paid, with the details of the last payment, which are all it still holds.
 */
export function paymentPartsOf(payment: PaidFields): PaymentPart[] {
  const stored = payment.payment_parts ?? [];
  // What the row says was paid beyond its parts was paid on a version that kept none: its details are the row's own
  const missing = subtractMoney(payment.amount_paid || 0, sumMoney(stored.map((p) => p.amount)));
  return missing > 0 ? [...stored, rowPart(payment, missing)] : stored;
}

/** A part made from the row's own fields, which hold the details of its last payment. */
function rowPart(payment: PaidFields, amount: number): PaymentPart {
  return {
    amount,
    ...(payment.payment_parts?.length ? {} : payment.tds_amount ? { tds_amount: payment.tds_amount } : {}),
    ...(payment.payment_parts?.length ? {} : payment.retention_amount ? { retention_amount: payment.retention_amount } : {}),
    ...(payment.payment_mode ? { mode: payment.payment_mode } : {}),
    ...(payment.utr_number ? { utr: payment.utr_number } : {}),
    ...(payment.payment_proof_url ? { proof_url: payment.payment_proof_url } : {}),
    ...(payment.paid_by ? { paid_by: payment.paid_by } : {}),
    ...(payment.payment_date ? { date: payment.payment_date } : {}),
  };
}

/** The row's parts once `part` is paid: read before the row's fields are overwritten with it. */
export function withPaymentPart(payment: PaidFields, part: PaymentPart): PaymentPart[] {
  return [...paymentPartsOf(payment), part];
}

/** A part's proof file name: the payment's, with the part's number when there are several. */
export function partProofFileName(paymentId: string, url: string, part?: { index: number; of: number }): string {
  const ext = /^data:application\/pdf/.test(url) || /\.pdf($|\?)/i.test(url) ? 'pdf' : /^data:image\/png/.test(url) ? 'png' : 'jpg';
  return `payment-proof-${paymentId}${part && part.of > 1 ? `-part-${part.index + 1}` : ''}.${ext}`;
}
