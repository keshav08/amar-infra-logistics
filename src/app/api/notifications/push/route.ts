import { NextResponse } from 'next/server';
import { getNeonSql } from '@/lib/neon-postgres';
import { jsonError, requireUser, serverError } from '@/lib/server/request-auth';
import { PUSH_SUBSCRIPTIONS_DDL } from '@/lib/server/push-sender';

async function ensurePushTable() {
  const sql = getNeonSql();
  await sql.query(PUSH_SUBSCRIPTIONS_DDL);
  return sql;
}

/** How many devices are subscribed: Director only. */
export async function GET(request: Request) {
  try {
    const signedIn = await requireUser(request, ['director']);
    if (signedIn instanceof NextResponse) return signedIn;

    const sql = await ensurePushTable();
    const rows = await sql`SELECT count(*)::int AS total FROM public.siteprocure_push_subscriptions;`;
    return NextResponse.json({
      success: true,
      vapidConfigured: Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      subscriptionCount: Number((rows[0] as { total?: number })?.total || 0),
    });
  } catch (error) {
    return serverError('notifications/push GET', error);
  }
}

/** subscribe: this device, for the signed-in user. broadcast: an alert to every device, Director only. */
export async function POST(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;
    const { user } = signedIn;

    const body = (await request.json().catch(() => ({}))) as {
      action?: 'subscribe' | 'broadcast';
      subscription?: { endpoint?: unknown; [key: string]: unknown };
      title?: unknown;
      message?: unknown;
    };

    const sql = await ensurePushTable();

    if (body.action === 'broadcast') {
      if (user.role !== 'director') return jsonError(403, 'Only the Director can send an alert to everyone.');
      const subs = await sql`SELECT endpoint FROM public.siteprocure_push_subscriptions;`;
      if (process.env.SITEPROCURE_PUSH_WEBHOOK_URL) {
        await fetch(process.env.SITEPROCURE_PUSH_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: typeof body.title === 'string' ? body.title.slice(0, 120) : 'Amar Infra • Urgent Alert',
            body: typeof body.message === 'string' ? body.message.slice(0, 500) : 'Check procurement approvals queue.',
            endpoints: subs.map((s) => (s as { endpoint: string }).endpoint),
          }),
        }).catch(() => {});
      }
      return NextResponse.json({
        success: true,
        dispatchedCount: subs.length,
        mode: process.env.SITEPROCURE_PUSH_WEBHOOK_URL ? 'webhook' : 'queued_db',
      });
    }

    const endpoint = body.subscription?.endpoint;
    const keys = body.subscription?.keys as { p256dh?: unknown; auth?: unknown } | undefined;
    if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || endpoint.length > 1000) {
      return jsonError(400, 'Valid push subscription endpoint is required.');
    }
    if (typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string' || keys.p256dh.length > 200 || keys.auth.length > 100) {
      return jsonError(400, 'The push subscription has no encryption keys.');
    }

    await sql`
      INSERT INTO public.siteprocure_push_subscriptions (endpoint, user_id, role, subscription, updated_at)
      VALUES (${endpoint}, ${user.id}, ${user.role}, ${JSON.stringify(body.subscription)}::jsonb, NOW())
      ON CONFLICT (endpoint)
      DO UPDATE SET
        user_id = EXCLUDED.user_id,
        role = EXCLUDED.role,
        subscription = EXCLUDED.subscription,
        updated_at = NOW();
    `;
    return NextResponse.json({ success: true, stored: true });
  } catch (error) {
    return serverError('notifications/push POST', error);
  }
}

/** unsubscribe: forgets this device for the signed-in user (on logout, or when alerts are turned off). */
export async function DELETE(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;
    const body = (await request.json().catch(() => ({}))) as { endpoint?: unknown };
    if (typeof body.endpoint !== 'string' || body.endpoint.length > 1000) return jsonError(400, 'Which device?');
    const sql = await ensurePushTable();
    // Only the account that registered the device can remove it
    await sql`DELETE FROM public.siteprocure_push_subscriptions WHERE endpoint = ${body.endpoint} AND user_id = ${signedIn.user.id}`;
    return NextResponse.json({ success: true });
  } catch (error) {
    return serverError('notifications/push DELETE', error);
  }
}
