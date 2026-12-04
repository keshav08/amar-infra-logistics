import type { NotificationRecord, UserRole } from '@/types';

export interface Arrivals {
  /** Every notification the user has now; pass it back as `seen` next time. */
  seen: Set<string>;
  /** A Payment Due for the Director, opened as the approval pop-up instead of an alert. */
  paymentPopup: NotificationRecord | null;
  /** New notifications to show on screen as alerts (the pop-up's one excluded). */
  alerts: NotificationRecord[];
  /**
   * Payment Dues for the Director whose payment is not on this phone yet. A receipt recorded by a Site Engineer
   * sends the notice before the server's copy of the payment arrives, so the pop-up waits for it.
   */
  waitingForPayment: NotificationRecord[];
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
  announceSince?: string
): Arrivals {
  const now = new Set(mine.map((n) => n.id));
  if (!seen) return { seen: now, paymentPopup: null, alerts: [], waitingForPayment: [] };
  const fresh = mine.filter((n) => !seen.has(n.id) && (!announceSince || n.created_at >= announceSince));
  // The payment pop-up approves a payment, so it is only ever opened for the Director
  const dues = role === 'director' ? fresh.filter((n) => n.type === 'PAYMENT_DUE' && n.entity_id) : [];
  const paymentPopup = dues.find((n) => paymentExists(n.entity_id!)) ?? null;
  const waitingForPayment = paymentPopup ? [] : dues.filter((n) => !paymentExists(n.entity_id!));
  return {
    seen: now,
    paymentPopup,
    alerts: fresh.filter((n) => n !== paymentPopup && !waitingForPayment.includes(n)),
    waitingForPayment,
  };
}
