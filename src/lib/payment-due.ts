import type { PaymentRecord, VendorMaster } from '@/types';
import { isAwaitingInvoice, outstandingAmountOf } from './finance';
import { toLocalDateKey } from './utils';

/**
 * Payment due dates from each party's credit days (enhancement 3, 15 Dec). A party's credit days are the days it gives
 * to pay after its bill: the bill is due on its bill date plus those days. A party with no credit days set has no due
 * date, and its bills show only their age, as before.
 */

/** How many days ahead "due this week" looks. */
export const DUE_SOON_DAYS = 7;

/** The most credit days a party can be given. */
export const MAX_CREDIT_DAYS = 365;

type Party = Pick<VendorMaster, 'id' | 'name'> & Partial<Pick<VendorMaster, 'credit_days'>>;
type Bill = Pick<PaymentRecord, 'vendor_id' | 'vendor_name' | 'created_at' | 'status' | 'amount_to_pay' | 'amount_paid'> &
  Partial<Pick<PaymentRecord, 'bill_date' | 'bill_amount' | 'balance_outstanding' | 'chain_deleted'>>;

/** The party a bill is with: by id, else by name (bills saved before parties had ids). */
export function partyOf<V extends Party>(bill: Pick<PaymentRecord, 'vendor_id' | 'vendor_name'>, parties: readonly V[]): V | undefined {
  const name = (bill.vendor_name ?? '').trim().toLowerCase();
  return parties.find((v) => v.id === bill.vendor_id) ?? parties.find((v) => v.name.trim().toLowerCase() === name);
}

/** A typed number of credit days, checked: a whole number from 0 to 365, or empty to take it off. */
export function creditDaysProblem(days: number | undefined): string | null {
  if (days === undefined) return null;
  if (!Number.isInteger(days) || days < 0) return 'Credit days must be a whole number of days, 0 or more.';
  if (days > MAX_CREDIT_DAYS) return `Credit days cannot be more than ${MAX_CREDIT_DAYS}.`;
  return null;
}

function addDays(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function dayDiff(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}

/** The day a bill is due (YYYY-MM-DD): its bill date plus the party's credit days. None without a bill or credit days. */
export function dueDateOf(bill: Bill, parties: readonly Party[]): string | undefined {
  if (isAwaitingInvoice(bill)) return undefined;
  const days = partyOf(bill, parties)?.credit_days;
  if (days === undefined || days === null || !(days >= 0)) return undefined;
  const from = toLocalDateKey(bill.bill_date || bill.created_at);
  if (!from) return undefined;
  return addDays(from, days);
}

export type DueState = 'overdue' | 'today' | 'soon' | 'later';

export interface DueInfo {
  dueDate: string;
  /** Days until due (negative: days overdue). */
  days: number;
  state: DueState;
  amount: number;
}

/** Where an unpaid bill stands against its due date; none when it is paid, unbilled or its party has no credit days. */
/** `now` may be the day itself (YYYY-MM-DD), as the server gives India's day. */
export function dueInfo(bill: Bill, parties: readonly Party[], now: Date | string = new Date()): DueInfo | undefined {
  const amount = outstandingAmountOf(bill);
  if (!(amount > 0)) return undefined;
  const dueDate = dueDateOf(bill, parties);
  if (!dueDate) return undefined;
  const today = typeof now === 'string' ? now : toLocalDateKey(now.toISOString());
  const days = dayDiff(today, dueDate);
  const state: DueState = days < 0 ? 'overdue' : days === 0 ? 'today' : days <= DUE_SOON_DAYS ? 'soon' : 'later';
  return { dueDate, days, state, amount };
}

/** Due within the week, overdue included: the "Due this week" list. */
export function isDueThisWeek(info: DueInfo | undefined): boolean {
  return !!info && info.state !== 'later';
}

/** The short label on a bill: "Overdue 5 days", "Due today", "Due in 3 days", "Due 12 Jan". */
export function dueLabel(info: DueInfo): string {
  if (info.state === 'overdue') return `Overdue ${-info.days} day${info.days === -1 ? '' : 's'}`;
  if (info.state === 'today') return 'Due today';
  if (info.state === 'soon') return `Due in ${info.days} day${info.days === 1 ? '' : 's'}`;
  const [y, m, d] = info.dueDate.split('-').map(Number);
  return `Due ${new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
}

export interface DueSummary {
  overdue: { count: number; amount: number };
  thisWeek: { count: number; amount: number };
}

/** The bills overdue, and the bills due in the next 7 days (not yet overdue), with their amounts. */
export function dueSummary(bills: readonly Bill[], parties: readonly Party[], now: Date | string = new Date()): DueSummary {
  const out: DueSummary = { overdue: { count: 0, amount: 0 }, thisWeek: { count: 0, amount: 0 } };
  for (const bill of bills) {
    const info = dueInfo(bill, parties, now);
    if (!info || info.state === 'later') continue;
    const bucket = info.state === 'overdue' ? out.overdue : out.thisWeek;
    bucket.count++;
    bucket.amount = Math.round((bucket.amount + info.amount) * 100) / 100;
  }
  return out;
}
