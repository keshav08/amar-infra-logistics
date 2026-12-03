/**
 * Gives the four demo accounts (the same as DEMO_USERS in src/lib/seed-data.ts, which fills the quick-fill buttons) the shared demo PIN on the DEMO database, so the demo site's
 * quick-fill buttons sign in. Run it again after resetting the demo branch.
 *
 *   DEMO_DATABASE_URL='postgresql://…demo branch…' node scripts/set-demo-pins.mjs
 *
 * It refuses to run against the database in .env.local (the live one), so it can never put a known PIN on a real system.
 * Needs Node 22.18 or later (loads the TypeScript helpers directly).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { neon } from '@neondatabase/serverless';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Kept equal to DEMO_USERS in src/lib/seed-data.ts (a unit test checks), without its legacy pin field. */
export const DEMO_ACCOUNTS = [
  {
    id: 'user-karan',
    name: 'Karan',
    phone: '9876543210',
    role: 'director',
    account_status: 'Approved',
    site_id: 'all',
    site_name: 'All Sites (HO)',
  },
  {
    id: 'user-engineer',
    name: 'Ramesh Mohanty',
    phone: '9826100099',
    role: 'site_engineer',
    account_status: 'Approved',
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    assigned_site_ids: ['site-odi'],
  },
  {
    id: 'user-yogesh',
    name: 'Yogesh Sir',
    phone: '9826110001',
    role: 'purchase_head',
    account_status: 'Approved',
  },
  {
    id: 'user-purchaser',
    name: 'Alok Khandelwal',
    phone: '9826144556',
    role: 'purchaser',
    account_status: 'Approved',
  },
];

if (import.meta.main) await main();

async function main() {
  const { hashPin } = await import(path.join(ROOT, 'src/lib/server/pin.ts'));
  const { DEMO_PIN } = await import(path.join(ROOT, 'src/lib/demo-login.ts'));

  const url = process.env.DEMO_DATABASE_URL;
  if (!url) {
    console.error('Set DEMO_DATABASE_URL to the demo branch connection string.');
    process.exit(1);
  }
  const hostOf = (u) => new URL(u).host.replace('-pooler', '');
  const live = fs.existsSync(path.join(ROOT, '.env.local'))
    ? parseEnv(fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8'))
    : {};
  for (const key of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
    if (live[key] && hostOf(live[key]) === hostOf(url)) {
      console.error('Refusing: DEMO_DATABASE_URL is the live database from .env.local.');
      process.exit(1);
    }
  }

  const sql = neon(url);
  const rows =
    await sql`SELECT record_id, payload FROM public.siteprocure_entities WHERE collection = 'siteprocure_users'`;
  const inDb = new Map(rows.map((r) => [r.record_id, r.payload]));
  await sql.query(`CREATE TABLE IF NOT EXISTS public.siteprocure_credentials (
  user_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  pin_version INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);

  const now = new Date().toISOString();
  for (const demo of DEMO_ACCOUNTS) {
    const current = inDb.get(demo.id);
    // Keep the account as the quick-fill button shows it: approved, with the same phone number and role
    const record = {
      ...(current ?? demo),
      name: demo.name,
      phone: demo.phone,
      role: demo.role,
      account_status: 'Approved',
      deleted_at: undefined,
      updated_at: now,
    };
    delete record.pin;
    await sql`INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
    VALUES ('siteprocure_users', ${demo.id}, ${record.site_id ?? null}, ${JSON.stringify(record)}::jsonb, ${now})
    ON CONFLICT (collection, record_id) DO UPDATE SET site_id = EXCLUDED.site_id, payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`;
    await sql`INSERT INTO public.siteprocure_credentials (user_id, pin_hash, pin_version, failed_attempts, locked_until, updated_at)
    VALUES (${demo.id}, ${await hashPin(DEMO_PIN)}, 1, 0, NULL, NOW())
    ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, pin_version = public.siteprocure_credentials.pin_version + 1,
      failed_attempts = 0, locked_until = NULL, updated_at = NOW()`;
    console.log(`${current ? 'Updated' : 'Added'} ${demo.name} (${demo.role}), phone ${demo.phone}`);
  }
  console.log(`Done: the four demo accounts sign in with PIN ${DEMO_PIN} on the demo database.`);
}
