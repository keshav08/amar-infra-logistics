import type { AdvancePaymentRecord, PaymentRecord } from '@/types';
import { isAdvanceOpen } from './finance';
import { subtractMoney, sumMoney } from './amounts';

/**
 * The advance on a bill as the invoice screen shows it (client 11 Dec, item 1): the advance the ticked deliveries
 * carry comes off the invoice, with the advance's number, so the purchase team sees what is owed before saving.
 */
export interface BillAdvance {
  /** The paid advance this bill takes off: what the ticked deliveries carry, no more than a part bill bills. */
  advance: number;
  /** The paid advances on the PO, by number (ADV-2026-003). */
  advanceIds: string[];
  /** An advance recorded as to be paid, or still waiting for the Director: logging the bill closes it (A2). */
  unpaid: AdvancePaymentRecord[];
}

export function billAdvance(
  ticked: Pick<PaymentRecord, 'advance_adjusted'>[],
  advancesOnPO: AdvancePaymentRecord[],
  bill: { partBill: boolean; billedValue: number }
): BillAdvance {
  const carried = sumMoney(ticked.map((d) => d.advance_adjusted));
  return {
    // A part bill keeps as much of the advance as it can take; the rest stays with the goods not billed yet
    advance: bill.partBill ? Math.min(carried, Math.max(0, bill.billedValue)) : carried,
    advanceIds: advancesOnPO.filter((a) => a.status === 'Paid').map((a) => a.id),
    unpaid: advancesOnPO.filter(isAdvanceOpen),
  };
}

/**
 * What the bill leaves owed once the advance and any returned goods it still bills come off. An advance bigger than
 * the bill leaves nothing owed, and the vendor owes the rest back.
 */
export function billNetPayable(input: { amount: number; advance: number; returnedInInvoice?: number }): { net: number; owesBack: number } {
  const left = subtractMoney(input.amount, sumMoney([input.advance, input.returnedInInvoice]));
  return left >= 0 ? { net: left, owesBack: 0 } : { net: 0, owesBack: -left };
}
