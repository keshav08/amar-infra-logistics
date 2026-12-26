import type { PaymentMode } from '@/types';
import { todayDateKey } from './utils';
import { referenceMissing } from './payment-reference';

/**
 * An advance recorded once (client 11 Dec, item 1): at the PO, or with "Record advance" in Payments or on the PO.
 * Whoever records it names the Director who approved it and says whether it is paid already (mode, bank reference,
 * the day it went, a slip if there is one) or still to be paid.
 */
export interface AdvanceRecordInput {
  amount?: number;
  percent?: number;
  /** The Director who approved it: a key from getDirectorChoices (an account id, or "name:" and a listed name). */
  directorKey: string;
  paid: boolean;
  mode?: PaymentMode;
  utr?: string;
  /** YYYY-MM-DD. */
  datePaid?: string;
  proofUrl?: string;
  notes?: string;
}

export const ADVANCE_PAYMENT_MODES: PaymentMode[] = ['NEFT/RTGS', 'UPI', 'Cheque', 'Cash'];

/** What stops an advance being recorded, past its amount: the Director, and for a paid one the mode, reference and day. */
export function advanceDetailsProblem(
  input: Pick<AdvanceRecordInput, 'directorKey' | 'paid' | 'mode' | 'utr' | 'datePaid'>,
  today: string = todayDateKey()
): string | null {
  if (!input.directorKey) return 'Pick the Director who approved the advance.';
  if (!input.paid) return null;
  if (!input.mode) return 'Pick how the advance was paid.';
  if (!input.utr?.trim()) return referenceMissing(input.mode, 'advance');
  return paidOnProblem(input.datePaid, today);
}

/** The day an advance was paid: required, today or earlier (item 1, A3: whoever records it may give an earlier day). */
export function paidOnProblem(datePaid: string | undefined, today: string = todayDateKey()): string | null {
  if (!datePaid) return 'Enter the date the advance was paid.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePaid)) return 'Enter the date the advance was paid as DD/MM/YYYY.';
  if (datePaid > today) return 'The date paid cannot be after today.';
  return null;
}

/** The advance's details as typed on a form: nothing is chosen for the person (client 11 Dec, item 5). */
export interface AdvanceDetails {
  directorKey: string;
  paidState: '' | 'paid' | 'to_pay';
  mode: PaymentMode | '';
  utr: string;
  datePaid: string;
  proofUrl: string;
}

export const EMPTY_ADVANCE_DETAILS: AdvanceDetails = { directorKey: '', paidState: '', mode: '', utr: '', datePaid: '', proofUrl: '' };

/** What stops the typed details being recorded, or null. */
export function advanceFormProblem(details: AdvanceDetails, today: string = todayDateKey()): string | null {
  if (!details.directorKey) return 'Pick the Director who approved the advance.';
  if (!details.paidState) return 'Say whether the advance is paid already or to be paid.';
  return advanceDetailsProblem(advanceDetailsInput(details), today);
}

/** The typed details as recordPOAdvance takes them. */
export function advanceDetailsInput(details: AdvanceDetails): Omit<AdvanceRecordInput, 'amount' | 'percent' | 'notes'> {
  const paid = details.paidState === 'paid';
  return {
    directorKey: details.directorKey,
    paid,
    ...(paid
      ? {
          ...(details.mode ? { mode: details.mode } : {}),
          utr: details.utr,
          datePaid: details.datePaid,
          ...(details.proofUrl ? { proofUrl: details.proofUrl } : {}),
        }
      : {}),
  };
}
