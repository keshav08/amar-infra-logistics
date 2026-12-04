import type { NotificationRecord, UserRole } from '@/types';

export interface Arrivals {
  /** Every notification the user has now; pass it back as `seen` next time. */
  seen: Set<string>;
  /** A Payment Due for the Director, opened as the approval pop-up instead of an alert. */
  paymentPopup: NotificationRecord | null;
  /** New notifications to show on screen as alerts (the pop-up's one excluded). */
  alerts: NotificationRecord[];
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
  if (!seen) return { seen: now, paymentPopup: null, alerts: [] };
  const fresh = mine.filter((n) => !seen.has(n.id) && (!announceSince || n.created_at >= announceSince));
  // The payment pop-up approves a payment, so it is only ever opened for the Director
  const paymentPopup =
    role === 'director'
      ? (fresh.find((n) => n.type === 'PAYMENT_DUE' && n.entity_id && paymentExists(n.entity_id)) ?? null)
      : null;
  return { seen: now, paymentPopup, alerts: fresh.filter((n) => n !== paymentPopup) };
}
