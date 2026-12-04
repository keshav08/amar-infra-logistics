import type { NotificationRecord, UserProfile } from '@/types';
import { shouldDeliverNotification } from './notification-routing';
import { notificationTab } from './notification-links';

/** The approved, active accounts a notification is for, except the person whose action sent it. */
export function pushRecipients(notification: NotificationRecord, users: UserProfile[], senderId: string): UserProfile[] {
  return users.filter(
    (u) =>
      u.id !== senderId &&
      (u.account_status || 'Approved') === 'Approved' &&
      !(u as { deleted_at?: string }).deleted_at &&
      shouldDeliverNotification(notification, u)
  );
}

export interface PushMessage {
  title: string;
  body: string;
  /** The screen to open when the alert is tapped. */
  url: string;
  /** One alert per notification: a repeat replaces it instead of stacking. */
  tag: string;
}

/** What the phone shows for a notification, opening the tab where this reader acts on it. */
export function pushMessageFor(notification: NotificationRecord, reader: Pick<UserProfile, 'role'>): PushMessage {
  return {
    title: notification.title.slice(0, 120),
    body: notification.message.slice(0, 300),
    url: `/?tab=${notificationTab(notification, reader.role)}`,
    tag: notification.id,
  };
}
