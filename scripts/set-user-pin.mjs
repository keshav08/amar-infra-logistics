#!/usr/bin/env node
/**
 * Sets an account's PIN (and, optionally, its phone number) directly in the database.
 *
 * For the first sign-in after moving to server-checked PINs: every existing account was on the shared demo PIN 1234,
 * which the server no longer accepts. Run this once for the Director; the Director then resets everyone else's PIN
 * from the Users screen.
 *
 *   node --env-file=.env.local scripts/set-user-pin.mjs
 *
 * It asks which account, the new phone number (Enter keeps the current one) and the new PIN twice. The PIN is typed
 * hidden, never printed, and stored only as a hash. The account's signed-in devices are signed out.
 */
import crypto from 'node:crypto';
import readline from 'node:readline';
import { neon } from '@neondatabase/serverless';

// Same hash as src/lib/server/pin.ts
const N = 1 << 15, R = 8, P = 1, KEY_LENGTH = 32, MAX_MEMORY = 64 * 1024 * 1024;
const hashPin = (pin) =>
  new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(pin, salt, KEY_LENGTH, { N, r: R, p: P, maxmem: MAX_MEMORY }, (err, key) =>
      err ? reject(err) : resolve(`scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`)
    );
  });
const isWeakPin = (pin) => {
  if (pin === '1234' || /^(\d)\1+$/.test(pin)) return true;
  const d = pin.split('').map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  return steps.every((s) => s === 1) || steps.every((s) => s === -1);
};

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Run with: node --env-file=.env.local scripts/set-user-pin.mjs');
  process.exit(1);
}
const sql = neon(url);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));
function askHidden(q) {
  return new Promise((resolve) => {
    const write = rl._writeToOutput;
    rl._writeToOutput = (s) => (s.startsWith(q) ? write.call(rl, q) : write.call(rl, ''));
    rl.question(q, (a) => {
      rl._writeToOutput = write;
      process.stdout.write('\n');
      resolve(a.trim());
    });
  });
}

const rows = await sql`SELECT record_id, payload FROM public.siteprocure_entities WHERE collection = 'siteprocure_users' ORDER BY record_id`;
const users = rows.map((r) => r.payload).filter((u) => u && !u.deleted_at);
console.log('\nAccounts:');
users.forEach((u, i) =>
  console.log(`  ${i + 1}. ${u.name} (${u.role}, ${u.account_status ?? 'Approved'}) phone ending ${String(u.phone || '').replace(/\D/g, '').slice(-4)}  [${u.id}]`)
);

const choice = await ask('\nWhich account? Number or id: ');
const user = users[Number(choice) - 1] ?? users.find((u) => u.id === choice);
if (!user) {
  console.error('No such account.');
  process.exit(1);
}

const phoneInput = await ask(`New 10-digit phone number for ${user.name} (Enter keeps the current one): `);
const phone = phoneInput ? phoneInput.replace(/[^\d+ ]/g, '') : user.phone;
if (phoneInput && phone.replace(/\D/g, '').length < 10) {
  console.error('That is not a 10-digit phone number.');
  process.exit(1);
}
const clash = users.find((u) => u.id !== user.id && u.role === user.role && String(u.phone).replace(/\D/g, '').slice(-10) === phone.replace(/\D/g, '').slice(-10));
if (clash) {
  console.error(`${clash.name} already uses that number for the same role.`);
  process.exit(1);
}

const pin = await askHidden('New 4-digit PIN: ');
if (!/^\d{4}$/.test(pin) || isWeakPin(pin)) {
  console.error('Use 4 digits, and not 1234, one repeated digit, or a straight run.');
  process.exit(1);
}
if ((await askHidden('New PIN again: ')) !== pin) {
  console.error('The two PINs do not match.');
  process.exit(1);
}

const approve = (user.account_status ?? 'Approved') !== 'Approved'
  ? (await ask(`${user.name} is ${user.account_status}. Approve the account too? (y/N): `)).toLowerCase() === 'y'
  : false;
if ((await ask(`Set ${user.name}'s PIN${phoneInput ? ' and phone number' : ''}${approve ? ' and approve the account' : ''}? (y/N): `)).toLowerCase() !== 'y') {
  console.log('Nothing changed.');
  process.exit(0);
}
rl.close();

await sql.query(`CREATE TABLE IF NOT EXISTS public.siteprocure_credentials (
  user_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  pin_version INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`);
const pinHash = await hashPin(pin);
await sql`
  INSERT INTO public.siteprocure_credentials (user_id, pin_hash, pin_version, failed_attempts, locked_until, updated_at)
  VALUES (${user.id}, ${pinHash}, 1, 0, NULL, NOW())
  ON CONFLICT (user_id) DO UPDATE SET
    pin_hash = EXCLUDED.pin_hash,
    pin_version = public.siteprocure_credentials.pin_version + 1,
    failed_attempts = 0,
    locked_until = NULL,
    updated_at = NOW()
`;

const now = new Date().toISOString();
const { pin: _oldPin, ...rest } = user;
const updated = {
  ...rest,
  phone,
  updated_at: now,
  ...(approve ? { account_status: 'Approved', approved_by_name: 'Set up from the server', approved_at: now } : {}),
};
await sql`
  UPDATE public.siteprocure_entities SET payload = ${JSON.stringify(updated)}::jsonb, updated_at = NOW()
  WHERE collection = 'siteprocure_users' AND record_id = ${user.id}
`;
console.log(`Done. ${user.name} signs in with ${phone.replace(/\D/g, '').slice(-10).replace(/^(\d{2})\d{4}/, '$1XXXX')} as ${user.role} and the new PIN.`);
