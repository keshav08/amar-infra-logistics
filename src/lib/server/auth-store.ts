import { getNeonSql } from '@/lib/neon-postgres';
import { APP_SETTINGS_ID } from '@/lib/requirement-date';
import type { AppSettings, NotificationRecord, UserProfile } from '@/types';

export const USERS_COLLECTION = 'siteprocure_users';
const SETTINGS_COLLECTION = 'siteprocure_settings';
export const NOTIFICATIONS_COLLECTION = 'siteprocure_app_notifications';

export interface Credential {
  userId: string;
  pinHash: string;
  /** Goes up on every PIN change or reset; sessions issued under an older version stop working. */
  pinVersion: number;
  failedAttempts: number;
  lockedUntil: Date | null;
}

/** Everything sign-in needs from the database, behind an interface so the rules can be tested without one. */
export interface AuthStore {
  usersByPhone(lastTenDigits: string): Promise<UserProfile[]>;
  user(id: string): Promise<UserProfile | null>;
  saveUser(user: UserProfile): Promise<void>;
  credential(userId: string): Promise<Credential | null>;
  saveCredential(credential: Credential): Promise<void>;
  /** Failed attempts recorded against a bucket (an IP or a phone number) inside the window. */
  failures(bucket: string, windowSeconds: number, now: Date): Promise<number>;
  recordFailure(bucket: string, windowSeconds: number, now: Date): Promise<void>;
  clearFailures(bucket: string): Promise<void>;
  addNotifications(records: NotificationRecord[]): Promise<void>;
  /** The Director's settings, if the store keeps them. */
  settings?(): Promise<Pick<AppSettings, 'sign_up_open'> | null>;
}

export function lastTenDigits(phone: string): string {
  return phone.replace(/\D/g, '').slice(-10);
}

/** A user record as it may leave the server: never with a PIN. */
export function publicUser<T extends Partial<UserProfile>>(user: T): Omit<T, 'pin'> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { pin, ...rest } = user;
  return rest;
}

const AUTH_DDL = [
  `CREATE TABLE IF NOT EXISTS public.siteprocure_entities (
     collection TEXT NOT NULL,
     record_id TEXT NOT NULL,
     site_id TEXT,
     payload JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
     PRIMARY KEY (collection, record_id)
   )`,
  `CREATE TABLE IF NOT EXISTS public.siteprocure_credentials (
     user_id TEXT PRIMARY KEY,
     pin_hash TEXT NOT NULL,
     pin_version INTEGER NOT NULL DEFAULT 1,
     failed_attempts INTEGER NOT NULL DEFAULT 0,
     locked_until TIMESTAMPTZ,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS public.siteprocure_auth_throttle (
     bucket TEXT PRIMARY KEY,
     window_start TIMESTAMPTZ NOT NULL,
     failures INTEGER NOT NULL DEFAULT 0
   )`,
];

let schemaReady: Promise<void> | null = null;

function ensureSchema(): Promise<void> {
  schemaReady ??= (async () => {
    const sql = getNeonSql();
    for (const ddl of AUTH_DDL) await sql.query(ddl);
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

async function db() {
  await ensureSchema();
  return getNeonSql();
}

interface CredentialRow {
  user_id: string;
  pin_hash: string;
  pin_version: number;
  failed_attempts: number;
  locked_until: string | Date | null;
}

export const neonAuthStore: AuthStore = {
  async usersByPhone(digits) {
    const sql = await db();
    const rows = (await sql`
      SELECT payload FROM public.siteprocure_entities WHERE collection = ${USERS_COLLECTION}
    `) as Array<{ payload: UserProfile & { deleted_at?: string } }>;
    return rows
      .map((r) => r.payload)
      .filter((u) => u && !u.deleted_at && digits.length === 10 && lastTenDigits(u.phone || '') === digits);
  },

  async user(id) {
    const sql = await db();
    const rows = (await sql`
      SELECT payload FROM public.siteprocure_entities WHERE collection = ${USERS_COLLECTION} AND record_id = ${id}
    `) as Array<{ payload: UserProfile & { deleted_at?: string } }>;
    const user = rows[0]?.payload;
    return user && !user.deleted_at ? user : null;
  },

  async saveUser(user) {
    const sql = await db();
    const payload = JSON.stringify(user);
    await sql`
      INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
      VALUES (${USERS_COLLECTION}, ${user.id}, ${user.site_id ?? null}, ${payload}::jsonb, NOW())
      ON CONFLICT (collection, record_id)
      DO UPDATE SET site_id = EXCLUDED.site_id, payload = EXCLUDED.payload, updated_at = NOW()
    `;
  },

  async credential(userId) {
    const sql = await db();
    const rows = (await sql`
      SELECT user_id, pin_hash, pin_version, failed_attempts, locked_until
      FROM public.siteprocure_credentials WHERE user_id = ${userId}
    `) as CredentialRow[];
    const row = rows[0];
    if (!row) return null;
    return {
      userId: row.user_id,
      pinHash: row.pin_hash,
      pinVersion: Number(row.pin_version),
      failedAttempts: Number(row.failed_attempts),
      lockedUntil: row.locked_until ? new Date(row.locked_until) : null,
    };
  },

  async saveCredential(c) {
    const sql = await db();
    await sql`
      INSERT INTO public.siteprocure_credentials (user_id, pin_hash, pin_version, failed_attempts, locked_until, updated_at)
      VALUES (${c.userId}, ${c.pinHash}, ${c.pinVersion}, ${c.failedAttempts}, ${c.lockedUntil ? c.lockedUntil.toISOString() : null}, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        pin_hash = EXCLUDED.pin_hash,
        pin_version = EXCLUDED.pin_version,
        failed_attempts = EXCLUDED.failed_attempts,
        locked_until = EXCLUDED.locked_until,
        updated_at = NOW()
    `;
  },

  async failures(bucket, windowSeconds, now) {
    const sql = await db();
    const rows = (await sql`
      SELECT failures, window_start FROM public.siteprocure_auth_throttle WHERE bucket = ${bucket}
    `) as Array<{ failures: number; window_start: string | Date }>;
    const row = rows[0];
    if (!row) return 0;
    const age = (now.getTime() - new Date(row.window_start).getTime()) / 1000;
    return age > windowSeconds ? 0 : Number(row.failures);
  },

  async recordFailure(bucket, windowSeconds, now) {
    const sql = await db();
    const at = now.toISOString();
    // A window older than windowSeconds starts again at 1
    await sql`
      INSERT INTO public.siteprocure_auth_throttle (bucket, window_start, failures)
      VALUES (${bucket}, ${at}::timestamptz, 1)
      ON CONFLICT (bucket) DO UPDATE SET
        failures = CASE WHEN public.siteprocure_auth_throttle.window_start < ${at}::timestamptz - make_interval(secs => ${windowSeconds})
                        THEN 1 ELSE public.siteprocure_auth_throttle.failures + 1 END,
        window_start = CASE WHEN public.siteprocure_auth_throttle.window_start < ${at}::timestamptz - make_interval(secs => ${windowSeconds})
                        THEN ${at}::timestamptz ELSE public.siteprocure_auth_throttle.window_start END
    `;
  },

  async clearFailures(bucket) {
    const sql = await db();
    await sql`DELETE FROM public.siteprocure_auth_throttle WHERE bucket = ${bucket}`;
  },

  async addNotifications(records) {
    if (records.length === 0) return;
    const sql = await db();
    for (const record of records) {
      await sql`
        INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
        VALUES (${NOTIFICATIONS_COLLECTION}, ${record.id}, NULL, ${JSON.stringify(record)}::jsonb, NOW())
        ON CONFLICT (collection, record_id) DO NOTHING
      `;
    }
  },

  async settings() {
    const sql = await db();
    const rows = (await sql`
      SELECT payload FROM public.siteprocure_entities WHERE collection = ${SETTINGS_COLLECTION} AND record_id = ${APP_SETTINGS_ID}
    `) as Array<{ payload: AppSettings }>;
    return rows[0]?.payload ?? null;
  },
};
