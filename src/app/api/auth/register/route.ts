import { NextResponse } from 'next/server';
import { neonAuthStore } from '@/lib/server/auth-store';
import { registerAccount, type RegistrationInput } from '@/lib/server/login';
import { clientIp, failureResponse, serverError } from '@/lib/server/request-auth';

/** A new account request. It waits for approval; nobody is signed in by registering. */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as RegistrationInput;
    const outcome = await registerAccount(neonAuthStore, { ...body, ip: clientIp(request) });
    if (!outcome.ok) return failureResponse(outcome);
    return NextResponse.json({ success: true, user: outcome.user });
  } catch (error) {
    return serverError('auth/register', error);
  }
}
