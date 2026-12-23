import { NextResponse } from 'next/server';
import { neonAuthStore } from '@/lib/server/auth-store';
import { createAccount, type RegistrationInput } from '@/lib/server/login';
import { failureResponse, requireUser, serverError } from '@/lib/server/request-auth';

/** The Director makes a login for someone, ready to use (Sunny, 23 Dec). Nobody else can. */
export async function POST(request: Request) {
  try {
    const signedIn = await requireUser(request, ['director']);
    if (signedIn instanceof NextResponse) return signedIn;
    const body = (await request.json().catch(() => ({}))) as RegistrationInput;
    const outcome = await createAccount(neonAuthStore, body, signedIn.user);
    if (!outcome.ok) return failureResponse(outcome);
    return NextResponse.json({ success: true, user: outcome.user });
  } catch (error) {
    return serverError('auth/accounts', error);
  }
}
