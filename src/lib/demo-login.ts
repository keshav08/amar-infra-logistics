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
