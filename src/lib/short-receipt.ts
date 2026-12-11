import type { ShortReceiptChoice } from '@/types';
import { formatQty, subtractQty } from './amounts';

/**
 * A receipt short of what was due (client 11 Dec, item 10b). A shortfall is not always "still to come": the site says
 * which, line by line, and the receiving remark is then compulsory. The same rule holds on a receipt without a challan,
 * a challan receipt and a stock challan.
 */
export const SHORT_CHOICE_LABEL: Record<ShortReceiptChoice, string> = {
  more_to_come: 'More will come later',
  will_not_come: 'Short: will not come',
};

/** What the choice means, shown under it. */
export const SHORT_CHOICE_HINT: Record<ShortReceiptChoice, string> = {
  more_to_come: 'The rest stays open on the PO.',
  will_not_come: 'The line is complete at what arrived; the vendor is owed only for that.',
};

/** On a stock challan the shortfall is back in Head Office stock either way; the choice says if the requirement waits for it. */
export const STOCK_SHORT_CHOICE_HINT: Record<ShortReceiptChoice, string> = {
  more_to_come: 'The rest is back in Head Office stock and stays open on the requirement.',
  will_not_come: 'The rest is back in Head Office stock; the requirement line closes at what arrived.',
};

/** What a short line says once the site has chosen: "0.22 still to come later", "0.22 will not come", else "Short by 0.22". */
export function shortStatusText(short: number, choice?: ShortReceiptChoice): string {
  if (choice === 'more_to_come') return `${formatQty(short)} still to come later`;
  if (choice === 'will_not_come') return `${formatQty(short)} will not come`;
  return `Short by ${formatQty(short)}`;
}

export interface ReceiptLineCheck {
  itemName: string;
  unit?: string;
  /** What was due on this receipt: still to come on the PO, or sent on the challan. */
  due: number;
  arrived: number;
  choice?: ShortReceiptChoice;
}

/** How much a line arrived short of what was due, to 3 decimals, or 0. */
export function shortBy(due: number, arrived: number): number {
  const left = subtractQty(due, arrived);
  return left > 0 ? left : 0;
}

const unitText = (unit?: string) => (unit?.trim() ? ` ${unit.trim()}` : '');

/** What stops a short receipt being saved: a short line with no choice, or no remark. Null when it can be saved. */
export function shortReceiptProblem(lines: ReceiptLineCheck[], remark: string | undefined): string | null {
  const short = lines.filter((l) => shortBy(l.due, l.arrived) > 0);
  const unanswered = short.find((l) => !l.choice);
  if (unanswered) {
    return `${unanswered.itemName}: ${formatQty(shortBy(unanswered.due, unanswered.arrived))}${unitText(unanswered.unit)} short. Choose "${SHORT_CHOICE_LABEL.more_to_come}" or "${SHORT_CHOICE_LABEL.will_not_come}".`;
  }
  if (short.length > 0 && !(remark ?? '').trim()) return 'Enter the receiving remark: what arrived short, and why.';
  return null;
}

/** One short line for the notice: "Cement: due 125 Bags, arrived 124.78, short 0.22 (Short: will not come)". */
export function shortLineText(line: ReceiptLineCheck): string {
  const short = shortBy(line.due, line.arrived);
  const choice = line.choice ? ` (${SHORT_CHOICE_LABEL[line.choice]})` : '';
  return `${line.itemName}: due ${formatQty(line.due)}${unitText(line.unit)}, arrived ${formatQty(line.arrived)}, short ${formatQty(short)}${choice}`;
}
