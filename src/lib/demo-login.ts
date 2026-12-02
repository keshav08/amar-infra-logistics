/**
 * Demo sign-in conveniences (prefilled director account, quick-fill list and
 * the "demo PIN" hint) are shown only when this flag is explicitly enabled, so
 * a production deployment never advertises shared demo credentials.
 *
 * Set NEXT_PUBLIC_SHOW_DEMO_LOGIN=true in .env.local for local demos.
 */
export const SHOW_DEMO_LOGIN = process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN === 'true';
