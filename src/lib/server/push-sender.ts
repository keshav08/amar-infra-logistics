import webpush from 'web-push';
import { getNeonSql } from '@/lib/neon-postgres';
import { pushMessageFor, pushRecipients } from '@/lib/push-message';
import type { NotificationRecord, UserProfile } from '@/types';

const USERS_COLLECTION = 'siteprocure_users';

export const PUSH_SUBSCRIPTIONS_DDL = `
CREATE TABLE IF NOT EXISTS public.siteprocure_push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT,
  role TEXT,
  subscription JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
`;

/** The keys that sign pushes; without them nothing is sent (local development, tests). */
function vapid() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { subject: process.env.VAPID_SUBJECT || 'https://siteprocure--amar-infra-ltd.asia-southeast1.hosted.app', publicKey, privateKey };
}

export interface PushOutcome {
  sent: number;
  failed: number;
  removed: number;
}

interface StoredSubscription {
  endpoint: string;
  user_id: string;
  subscription: webpush.PushSubscription;
}

/**
 * Sends a push alert for each new notification to every device of the people it is for. Never throws: a failed push
 * must not fail the save that created the notification. Devices the push service reports as gone are forgotten.
 */
export async function sendPushForNotifications(notifications: NotificationRecord[], senderId: string): Promise<PushOutcome> {
  const outcome: PushOutcome = { sent: 0, failed: 0, removed: 0 };
  const keys = vapid();
  if (!keys || notifications.length === 0) return outcome;
  try {
    const sql = getNeonSql();
    await sql.query(PUSH_SUBSCRIPTIONS_DDL);
    const users = ((await sql`
      SELECT payload FROM public.siteprocure_entities WHERE collection = ${USERS_COLLECTION}
    `) as Array<{ payload: UserProfile }>).map((r) => r.payload);

    const deliveries = notifications.flatMap((n) => pushRecipients(n, users, senderId).map((u) => ({ n, u })));
    const userIds = [...new Set(deliveries.map((d) => d.u.id))];
    if (userIds.length === 0) return outcome;
    const subs = (await sql`
      SELECT endpoint, user_id, subscription FROM public.siteprocure_push_subscriptions WHERE user_id = ANY(${userIds})
    `) as StoredSubscription[];

    const gone = new Set<string>();
    await Promise.allSettled(
      deliveries.flatMap(({ n, u }) =>
        subs
          .filter((s) => s.user_id === u.id)
          .map(async (s) => {
            try {
              await webpush.sendNotification(s.subscription, JSON.stringify(pushMessageFor(n, u)), {
                vapidDetails: keys,
                TTL: 24 * 60 * 60,
                urgency: 'high',
                topic: n.id.replace(/[^A-Za-z0-9_-]/g, '').slice(-32),
                timeout: 5000,
              });
              outcome.sent++;
            } catch (error) {
              const status = (error as { statusCode?: number }).statusCode;
              if (status === 404 || status === 410) gone.add(s.endpoint);
              else {
                outcome.failed++;
                console.warn('[push] not delivered:', status ?? (error instanceof Error ? error.message : error));
              }
            }
          })
      )
    );
    if (gone.size > 0) {
      await sql`DELETE FROM public.siteprocure_push_subscriptions WHERE endpoint = ANY(${[...gone]})`;
      outcome.removed = gone.size;
    }
  } catch (error) {
    console.error('[push]', error instanceof Error ? error.message : error);
  }
  return outcome;
}
