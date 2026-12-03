/**
 * Demo sign-in conveniences (prefilled account, quick-fill list and the demo PIN hint) for local development only.
 * Set NEXT_PUBLIC_SHOW_DEMO_LOGIN=true in .env.local to see them in `next dev`. A production build never shows
 * them, whatever the variable says, so a stray .env file cannot put demo accounts on the live site.
 */
export const SHOW_DEMO_LOGIN =
  process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN === 'true';
