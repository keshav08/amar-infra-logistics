import type { AdvancePaymentRecord, Challan, Invoice, PaymentRecord, PurchaseOrder, SiteRequirement, VendorMaster } from '@/types';
import { ageingDays, isAwaitingInvoice, outstandingAmountOf } from './finance';
import { dueSummary } from './payment-due';
import { isDirectBillPO } from './diesel-po';
import { leftToBill } from './direct-bill';
import { poDateOf } from './step-dates';
import { toLocalDateKey } from './utils';

/**
 * Work that is stuck, and the Director's morning summary (enhancement 2, 15 Dec). One list, worked out the same way
 * on the Director's home screen ("Today") and on the server for the daily alert, so the two always agree:
 * - approvals waiting more than a day (requirements, POs, bills, advances);
 * - approved requirements still waiting for a PO after 2 days;
 * - POs past their delivery date with goods still to come;
 * - bills overdue or due this week, by the parties' credit days;
 * - Head Office stock items at or below their minimum level;
 * - diesel POs, which take no GRN, issued 3 or more days ago and not billed in full (Karan's PDF of 24 Dec, point 5);
 * - POs whose goods came in 3 or more days ago with no vendor invoice uploaded yet (Karan, 8 Dec voice note).
 */

/** An approval waits "too long" after this many days. */
export const APPROVAL_WAIT_DAYS = 1;
/** An approved requirement with no PO is stuck after this many days. */
export const ORDER_WAIT_DAYS = 2;
/** Goods received with no vendor invoice uploaded are stuck after this many days. */
export const INVOICE_WAIT_DAYS = 3;

export interface StuckLine {
  /** Stable id, so a screen and a test can find it. */
  id:
    | 'requirements_to_approve'
    | 'pos_to_approve'
    | 'bills_to_approve'
    | 'advances_to_approve'
    | 'requirements_without_po'
    | 'late_deliveries'
    | 'bills_overdue'
    | 'bills_due_week'
    | 'stock_low'
    | 'invoices_not_uploaded'
    | 'diesel_not_invoiced';
  count: number;
  /** Rupees, where the line is about money. */
  amount?: number;
  /** Days the oldest one has waited, where it matters. */
  oldestDays?: number;
  /** The tab that shows them. */
  tab: 'requirements' | 'pos' | 'payments' | 'stock' | 'invoice';
  /** Who acts on it. */
  audience: 'director' | 'purchase';
}

export interface StuckWorkInputs {
  requirements: readonly SiteRequirement[];
  pos: readonly PurchaseOrder[];
  payments: readonly PaymentRecord[];
  challans?: readonly Pick<Challan, 'po_id' | 'po_ids' | 'status' | 'lines'>[];
  invoices?: readonly Invoice[];
  advances: readonly AdvancePaymentRecord[];
  vendors: readonly VendorMaster[];
  /** Whether an approved requirement still waits for a PO (the store's rule; T.D's served-from-stock counts). */
  awaitsOrder: (req: SiteRequirement) => boolean;
  /** How many Head Office stock items are at or below their minimum level. */
  lowStockCount?: number;
}

/** Today as India's day (YYYY-MM-DD), whatever the clock's time zone: the server runs in UTC. */
export function indiaDayKey(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function daysSince(when: string | undefined, today: string): number {
  if (!when) return 0;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(when) ? when : indiaDayKey(new Date(when));
  if (!from) return 0;
  return ageingDays(from, new Date(`${today}T12:00:00`));
}

function oldest(days: number[]): number | undefined {
  return days.length ? Math.max(...days) : undefined;
}

/** The stuck work, as lines with a count above 0, most urgent first. `today` is India's day (YYYY-MM-DD). */
export function stuckWork(data: StuckWorkInputs, today: string = indiaDayKey()): StuckLine[] {
  const lines: StuckLine[] = [];
  const add = (line: StuckLine) => {
    if (line.count > 0) lines.push(line);
  };

  const reqWaits = data.requirements
    .filter((r) => r.status === 'Submitted')
    .map((r) => daysSince(r.created_at, today))
    .filter((d) => d >= APPROVAL_WAIT_DAYS);
  add({ id: 'requirements_to_approve', count: reqWaits.length, oldestDays: oldest(reqWaits), tab: 'requirements', audience: 'director' });

  const poWaits = data.pos
    .filter((p) => p.status === 'Pending Approval')
    .map((p) => daysSince(p.created_at, today))
    .filter((d) => d >= APPROVAL_WAIT_DAYS);
  add({ id: 'pos_to_approve', count: poWaits.length, oldestDays: oldest(poWaits), tab: 'pos', audience: 'director' });

  const billsToApprove = data.payments.filter(
    (p) => p.status === 'Pending' && !isAwaitingInvoice(p) && outstandingAmountOf(p) > 0 && daysSince(p.bill_date || p.created_at, today) >= APPROVAL_WAIT_DAYS
  );
  add({
    id: 'bills_to_approve',
    count: billsToApprove.length,
    amount: round(billsToApprove.reduce((s, p) => s + outstandingAmountOf(p), 0)),
    oldestDays: oldest(billsToApprove.map((p) => daysSince(p.bill_date || p.created_at, today))),
    tab: 'payments',
    audience: 'director',
  });

  const advances = data.advances.filter((a) => a.status === 'Requested' && daysSince(a.requested_at || a.created_at, today) >= APPROVAL_WAIT_DAYS);
  add({
    id: 'advances_to_approve',
    count: advances.length,
    amount: round(advances.reduce((s, a) => s + (a.amount || 0), 0)),
    tab: 'pos',
    audience: 'director',
  });

  const due = dueSummary(data.payments, data.vendors, today);
  add({ id: 'bills_overdue', count: due.overdue.count, amount: due.overdue.amount, tab: 'payments', audience: 'director' });
  add({ id: 'bills_due_week', count: due.thisWeek.count, amount: due.thisWeek.amount, tab: 'payments', audience: 'director' });

  const noPO = data.requirements
    .filter((r) => r.status === 'Approved' && data.awaitsOrder(r))
    .map((r) => daysSince(r.approval_date || r.reviewed_at || r.updated_at, today))
    .filter((d) => d >= ORDER_WAIT_DAYS);
  add({ id: 'requirements_without_po', count: noPO.length, oldestDays: oldest(noPO), tab: 'requirements', audience: 'purchase' });

  const late = data.pos
    .filter((p) => !isDirectBillPO(p, data.challans ?? []) && (p.status === 'Issued' || p.status === 'Partially Received') && p.delivery_date && toLocalDateKey(p.delivery_date) < today)
    .map((p) => daysSince(p.delivery_date, today));
  add({ id: 'late_deliveries', count: late.length, oldestDays: oldest(late), tab: 'pos', audience: 'purchase' });

  // One per PO: its oldest delivery still waiting for the vendor's invoice
  const livePOs = new Set(data.pos.filter((p) => p.status !== 'Cancelled').map((p) => p.id));
  const invoiceWait = new Map<string, number>();
  for (const p of data.payments) {
    if (!livePOs.has(p.po_id) || !isAwaitingInvoice(p)) continue;
    const days = daysSince(p.created_at, today);
    if (days >= INVOICE_WAIT_DAYS) invoiceWait.set(p.po_id, Math.max(invoiceWait.get(p.po_id) ?? 0, days));
  }
  add({ id: 'invoices_not_uploaded', count: invoiceWait.size, oldestDays: oldest([...invoiceWait.values()]), tab: 'invoice', audience: 'purchase' });

  const dieselWait = data.pos
    .filter((p) => isDirectBillPO(p, data.challans ?? []) && leftToBill(p, data.invoices ?? []) > 0)
    .map((p) => daysSince(poDateOf(p), today))
    .filter((d) => d >= INVOICE_WAIT_DAYS);
  add({ id: 'diesel_not_invoiced', count: dieselWait.length, oldestDays: oldest(dieselWait), tab: 'invoice', audience: 'purchase' });

  add({ id: 'stock_low', count: data.lowStockCount ?? 0, tab: 'stock', audience: 'purchase' });

  return lines;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function rupees(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** One line in plain words, as the Today card and the daily alert show it. */
export function stuckLineText(line: StuckLine): string {
  const waited = line.oldestDays ? ` (oldest ${plural(line.oldestDays, 'day', 'days')})` : '';
  const money = line.amount ? `, ${rupees(line.amount)}` : '';
  switch (line.id) {
    case 'requirements_to_approve':
      return `${plural(line.count, 'requirement', 'requirements')} waiting for approval over a day${waited}`;
    case 'pos_to_approve':
      return `${plural(line.count, 'PO', 'POs')} waiting for approval over a day${waited}`;
    case 'bills_to_approve':
      return `${plural(line.count, 'bill', 'bills')} waiting for payment approval${money}${waited}`;
    case 'advances_to_approve':
      return `${plural(line.count, 'advance', 'advances')} waiting for approval${money}`;
    case 'bills_overdue':
      return `${plural(line.count, 'bill', 'bills')} overdue${money}`;
    case 'bills_due_week':
      return `${plural(line.count, 'bill', 'bills')} due in the next 7 days${money}`;
    case 'requirements_without_po':
      return `${plural(line.count, 'approved requirement', 'approved requirements')} with no PO after 2 days${waited}`;
    case 'late_deliveries':
      return `${plural(line.count, 'PO', 'POs')} past the delivery date${waited}`;
    case 'stock_low':
      return `${plural(line.count, 'stock item', 'stock items')} at or below the minimum level`;
    case 'invoices_not_uploaded':
      return `${plural(line.count, 'PO', 'POs')} with goods received ${INVOICE_WAIT_DAYS}+ days ago and no invoice uploaded${waited}`;
    case 'diesel_not_invoiced':
      return `${plural(line.count, 'diesel PO', 'diesel POs')} issued ${INVOICE_WAIT_DAYS}+ days ago and not fully invoiced${waited}`;
  }
}

/** The daily alert's text for one audience; empty when nothing is stuck for it. */
export function digestMessage(lines: readonly StuckLine[], audience: StuckLine['audience'] | 'all'): string {
  const mine = audience === 'all' ? lines : lines.filter((l) => l.audience === audience);
  return mine.map((l) => `• ${stuckLineText(l)}`).join('\n');
}
