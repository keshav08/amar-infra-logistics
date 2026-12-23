import type { NotificationRecord, UserRole } from '@/types';

export interface Arrivals {
  /** Every notification the user has now; pass it back as `seen` next time. */
  seen: Set<string>;
  /** A payment for the Director to approve, opened as the approval pop-up instead of an alert. */
  paymentPopup: NotificationRecord | null;
  /** New notifications to show on screen as alerts (the pop-up's one excluded). */
  alerts: NotificationRecord[];
  /**
   * Payments for the Director to approve that are not on this phone yet. The notice can arrive before the payment
   * it names (a receipt recorded by a Site Engineer is rebuilt on the server), so the pop-up waits for it.
   */
  waitingForPayment: NotificationRecord[];
}

/**
 * A notice asking the Director to approve a payment task: the vendor's invoice was logged against it, or goods
 * arrived against an invoice logged before them. An invoice logged before any receipt names the invoice, not a
 * payment, and has no payment to approve yet.
 */
export function asksToApprovePayment(n: Pick<NotificationRecord, 'type' | 'entity_id'>): boolean {
  if (!n.entity_id) return false;
  return n.type === 'PAYMENT_DUE' || (n.type === 'INVOICE_LOGGED' && n.entity_id.startsWith('PAY-'));
}

/**
 * What to put on screen when the signed-in user's notifications change. `seen` is what they had before, or null on
 * the first look after sign-in, when the existing list is only shown on the bell and nothing is announced.
 * `announceSince` keeps older notifications quiet: a phone's first download brings in everything sent while the app
 * was closed, and those wait on the bell as unread instead of all popping up at once.
 */
export function arrivalsFor(
  seen: Set<string> | null,
  mine: NotificationRecord[],
  role: UserRole,
  paymentExists: (paymentId: string) => boolean,
  announceSince?: string,
  /** Whether a payment on this phone still waits for the Director: one approved already is not asked about again. */
  awaitsApproval: (paymentId: string) => boolean = () => true
): Arrivals {
  const now = new Set(mine.map((n) => n.id));
  if (!seen) return { seen: now, paymentPopup: null, alerts: [], waitingForPayment: [] };
  const fresh = mine.filter((n) => !seen.has(n.id) && (!announceSince || n.created_at >= announceSince));
  // The payment pop-up approves a payment, so it is only ever opened for the Director
  const asked = role === 'director' ? fresh.filter(asksToApprovePayment) : [];
  const settled = asked.filter((n) => paymentExists(n.entity_id!) && !awaitsApproval(n.entity_id!));
  const dues = asked.filter((n) => !settled.includes(n));
  const paymentPopup = dues.find((n) => paymentExists(n.entity_id!)) ?? null;
  const waitingForPayment = paymentPopup ? [] : dues.filter((n) => !paymentExists(n.entity_id!));
  return {
    seen: now,
    paymentPopup,
    alerts: fresh.filter((n) => n !== paymentPopup && !waitingForPayment.includes(n) && !settled.includes(n)),
    waitingForPayment,
  };
}
