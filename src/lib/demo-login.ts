import type { UserProfile, UserRole } from '@/types';

/**
 * Demo sign-in conveniences: a prefilled account, a quick-fill list of the four demo accounts and the shared demo PIN.
 *
 * They appear on the demo site, whose build sets NEXT_PUBLIC_DEMO_SITE=true (apphosting.demo.yaml, deployed by
 * scripts/deploy-demo.mjs against its own copy of the database). The live site's apphosting.yaml never sets it, and
 * App Hosting uploads skip .env files, so a stray local setting cannot put them on the live site.
 * For `next dev`, NEXT_PUBLIC_SHOW_DEMO_LOGIN=true in .env.local also shows them.
 */
export const IS_DEMO_SITE = process.env.NEXT_PUBLIC_DEMO_SITE === 'true';

export const SHOW_DEMO_LOGIN =
  IS_DEMO_SITE || (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN === 'true');

/** The PIN of every demo account on the demo database (set by scripts/set-demo-pins.mjs). */
export const DEMO_PIN = '1234';

/**
 * The demo's Data explorer login. It was made with Create login on the demo's Users screen (26 Dec), not by
 * scripts/set-demo-pins.mjs, so it has a PIN of its own and stays out of DEMO_USERS.
 */
export const DEMO_EXPLORER: UserProfile = {
  id: 'demo-explorer',
  name: 'Data Explorer (Demo)',
  phone: '9000012626',
  role: 'explorer',
  pin: '7685',
  account_status: 'Approved',
};

/**
 * The demo account to fill in when a role is picked on the sign-in screen (Sunny, 26 Dec), or undefined to leave the
 * form alone: when the role has no demo account, and when the number in the form is someone's own or already fits.
 */
export function demoAccountForRole(accounts: UserProfile[], role: UserRole, phone: string): UserProfile | undefined {
  const typed = phone.replace(/\D/g, '');
  const inForm = accounts.find((a) => a.phone === typed);
  if (typed && !inForm) return undefined;
  if (inForm?.role === role) return undefined;
  return accounts.find((a) => a.role === role);
}
