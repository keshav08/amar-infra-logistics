import type { AppSettings, Challan, GoodsReceiptNote, PaymentRecord, PurchaseOrder, SiteRequirement, UserProfile, UserRole } from '@/types';
import { formatDate, toLocalDateKey, todayDateKey } from './utils';
import { requirementDateOf } from './requirement-date';
import { hasFullRights } from './transport-dept';

/**
 * The dates of a purchase's steps as they happened (QA 1112, K1). With past dates on in Settings, the Director enters
 * old purchases with their real dates: the approval, the PO, the receipt and the payment each get a date box, today
 * by default, never after today and never before the step before it. Everyone else's steps are dated today.
 */

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (iso: string | undefined) => (iso ? toLocalDateKey(iso) : '');

/** Whether this person dates steps before today: the Director (or a purchase account with full rights), with past dates on. */
export function mayBackDate(
  who: UserRole | (Pick<UserProfile, 'role'> & Partial<Pick<UserProfile, 'full_rights' | 'account_status' | 'deleted_at'>>) | undefined | null,
  settings: Pick<AppSettings, 'allow_past_requirement_dates'>
): boolean {
  if (!settings.allow_past_requirement_dates || !who) return false;
  const account = typeof who === 'string' ? { role: who } : who;
  // The Director, and a purchase account the Director gave full rights (client 15 Dec, item 10)
  return account.role === 'director' || hasFullRights(account);
}

/** The day a requirement was approved: as dated, or for older records the day it was reviewed. */
export function approvalDateOf(req: Pick<SiteRequirement, 'approval_date' | 'reviewed_at'>): string {
  return req.approval_date || dayOf(req.reviewed_at);
}

/** A PO's date: as dated, or for older POs the day it was created. */
export function poDateOf(po: Pick<PurchaseOrder, 'po_date' | 'created_at'>): string {
  return po.po_date || dayOf(po.created_at);
}

/**
 * An expected delivery date before the PO's own date (client 11 Dec, item 9), or null. Checked on a new PO and when
 * Edit PO changes the date; a date already saved on an older PO is left as it is.
 */
export function deliveryDateProblem(deliveryDate: string | undefined, poDate: string): string | null {
  if (!deliveryDate || !poDate) return null;
  return deliveryDate.slice(0, 10) < poDate ? `Pick an expected delivery date on or after the PO date (${formatDate(poDate)}).` : null;
}

/** The day goods were received: as dated, or for older receipts the day the receipt was recorded. */
export function receivedDateOf(grn: Pick<GoodsReceiptNote, 'received_date' | 'created_at'>): string {
  return grn.received_date || dayOf(grn.created_at);
}

/**
 * When goods were received, for ageing and sorting: the time the receipt was recorded, or for a receipt the Director
 * dated on an earlier day, that day.
 */
export function receivedAtOf(grn: Pick<GoodsReceiptNote, 'received_date' | 'created_at'>): string {
  return grn.received_date && grn.received_date !== dayOf(grn.created_at) ? grn.received_date : grn.created_at;
}

/** A challan's date: as typed on it, else the day it was made. */
export function challanDateOf(challan: Partial<Pick<Challan, 'challan_date' | 'date'>> & { created_at?: string }): string {
  return challan.challan_date || dayOf(challan.date) || dayOf(challan.created_at);
}

/** The step a date may not come before: its day and what it is called. */
export interface StepBefore {
  date: string;
  label: string;
}

/** The later of two steps before, so a step comes after both. */
function laterOf(...steps: (StepBefore | undefined)[]): StepBefore | undefined {
  return steps.filter((s): s is StepBefore => Boolean(s?.date)).reduce<StepBefore | undefined>((a, b) => (!a || b.date > a.date ? b : a), undefined);
}

/** An approval comes after the requirement's date. */
export function stepBeforeApproval(req: Pick<SiteRequirement, 'requirement_date' | 'created_at'>): StepBefore {
  return { date: requirementDateOf(req), label: 'requirement date' };
}

/** A PO comes after its requirement's approval (or, with none recorded, the requirement's date). */
export function stepBeforePO(req: Pick<SiteRequirement, 'requirement_date' | 'created_at' | 'approval_date' | 'reviewed_at' | 'status'> | undefined): StepBefore | undefined {
  if (!req) return undefined;
  const approved = req.status !== 'Submitted' && req.status !== 'Query' && req.status !== 'Rejected' ? approvalDateOf(req) : '';
  return approved ? { date: approved, label: 'approval date' } : stepBeforeApproval(req);
}

/** A receipt comes after its PO and the challan the goods came on. */
export function stepBeforeReceipt(
  po: Pick<PurchaseOrder, 'po_date' | 'created_at'> | undefined,
  challan?: Partial<Pick<Challan, 'challan_date' | 'date'>> & { created_at?: string }
): StepBefore | undefined {
  return laterOf(po ? { date: poDateOf(po), label: 'PO date' } : undefined, challan ? { date: challanDateOf(challan), label: 'challan date' } : undefined);
}

/** A payment comes after its invoice, else after the goods it pays for were received, else after its PO. */
export function stepBeforePayment(
  payment: Pick<PaymentRecord, 'grn_ids'> & Partial<Pick<PaymentRecord, 'bill_date' | 'bill_amount'>>,
  grns: Pick<GoodsReceiptNote, 'id' | 'received_date' | 'created_at'>[],
  po: Pick<PurchaseOrder, 'po_date' | 'created_at'> | undefined
): StepBefore | undefined {
  if ((payment.bill_amount || 0) > 0 && payment.bill_date) return { date: payment.bill_date, label: 'invoice date' };
  const received = grns.filter((g) => (payment.grn_ids ?? []).includes(g.id)).map(receivedDateOf).filter(Boolean).sort();
  if (received.length > 0) return { date: received[received.length - 1], label: 'received date' };
  return po ? { date: poDateOf(po), label: 'PO date' } : undefined;
}

/** The days a step's date box offers: from the step before it (when there is one) to today. */
export function stepDateWindow(before: StepBefore | undefined, today: string = todayDateKey()): { min?: string; max: string } {
  return { min: before?.date && before.date <= today ? before.date : undefined, max: today };
}

/**
 * Why `date` cannot be a step's date, or null when it can. `label` names the step ("approval date"); `before` is the
 * step it may not come before; `backDating` is whether this person may date it before today.
 */
export function stepDateProblem(
  date: string | undefined,
  label: string,
  { backDating, before, today = todayDateKey() }: { backDating: boolean; before?: StepBefore; today?: string }
): string | null {
  if (!date || !DATE_KEY.test(date)) return `Pick the ${label}.`;
  if (date > today) return `The ${label} cannot be after today.`;
  if (date < today && !backDating) return `Only the Director dates this before today, with past dates on in Settings.`;
  if (before?.date && date < before.date) return `The ${label} cannot be before the ${before.label} (${formatDate(before.date)}).`;
  return null;
}

/** The first day of the month `dateKey` falls in. */
function monthStart(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`;
}

/**
 * A PO's own date (Karan, 21 Dec: "PO में भी ऑप्शन दे कि PO कब बना"): like the requirement date, whoever makes the PO
 * dates it any day of the current month up to today; the Director with past dates on, any day. Never before the
 * requirement's date: the approval is often recorded later than the paper PO was made, so it does not bound it.
 */
export function stepBeforePODate(req: Pick<SiteRequirement, 'requirement_date' | 'created_at'> | undefined): StepBefore | undefined {
  return req ? stepBeforeApproval(req) : undefined;
}

/** The days a PO may be dated: see stepBeforePODate. `min` is undefined when any past day is allowed. */
export function poDateWindow(backDating: boolean, before: StepBefore | undefined, today: string = todayDateKey()): { min?: string; max: string } {
  const floor = backDating ? undefined : monthStart(today);
  const after = before?.date && before.date <= today ? before.date : undefined;
  const min = floor && after ? (floor > after ? floor : after) : floor ?? after;
  return { min, max: today };
}

/** Why `date` cannot be a PO's date, or null when it can. */
export function poDateProblem(
  date: string | undefined,
  { backDating, before, today = todayDateKey() }: { backDating: boolean; before?: StepBefore; today?: string }
): string | null {
  if (!date || !DATE_KEY.test(date)) return 'Pick the PO date.';
  if (date > today) return 'The PO date cannot be after today.';
  if (!backDating && date < monthStart(today)) {
    return 'A PO can be dated only in the current month. The Director can allow earlier dates in Settings.';
  }
  if (before?.date && date < before.date) return `The PO date cannot be before the ${before.label} (${formatDate(before.date)}).`;
  return null;
}
