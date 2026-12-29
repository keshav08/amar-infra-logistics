import { isViewOnlyRole } from '@/lib/view-only';
import { headNamesOf } from '@/lib/purchase-team';
import type { NotificationRecord, UserProfile, UserRole } from '@/types';
import { lastTenDigits, publicUser, type AuthStore, type Credential } from './auth-store';
import { hashPin, isValidPinFormat, isWeakPin, verifyPin } from './pin';
import { isUserRole } from './session';

/**
 * Wrong PINs in a row before an account locks, and for how long. Each further lock without a right PIN in between
 * lasts twice as long, up to a day, so guessing a 4-digit PIN would take years. A right PIN or a PIN reset clears it.
 */
export const ACCOUNT_MAX_FAILURES = 5;
export const ACCOUNT_LOCK_SECONDS = 15 * 60;
export const ACCOUNT_MAX_LOCK_SECONDS = 24 * 60 * 60;

/** How long the account locks for after this many wrong PINs in a row (0 if it does not lock now). */
export function lockSecondsAfter(failedAttempts: number): number {
  if (failedAttempts < ACCOUNT_MAX_FAILURES || failedAttempts % ACCOUNT_MAX_FAILURES !== 0) return 0;
  const lockNumber = failedAttempts / ACCOUNT_MAX_FAILURES; // 1 for the first lock
  return Math.min(ACCOUNT_LOCK_SECONDS * 2 ** Math.min(lockNumber - 1, 20), ACCOUNT_MAX_LOCK_SECONDS);
}
/** Failed sign-ins allowed per phone number (any role, known or not) and per network address in a window. */
export const PHONE_MAX_FAILURES = 10;
export const IP_MAX_FAILURES = 30;
export const THROTTLE_WINDOW_SECONDS = 15 * 60;
/** Sign-up requests allowed per network address per hour. */
export const REGISTER_MAX_PER_HOUR = 5;

export type PublicUser = Omit<UserProfile, 'pin'>;

export type AuthFailure = {
  ok: false;
  status: 400 | 401 | 403 | 409 | 429;
  code:
    | 'BAD_REQUEST'
    | 'INVALID_CREDENTIALS'
    | 'LOCKED'
    | 'THROTTLED'
    | 'PENDING_APPROVAL'
    | 'REJECTED'
    | 'PIN_RESET_REQUIRED'
    | 'WEAK_PIN'
    | 'ALREADY_REGISTERED'
    | 'SIGN_UP_CLOSED';
  message: string;
  retryAfterSeconds?: number;
};

export type LoginOutcome = { ok: true; user: PublicUser; pinVersion: number } | AuthFailure;

// One message for "no such account" and "wrong PIN", so the form does not reveal who has an account
const INVALID: AuthFailure = {
  ok: false,
  status: 401,
  code: 'INVALID_CREDENTIALS',
  message: 'Phone number, role or PIN is incorrect.',
};

function minutes(seconds: number): string {
  const m = Math.max(1, Math.ceil(seconds / 60));
  if (m < 120) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.ceil(m / 60);
  return `${h} hours`;
}

function throttled(retryAfterSeconds: number): AuthFailure {
  return {
    ok: false,
    status: 429,
    code: 'THROTTLED',
    message: `Too many failed sign-ins. Try again in ${minutes(retryAfterSeconds)}.`,
    retryAfterSeconds,
  };
}

export function isApproved(user: Pick<UserProfile, 'account_status'>): boolean {
  return (user.account_status ?? 'Approved') === 'Approved';
}

/**
 * Accounts created before sign-in moved to the server keep their PIN in the user record. The first sign-in hashes
 * it into the credentials table and removes it from the record. The old shared demo PIN is not carried over.
 */
async function credentialFor(store: AuthStore, user: UserProfile): Promise<Credential | null> {
  const existing = await store.credential(user.id);
  if (existing) return existing;
  if (!user.pin || !isValidPinFormat(user.pin) || isWeakPin(user.pin)) return null;
  const credential: Credential = {
    userId: user.id,
    pinHash: await hashPin(user.pin),
    pinVersion: 1,
    failedAttempts: 0,
    lockedUntil: null,
  };
  await store.saveCredential(credential);
  await store.saveUser({ ...publicUser(user), updated_at: new Date().toISOString() } as UserProfile);
  return credential;
}

export async function attemptLogin(
  store: AuthStore,
  input: { phone?: unknown; role?: unknown; pin?: unknown; ip: string },
  now = new Date()
): Promise<LoginOutcome> {
  const phone = typeof input.phone === 'string' ? lastTenDigits(input.phone) : '';
  if (phone.length !== 10 || !isUserRole(input.role) || !isValidPinFormat(input.pin)) {
    return { ok: false, status: 400, code: 'BAD_REQUEST', message: 'Enter a 10-digit phone number, your role and your PIN.' };
  }
  const role: UserRole = input.role;
  const pin = input.pin;
  const ipBucket = `login-ip:${input.ip}`;
  const phoneBucket = `login-phone:${phone}`;

  if ((await store.failures(ipBucket, THROTTLE_WINDOW_SECONDS, now)) >= IP_MAX_FAILURES) return throttled(THROTTLE_WINDOW_SECONDS);
  if ((await store.failures(phoneBucket, THROTTLE_WINDOW_SECONDS, now)) >= PHONE_MAX_FAILURES) return throttled(THROTTLE_WINDOW_SECONDS);

  const fail = async (outcome: AuthFailure = INVALID): Promise<AuthFailure> => {
    await store.recordFailure(ipBucket, THROTTLE_WINDOW_SECONDS, now);
    await store.recordFailure(phoneBucket, THROTTLE_WINDOW_SECONDS, now);
    return outcome;
  };

  const user = (await store.usersByPhone(phone)).find((u) => u.role === role);
  if (!user) return fail();

  const credential = await credentialFor(store, user);
  if (!credential) {
    return fail({
      ok: false,
      status: 403,
      code: 'PIN_RESET_REQUIRED',
      message: 'This account needs a new PIN. Ask the Director to set one for you.',
    });
  }

  if (credential.lockedUntil && credential.lockedUntil > now) {
    const wait = Math.ceil((credential.lockedUntil.getTime() - now.getTime()) / 1000);
    return fail({
      ok: false,
      status: 429,
      code: 'LOCKED',
      message: `Too many wrong PINs. This account is locked for ${minutes(wait)}.`,
      retryAfterSeconds: wait,
    });
  }

  if (!(await verifyPin(pin, credential.pinHash))) {
    // The count carries on through each lock, so the next lock is longer; only a right PIN or a reset clears it
    const failedAttempts = credential.failedAttempts + 1;
    const lockSeconds = lockSecondsAfter(failedAttempts);
    await store.saveCredential({
      ...credential,
      failedAttempts,
      lockedUntil: lockSeconds ? new Date(now.getTime() + lockSeconds * 1000) : credential.lockedUntil,
    });
    return fail(
      lockSeconds
        ? {
            ok: false,
            status: 429,
            code: 'LOCKED',
            message: `Too many wrong PINs. This account is locked for ${minutes(lockSeconds)}.`,
            retryAfterSeconds: lockSeconds,
          }
        : INVALID
    );
  }

  if (credential.failedAttempts > 0 || credential.lockedUntil) {
    await store.saveCredential({ ...credential, failedAttempts: 0, lockedUntil: null });
  }
  await store.clearFailures(phoneBucket);

  // Approval status is told only to someone who has just proved the PIN
  if (user.account_status === 'Pending') {
    return { ok: false, status: 403, code: 'PENDING_APPROVAL', message: 'Your account is waiting for approval.' };
  }
  if (user.account_status === 'Rejected') {
    return { ok: false, status: 403, code: 'REJECTED', message: 'This account request was declined. Contact the Director.' };
  }
  return { ok: true, user: publicUser(user), pinVersion: credential.pinVersion };
}

/** The signed-in person behind a session, read fresh so a revoked account or changed PIN takes effect at once. */
export async function loadSessionUser(
  store: AuthStore,
  claims: { uid: string; role: UserRole; pv: number }
): Promise<PublicUser | null> {
  const [user, credential] = await Promise.all([store.user(claims.uid), store.credential(claims.uid)]);
  if (!user || !credential) return null;
  if (user.role !== claims.role || !isApproved(user) || credential.pinVersion !== claims.pv) return null;
  return publicUser(user);
}

export interface RegistrationInput {
  name?: unknown;
  phone?: unknown;
  role?: unknown;
  pin?: unknown;
  assigned_site_ids?: unknown;
  assigned_materials?: unknown;
  reports_to_head_id?: unknown;
  reports_to_head_name?: unknown;
  reports_to_head_ids?: unknown;
  reports_to_head_names?: unknown;
}

const stringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length < 100).slice(0, 50) : undefined;
const shortText = (value: unknown, max = 100): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

/** The Purchase Heads an associate works under. A phone on an older version sends one, with no lists. */
function headLink(role: UserRole, input: RegistrationInput): Pick<UserProfile, 'reports_to_head_id' | 'reports_to_head_name' | 'reports_to_head_ids' | 'reports_to_head_names'> {
  const associate = role === 'purchaser';
  const ids = associate ? stringList(input.reports_to_head_ids) : undefined;
  const names = associate ? stringList(input.reports_to_head_names) : undefined;
  return {
    reports_to_head_id: associate ? (ids?.[0] ?? shortText(input.reports_to_head_id)) : undefined,
    reports_to_head_name: associate ? (names?.[0] ?? shortText(input.reports_to_head_name)) : undefined,
    reports_to_head_ids: ids,
    reports_to_head_names: names,
  };
}

/**
 * A sign-up request. Every new account, a Director's included, waits for an existing Director to approve it
 * (a Purchase Associate may also be approved by their Purchase Head). The PIN is stored only as a hash.
 */
export async function registerAccount(
  store: AuthStore,
  input: RegistrationInput & { ip: string },
  now = new Date()
): Promise<{ ok: true; user: PublicUser } | AuthFailure> {
  // The Director makes the logins and has turned sign-up off (Sunny, 23 Dec)
  if (await signUpClosed(store)) {
    return { ok: false, status: 403, code: 'SIGN_UP_CLOSED', message: 'New logins are made by the Director. Ask the Director for one.' };
  }
  const name = shortText(input.name, 80);
  const phoneText = shortText(input.phone, 20) ?? '';
  const phone = lastTenDigits(phoneText);
  if (!name || phone.length !== 10 || !isUserRole(input.role) || !isValidPinFormat(input.pin)) {
    return { ok: false, status: 400, code: 'BAD_REQUEST', message: 'Enter your name, a 10-digit phone number, your role and a 4-digit PIN.' };
  }
  if (isWeakPin(input.pin)) {
    return { ok: false, status: 400, code: 'WEAK_PIN', message: 'Choose a PIN that is not 1234, one repeated digit, or a straight run.' };
  }
  const role: UserRole = input.role;
  if (isViewOnlyRole(role)) return { ok: false, status: 400, code: 'BAD_REQUEST', message: 'A view-only login is made by the Director.' };

  const ipBucket = `register-ip:${input.ip}`;
  if ((await store.failures(ipBucket, 3600, now)) >= REGISTER_MAX_PER_HOUR) return throttled(3600);
  await store.recordFailure(ipBucket, 3600, now); // counts every request, not only failures

  const existing = (await store.usersByPhone(phone)).find((u) => u.role === role);
  if (existing && existing.account_status !== 'Rejected') {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_REGISTERED',
      message: 'An account already exists for this phone number and role. Sign in with your PIN, or ask the Director to reset it.',
    };
  }

  const at = now.toISOString();
  const siteIds = role === 'site_engineer' ? stringList(input.assigned_site_ids) : undefined;
  const user: UserProfile = {
    ...(existing ? publicUser(existing) : {}),
    id: existing?.id ?? `user-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    phone: phoneText,
    role,
    account_status: 'Pending',
    approved_by_name: undefined,
    approved_at: undefined,
    assigned_site_ids: siteIds,
    site_id: siteIds?.[0],
    assigned_materials: role === 'purchase_head' ? stringList(input.assigned_materials) : undefined,
    ...headLink(role, input),
    updated_at: at,
  };
  const previous = existing ? await store.credential(existing.id) : null;
  await store.saveUser(user);
  await store.saveCredential({
    userId: user.id,
    pinHash: await hashPin(input.pin),
    pinVersion: (previous?.pinVersion ?? 0) + 1,
    failedAttempts: 0,
    lockedUntil: null,
  });

  const note = (targetRoles: UserRole[], suffix: string, targetNames?: string[]): NotificationRecord => ({
    id: `NOTIF-${now.getTime()}-${suffix}-${Math.random().toString(36).slice(2, 8)}`,
    type: 'NEW_SITE_PROPOSAL',
    title: `New Account Approval: ${user.name}`,
    message: `${user.name} (${user.phone}) registered as ${user.role}. Approval required.`,
    entity_id: user.id,
    targetRoles,
    targetNames,
    created_at: at,
    updated_at: at,
  });
  const notes = [note(['director'], 'dir')];
  if (role === 'purchaser') notes.push(note(['purchase_head'], 'head', headNamesOf(user).length > 0 ? headNamesOf(user) : undefined));
  await store.addNotifications(notes);

  return { ok: true, user: publicUser(user) };
}

/** Whether the Director turned off "New User Request" on the sign-in page. A store without settings leaves it on. */
export async function signUpClosed(store: AuthStore): Promise<boolean> {
  return (await store.settings?.())?.sign_up_open === false;
}

/**
 * The Director makes someone's login (Sunny, 23 Dec: "Director" creates everyone's logins): approved at once, with the
 * PIN the Director chose, stored only as a hash. One account per phone number and role, as when signing up; an
 * account that was declined, or whose request waits, is this one from now on.
 */
export async function createAccount(
  store: AuthStore,
  input: RegistrationInput,
  director: Pick<UserProfile, 'id' | 'name' | 'role'>,
  now = new Date()
): Promise<{ ok: true; user: PublicUser } | AuthFailure> {
  const refuse = (message: string, code: AuthFailure['code'] = 'BAD_REQUEST', status: AuthFailure['status'] = 400): AuthFailure => ({ ok: false, status, code, message });
  if (director.role !== 'director') return refuse('Only the Director creates logins.', 'BAD_REQUEST', 403);
  const name = shortText(input.name, 80);
  const phone = lastTenDigits(shortText(input.phone, 20) ?? '');
  if (!name) return refuse('Enter the person’s name.');
  if (phone.length !== 10) return refuse('Enter a 10-digit phone number.');
  if (!isUserRole(input.role)) return refuse('Choose what this person does.');
  if (!isValidPinFormat(input.pin)) return refuse('A PIN is 4 digits.');
  if (isWeakPin(input.pin)) return refuse('Choose a PIN that is not 1234, one repeated digit, or a straight run.', 'WEAK_PIN');
  const role: UserRole = input.role;
  // Taken off the sign-in screen (Karan, 28 Dec), so a new one could not sign in
  if (role === 'viewer') return refuse('View only logins are no longer made. Choose Auditor instead.');
  const siteIds = role === 'site_engineer' ? stringList(input.assigned_site_ids) : undefined;
  if (role === 'site_engineer' && !siteIds?.length) return refuse('Choose the sites this engineer looks after.');

  const existing = (await store.usersByPhone(phone)).find((u) => u.role === role);
  if (existing && isApproved(existing)) {
    return refuse(`${existing.name} already has this login: same phone number and role. Use Reset PIN to give a new PIN.`, 'ALREADY_REGISTERED', 409);
  }

  const at = now.toISOString();
  const user: UserProfile = {
    ...(existing ? publicUser(existing) : {}),
    id: existing?.id ?? `user-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    phone,
    role,
    account_status: 'Approved',
    approved_by_name: director.name,
    approved_at: at,
    assigned_site_ids: siteIds,
    site_id: siteIds?.[0],
    assigned_materials: role === 'purchase_head' || role === 'purchaser' ? stringList(input.assigned_materials) : undefined,
    ...headLink(role, input),
    updated_at: at,
  };
  const previous = existing ? await store.credential(existing.id) : null;
  // The PIN first: an account saved without one could not sign in, and could not be made again
  await store.saveCredential({
    userId: user.id,
    pinHash: await hashPin(input.pin),
    pinVersion: (previous?.pinVersion ?? 0) + 1,
    failedAttempts: 0,
    lockedUntil: null,
  });
  await store.saveUser(user);
  return { ok: true, user: publicUser(user) };
}

/** Sets a new PIN for an account: the person changing their own, or the Director resetting someone's. */
export async function setPin(store: AuthStore, userId: string, newPin: unknown): Promise<{ ok: true; pinVersion: number } | AuthFailure> {
  if (!isValidPinFormat(newPin)) {
    return { ok: false, status: 400, code: 'BAD_REQUEST', message: 'A PIN is 4 digits.' };
  }
  if (isWeakPin(newPin)) {
    return { ok: false, status: 400, code: 'WEAK_PIN', message: 'Choose a PIN that is not 1234, one repeated digit, or a straight run.' };
  }
  const user = await store.user(userId);
  if (!user) return { ok: false, status: 400, code: 'BAD_REQUEST', message: 'No such account.' };
  const previous = await store.credential(userId);
  const pinVersion = (previous?.pinVersion ?? 0) + 1;
  await store.saveCredential({ userId, pinHash: await hashPin(newPin), pinVersion, failedAttempts: 0, lockedUntil: null });
  if (user.pin !== undefined) await store.saveUser({ ...publicUser(user), updated_at: new Date().toISOString() } as UserProfile);
  return { ok: true, pinVersion };
}

export { verifyPin };
