import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { DEMO_USERS } from '@/lib/seed-data';
import { getNeonSql } from '@/lib/neon-postgres';
import type { UserProfile, UserRole } from '@/types';
import {
  SESSION_COOKIE_NAME,
  OTP_CHALLENGE_COOKIE,
  signSessionToken,
  signOtpChallenge,
  verifyOtpChallenge,
  parseCookieHeader,
  isStrictAuthEnabled,
  getSessionFromRequest,
} from '@/lib/server-auth';

const USERS_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS public.siteprocure_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  role TEXT NOT NULL,
  site_id TEXT,
  site_name TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
`;

async function resolveDirectoryUser(
  phone: string,
  role?: string,
  name?: string
): Promise<UserProfile> {
  const cleanDigits = phone.replace(/[^0-9]/g, '').slice(-10);
  try {
    const sql = getNeonSql();
    await sql.query(USERS_TABLE_DDL);
    const existingCount = await sql`SELECT count(*)::int AS total FROM public.siteprocure_users;`;
    if (Number((existingCount[0] as { total?: number })?.total || 0) === 0) {
      for (const u of DEMO_USERS) {
        await sql`
          INSERT INTO public.siteprocure_users (id, name, phone, role, site_id, site_name)
          VALUES (${u.id}, ${u.name}, ${u.phone}, ${u.role}, ${u.site_id || null}, ${u.site_name || null})
          ON CONFLICT (id) DO NOTHING;
        `;
      }
    }
    const rows = (await sql`
      SELECT id, name, phone, role, site_id, site_name
      FROM public.siteprocure_users
      WHERE active = true
    `) as Array<{
      id: string;
      name: string;
      phone: string;
      role: UserRole;
      site_id: string | null;
      site_name: string | null;
    }>;

    const matched =
      rows.find(
        (u) =>
          cleanDigits &&
          u.phone.replace(/[^0-9]/g, '').endsWith(cleanDigits) &&
          (!role || u.role === role)
      ) ||
      rows.find((u) => cleanDigits && u.phone.replace(/[^0-9]/g, '').endsWith(cleanDigits));

    if (matched) {
      return {
        id: matched.id,
        name: matched.name,
        phone: matched.phone,
        role: matched.role,
        site_id: matched.site_id || undefined,
        site_name: matched.site_name || undefined,
      };
    }

    // Also check dynamically registered & approved users synced in siteprocure_entities
    const entityRows = (await sql`
      SELECT payload
      FROM public.siteprocure_entities
      WHERE collection = 'siteprocure_users'
    `) as Array<{ payload: UserProfile }>;

    const entityMatched = entityRows
      .map((r) => r.payload)
      .find(
        (u) =>
          u &&
          (u.account_status || 'Approved') === 'Approved' &&
          cleanDigits &&
          (u.phone || '').replace(/[^0-9]/g, '').endsWith(cleanDigits) &&
          (!role || u.role === role)
      );

    if (entityMatched) {
      return {
        id: entityMatched.id,
        name: name?.trim() || entityMatched.name,
        phone: entityMatched.phone,
        role: entityMatched.role,
        site_id: entityMatched.site_id || undefined,
        site_name: entityMatched.site_name || undefined,
      };
    }
  } catch {
    // Graceful fallback when database is offline in local sandbox tests
  }

  const demoMatch = DEMO_USERS.find(
    (u) => cleanDigits && u.phone.replace(/[^0-9]/g, '').endsWith(cleanDigits)
  );
  if (demoMatch) return demoMatch;

  const validRole = (
    role === 'director' ||
    role === 'purchase_head' ||
    role === 'purchaser' ||
    role === 'site_engineer'
      ? role
      : DEMO_USERS[0].role
  ) as UserRole;

  return {
    id: `user-${cleanDigits || Date.now()}`,
    name: name?.trim() || DEMO_USERS[0].name,
    phone: phone || DEMO_USERS[0].phone,
    role: validRole,
  };
}

export async function GET(request: Request) {
  const { present, session } = getSessionFromRequest(request);
  if (present && !session) {
    return NextResponse.json({ authenticated: false, error: 'Invalid session signature' }, { status: 401 });
  }
  return NextResponse.json({ authenticated: Boolean(session), session });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: 'request_otp' | 'verify_otp';
      phone?: string;
      otp?: string;
      role?: string;
      name?: string;
    };
    const { action, phone = '', otp, role, name } = body;

    if (action === 'request_otp') {
      const generatedOtp = String(crypto.randomInt(100000, 999999));
      const challengeToken = signOtpChallenge(phone, generatedOtp);

      if (process.env.SITEPROCURE_SMS_WEBHOOK_URL) {
        await fetch(process.env.SITEPROCURE_SMS_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, otp: generatedOtp, role }),
        }).catch(() => {});
      }

      const response = NextResponse.json({
        success: true,
        delivery: process.env.SITEPROCURE_SMS_WEBHOOK_URL ? 'webhook_dispatched' : 'sandbox_otp',
        expiresInSeconds: 300,
        ...(isStrictAuthEnabled() ? {} : { devOtp: generatedOtp }),
      });
      const isHttps =
        request.url.startsWith('https://') ||
        request.headers.get('x-forwarded-proto') === 'https';

      response.cookies.set(OTP_CHALLENGE_COOKIE, challengeToken, {
        httpOnly: true,
        sameSite: isHttps ? 'none' : 'lax',
        secure: isHttps,
        path: '/',
        maxAge: 300,
      });
      return response;
    }

    const challengeCookie = parseCookieHeader(request.headers.get('cookie'), OTP_CHALLENGE_COOKIE);
    const matchesSignedOtp = Boolean(otp && verifyOtpChallenge(challengeCookie, phone, otp));
    const matchesDemoOtp = !isStrictAuthEnabled() && Boolean(otp && otp.trim().length >= 4);

    if (!matchesSignedOtp && !matchesDemoOtp) {
      return NextResponse.json(
        {
          success: false,
          error: isStrictAuthEnabled()
            ? 'Invalid or expired OTP challenge. Request a fresh OTP.'
            : 'Please enter a valid 4-digit OTP / PIN (demo OTP: 1234).',
        },
        { status: 401 }
      );
    }

    const matchedUser = await resolveDirectoryUser(phone, role, name);

    const token = signSessionToken({
      userId: matchedUser.id,
      role: matchedUser.role,
      name: matchedUser.name,
      siteId: matchedUser.site_id,
      issuedAt: Date.now(),
    });

    const response = NextResponse.json({
      success: true,
      user: matchedUser,
    });

    const isHttps =
      request.url.startsWith('https://') ||
      request.headers.get('x-forwarded-proto') === 'https';

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    response.cookies.delete(OTP_CHALLENGE_COOKIE);

    return response;
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.cookies.delete(SESSION_COOKIE_NAME);
  return response;
}
