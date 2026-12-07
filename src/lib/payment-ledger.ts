import type { AdvancePaymentRecord, PaymentRecord } from '@/types';
import { isAwaitingInvoice } from './finance';

/**
 * What the Payments tab lists. A receipt's payment task waits on the Invoice tab until the vendor's invoice is logged,
 * so only billed tasks show. Advances show once the Director has approved them: to pay, then paid.
 */
export type LedgerRow =
  | { kind: 'bill'; id: string; payment: PaymentRecord }
  | { kind: 'advance'; id: string; advance: AdvancePaymentRecord };

/** A payment task belongs on the Payments tab once its invoice is logged. */
export function billInPaymentsLedger(payment: Partial<Pick<PaymentRecord, 'bill_amount'>>): boolean {
  return !isAwaitingInvoice(payment);
}

/** An advance belongs on the Payments tab once the Director has approved it. */
export function advanceInPaymentsLedger(advance: Pick<AdvancePaymentRecord, 'status'>): boolean {
  return advance.status === 'Approved' || advance.status === 'Paid';
}

/** The day an advance shows against: the day it was paid, else the day it was approved. */
export function advanceLedgerDate(advance: Pick<AdvancePaymentRecord, 'created_at'> & Partial<Pick<AdvancePaymentRecord, 'paid_at' | 'approved_at'>>): string {
  return advance.paid_at || advance.approved_at || advance.created_at;
}

/** Like a bill, an advance still to pay shows whatever the period; a paid one shows in the period it was paid. */
export function advanceShownInPeriod(
  advance: Pick<AdvancePaymentRecord, 'status' | 'created_at'> & Partial<Pick<AdvancePaymentRecord, 'paid_at' | 'approved_at'>>,
  isDateInRange: (date: string) => boolean
): boolean {
  return advance.status !== 'Paid' || isDateInRange(advanceLedgerDate(advance));
}

/** The bills and approved advances of the Payments tab, as one list. */
export function paymentsLedgerRows(payments: PaymentRecord[], advances: AdvancePaymentRecord[]): LedgerRow[] {
  return [
    ...payments.filter(billInPaymentsLedger).map((payment): LedgerRow => ({ kind: 'bill', id: payment.id, payment })),
    ...advances.filter(advanceInPaymentsLedger).map((advance): LedgerRow => ({ kind: 'advance', id: advance.id, advance })),
  ];
}
