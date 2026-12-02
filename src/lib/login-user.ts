import type { UserProfile, UserRole } from '@/types';

const SCOPE_FIELDS = [
  'site_id',
  'site_name',
  'assigned_site_ids',
  'assigned_materials',
  'reports_to_head_id',
  'reports_to_head_name',
] as const;

function lastTenDigits(phone: string): string {
  return phone.replace(/\D/g, '').slice(-10);
}

/**
 * Finds the stored, approved account that is signing in.
 *
 * The session must carry this account's own id and saved scope (sites,
 * materials, reporting head). Building it from any other profile would let a
 * Site Engineer act under the director's id.
 *
 * @param users All accounts known to the local store.
 * @param phone Phone number typed on the login form (any formatting).
 * @param role Role chosen on the login form.
 * @returns A copy of the matching account, or undefined when none matches.
 */
export function resolveSessionUser(
  users: UserProfile[],
  phone: string,
  role: UserRole
): UserProfile | undefined {
  const digits = lastTenDigits(phone);
  if (digits.length < 10) return undefined;

  const match = users.find(
    (user) =>
      user.role === role &&
      lastTenDigits(user.phone) === digits &&
      (user.account_status ?? 'Approved') === 'Approved'
  );
  if (!match) return undefined;

  return {
    ...match,
    assigned_site_ids: match.assigned_site_ids ? [...match.assigned_site_ids] : undefined,
    assigned_materials: match.assigned_materials ? [...match.assigned_materials] : undefined,
  };
}

/**
 * Copies the saved scope from the stored account onto a session user, so a
 * session returned by the server never widens or narrows what the account
 * was assigned.
 */
export function withStoredScope(sessionUser: UserProfile, stored: UserProfile | undefined): UserProfile {
  if (!stored) return sessionUser;
  const merged: UserProfile = { ...sessionUser };
  for (const field of SCOPE_FIELDS) {
    if (stored[field] !== undefined) {
      (merged as unknown as Record<string, unknown>)[field] = stored[field];
    }
  }
  return merged;
}
