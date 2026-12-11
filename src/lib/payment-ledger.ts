import type { AdvancePaymentRecord, PaymentRecord } from '@/types';
import { sumMoney } from './amounts';
import { isAwaitingInvoice, outstandingAmountOf } from './finance';

/**
 * What the Payments tab lists. A receipt's payment task waits on the Invoice tab until the vendor's invoice is logged,
 * so only billed tasks show. Advances show once the Director has approved them: to pay, then paid.
 */
export type LedgerRow =
  | { kind: 'bill'; id: string; payment: PaymentRecord }
  | { kind: 'advance'; id: string; advance: AdvancePaymentRecord };

/** A payment task belongs on the Payments tab once its invoice is logged. */
export function billInPaymentsLedger(payment: Partial<Pick<PaymentRecord, 'bill_amount' | 'chain_deleted'>>): boolean {
  return !isAwaitingInvoice(payment);
}

/** An advance belongs on the Payments tab once the Director has approved it. */
export function advanceInPaymentsLedger(advance: Pick<AdvancePaymentRecord, 'status'>): boolean {
  return advance.status === 'Approved' || advance.status === 'Paid';
}

/** The day an advance shows against: the day the money went, else the day it was approved. */
export function advanceLedgerDate(
  advance: Pick<AdvancePaymentRecord, 'created_at'> & Partial<Pick<AdvancePaymentRecord, 'paid_on' | 'paid_at' | 'approved_at'>>
): string {
  return advance.paid_on || advance.paid_at || advance.approved_at || advance.created_at;
}

/** Like a bill, an advance still to pay shows whatever the period; a paid one shows in the period it was paid. */
export function advanceShownInPeriod(
  advance: Pick<AdvancePaymentRecord, 'status' | 'created_at'> & Partial<Pick<AdvancePaymentRecord, 'paid_on' | 'paid_at' | 'approved_at'>>,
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

/** The status filter of the Payments list, and of the Creditors tab, which behaves the same way. */
export const PAYMENT_STATUS_FILTERS = [
  { value: 'Pending', label: 'Pending approval' },
  { value: 'Approved', label: 'Approved (ready to pay)' },
  { value: 'Paid', label: 'Paid' },
] as const;
export type PaymentStatusFilter = (typeof PAYMENT_STATUS_FILTERS)[number]['value'];
export const paymentStatusFilterLabel = (value: string): string => PAYMENT_STATUS_FILTERS.find((f) => f.value === value)?.label ?? value;

/** An advance is paid once its slip is logged. */
export const isAdvancePaid = (advance: Pick<AdvancePaymentRecord, 'status'>): boolean => advance.status === 'Paid';

/** What a row shows under Bill Amount, Paid and Balance O/S. An advance has no bill: it is paid, or still to pay. */
export function ledgerRowAmounts(row: LedgerRow): { bill?: number; paid: number; balance: number } {
  if (row.kind === 'bill') {
    return { bill: row.payment.bill_amount, paid: row.payment.amount_paid || 0, balance: outstandingAmountOf(row.payment) };
  }
  const paid = isAdvancePaid(row.advance);
  return { paid: paid ? row.advance.amount : 0, balance: paid ? 0 : row.advance.amount };
}

export interface LedgerTotals {
  rows: number;
  bills: number;
  bill: number;
  paid: number;
  balance: number;
  /** The part of the balance that is approved advances still to pay, not bills. */
  advancesToPay: number;
}

/**
 * The Total row under the Payments list: the sums of its columns, to the paisa. The tile's "matches your filters",
 * the CSV and the PDF use this too, so all four agree with the rows (Changes.pdf 6.3).
 */
export function ledgerTotals(rows: LedgerRow[]): LedgerTotals {
  const amounts = rows.map(ledgerRowAmounts);
  return {
    rows: rows.length,
    bills: rows.filter((r) => r.kind === 'bill').length,
    bill: sumMoney(amounts.map((a) => a.bill)),
    paid: sumMoney(amounts.map((a) => a.paid)),
    balance: sumMoney(amounts.map((a) => a.balance)),
    advancesToPay: sumMoney(rows.map((r, i) => (r.kind === 'advance' ? amounts[i].balance : 0))),
  };
}
