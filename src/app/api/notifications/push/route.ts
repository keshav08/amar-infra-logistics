import { NextResponse } from 'next/server';
import { getNeonSql } from '@/lib/neon-postgres';
import { getSessionFromRequest, isStrictAuthEnabled } from '@/lib/server-auth';

const PUSH_SUB_DDL = `
CREATE TABLE IF NOT EXISTS public.siteprocure_push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT,
  role TEXT,
  subscription JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
`;

async function ensurePushTable() {
  const sql = getNeonSql();
  await sql.query(PUSH_SUB_DDL);
  return sql;
}

export async function GET(request: Request) {
  try {
    const { present, session } = getSessionFromRequest(request);
    if ((present && !session) || (isStrictAuthEnabled() && !session)) {
      return NextResponse.json(
        { success: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const sql = await ensurePushTable();
    const rows = await sql`SELECT count(*)::int AS total FROM public.siteprocure_push_subscriptions;`;

    return NextResponse.json({
      success: true,
      vapidConfigured: Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
      subscriptionCount: Number((rows[0] as { total?: number })?.total || 0),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const { present, session } = getSessionFromRequest(request);
    if ((present && !session) || (isStrictAuthEnabled() && !session)) {
      return NextResponse.json(
        { success: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await request.json()) as {
      action?: 'subscribe' | 'broadcast';
      subscription?: { endpoint?: string; [key: string]: unknown };
      title?: string;
      message?: string;
    };

    const sql = await ensurePushTable();

    if (body.action === 'broadcast') {
      const subs = await sql`SELECT endpoint FROM public.siteprocure_push_subscriptions;`;
      if (process.env.SITEPROCURE_PUSH_WEBHOOK_URL) {
        await fetch(process.env.SITEPROCURE_PUSH_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: body.title || 'Amar Infra • Urgent Alert',
            body: body.message || 'Check procurement approvals queue.',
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
    if (!endpoint) {
      return NextResponse.json(
        { success: false, error: 'Valid push subscription endpoint is required.' },
        { status: 400 }
      );
    }

    await sql`
      INSERT INTO public.siteprocure_push_subscriptions (endpoint, user_id, role, subscription, updated_at)
      VALUES (${endpoint}, ${session?.userId || 'anonymous'}, ${session?.role || 'director'}, ${JSON.stringify(body.subscription)}::jsonb, NOW())
      ON CONFLICT (endpoint)
      DO UPDATE SET
        user_id = EXCLUDED.user_id,
        role = EXCLUDED.role,
        subscription = EXCLUDED.subscription,
        updated_at = NOW();
    `;

    return NextResponse.json({ success: true, stored: true });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

