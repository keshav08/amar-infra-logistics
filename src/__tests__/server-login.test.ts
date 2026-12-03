import { describe, it, expect } from 'vitest';
import {
  ACCOUNT_LOCK_SECONDS,
  ACCOUNT_MAX_FAILURES,
  lockSecondsAfter,
  IP_MAX_FAILURES,
  PHONE_MAX_FAILURES,
  attemptLogin,
  loadSessionUser,
  registerAccount,
  setPin,
} from '@/lib/server/login';
import { hashPin, isWeakPin } from '@/lib/server/pin';
import type { UserProfile } from '@/types';
import { memoryAuthStore } from './helpers/memory-auth-store';

const engineer: UserProfile = {
  id: 'user-ravi',
  name: 'Ravi Kumar',
  phone: '+91 98260 11122',
  role: 'site_engineer',
  account_status: 'Approved',
  assigned_site_ids: ['site-odi'],
  site_id: 'site-odi',
};

async function withPin(user: UserProfile, pin: string) {
  const env = memoryAuthStore([user]);
  env.credentials.set(user.id, { userId: user.id, pinHash: await hashPin(pin), pinVersion: 1, failedAttempts: 0, lockedUntil: null });
  return env;
}

const login = (store: Parameters<typeof attemptLogin>[0], pin: string, extra: Partial<{ phone: string; role: string; ip: string }> = {}, now?: Date) =>
  attemptLogin(store, { phone: '9826011122', role: 'site_engineer', pin, ip: '203.0.113.7', ...extra }, now);

describe('signing in with a PIN, checked on the server', () => {
  it('signs in with the right phone, role and PIN, and never returns the PIN', async () => {
    const { store } = await withPin({ ...engineer, pin: 'should-not-leak' }, '4826');
    const outcome = await login(store, '4826');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.user.id).toBe('user-ravi');
    expect(JSON.stringify(outcome.user)).not.toContain('pin');
  });

  it('gives the same answer for a wrong PIN and for an account that does not exist', async () => {
    const { store } = await withPin(engineer, '4826');
    const wrongPin = await login(store, '1357');
    const noAccount = await login(store, '4826', { phone: '9000000000' });
    const wrongRole = await login(store, '4826', { role: 'director' });
    for (const outcome of [wrongPin, noAccount, wrongRole]) {
      expect(outcome).toMatchObject({ ok: false, status: 401, code: 'INVALID_CREDENTIALS' });
    }
    expect(!wrongPin.ok && !noAccount.ok && wrongPin.message === noAccount.message).toBe(true);
  });

  it(`locks the account after ${ACCOUNT_MAX_FAILURES} wrong PINs, even with the right one, until the lock ends`, async () => {
    const { store } = await withPin(engineer, '4826');
    const start = new Date('2026-12-03T10:00:00Z');
    for (let i = 1; i < ACCOUNT_MAX_FAILURES; i++) {
      expect(await login(store, '0000', {}, start)).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    expect(await login(store, '0000', {}, start)).toMatchObject({ status: 429, code: 'LOCKED' });
    expect(await login(store, '4826', {}, new Date(start.getTime() + 60_000))).toMatchObject({ code: 'LOCKED' });

    const later = new Date(start.getTime() + (ACCOUNT_LOCK_SECONDS + 1) * 1000);
    // The phone limit counted these tries too; a different address and a fresh window show the account lock alone
    expect((await login(store, '4826', { ip: '198.51.100.1' }, new Date(later.getTime() + 15 * 60_000))).ok).toBe(true);
  });

  it('locks for longer each time the wrong PINs carry on, up to a day, and a right PIN clears the count', async () => {
    expect([5, 10, 15, 20, 45, 50].map(lockSecondsAfter)).toEqual([900, 1800, 3600, 7200, 86_400, 86_400]);
    expect([1, 4, 6, 9].map(lockSecondsAfter)).toEqual([0, 0, 0, 0]);

    const { store } = await withPin(engineer, '4826');
    let at = new Date('2026-12-03T10:00:00Z').getTime();
    const tryAt = (pin: string) => login(store, pin, { ip: `198.51.100.${(at / 1000) % 200}` }, new Date(at));
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < ACCOUNT_MAX_FAILURES; i++) {
        at += 16 * 60_000; // past the phone limit's window, so only the account lock is in play
        await tryAt('0000');
      }
      at += 16 * 60_000;
    }
    // Second lock: 30 minutes from the tenth wrong PIN, 16 minutes ago
    expect(await tryAt('4826')).toMatchObject({ code: 'LOCKED', message: expect.stringContaining('14 minutes') });
    at += 15 * 60_000;
    expect((await tryAt('4826')).ok).toBe(true);
    expect((await store.credential(engineer.id))?.failedAttempts).toBe(0);
  });

  it(`stops guessing across roles on one phone number after ${PHONE_MAX_FAILURES} failures`, async () => {
    const { store } = await withPin(engineer, '4826');
    const roles = ['director', 'purchaser', 'purchase_head'];
    for (let i = 0; i < PHONE_MAX_FAILURES; i++) await login(store, '1357', { role: roles[i % 3] });
    expect(await login(store, '4826')).toMatchObject({ status: 429, code: 'THROTTLED' });
  });

  it(`stops one address trying many phone numbers after ${IP_MAX_FAILURES} failures`, async () => {
    const { store } = await withPin(engineer, '4826');
    for (let i = 0; i < IP_MAX_FAILURES; i++) await login(store, '1357', { phone: `90000${String(i).padStart(5, '0')}` });
    expect(await login(store, '4826')).toMatchObject({ code: 'THROTTLED' });
    expect((await login(store, '4826', { ip: '198.51.100.9' })).ok).toBe(true);
  });

  it('moves a PIN saved in the old user record into the server, hashed, and removes it from the record', async () => {
    const { store, userMap, credentials } = memoryAuthStore([{ ...engineer, pin: '4826' }]);
    expect((await login(store, '4826')).ok).toBe(true);
    expect(userMap.get('user-ravi')?.pin).toBeUndefined();
    expect(credentials.get('user-ravi')?.pinHash).toMatch(/^scrypt\$/);
    expect(credentials.get('user-ravi')?.pinHash).not.toContain('4826');
  });

  it('does not carry over the old shared demo PIN 1234: that account needs a new PIN from the Director', async () => {
    const { store, credentials } = memoryAuthStore([{ ...engineer, pin: '1234' }]);
    expect(await login(store, '1234')).toMatchObject({ status: 403, code: 'PIN_RESET_REQUIRED' });
    expect(credentials.has('user-ravi')).toBe(false);
  });

  it('tells about approval only to someone who has just proved the PIN', async () => {
    const { store } = await withPin({ ...engineer, account_status: 'Pending' }, '4826');
    expect(await login(store, '1357')).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(await login(store, '4826')).toMatchObject({ status: 403, code: 'PENDING_APPROVAL' });
  });
});

describe('a session stays valid only while the account does', () => {
  it('ends when the PIN changes, when the account is declined, or when the role changes', async () => {
    const { store, userMap } = await withPin(engineer, '4826');
    const claims = { uid: 'user-ravi', role: 'site_engineer' as const, pv: 1 };
    expect((await loadSessionUser(store, claims))?.id).toBe('user-ravi');

    const changed = await setPin(store, 'user-ravi', '5937');
    expect(changed).toEqual({ ok: true, pinVersion: 2 });
    expect(await loadSessionUser(store, claims)).toBeNull();
    expect(await loadSessionUser(store, { ...claims, pv: 2 })).not.toBeNull();

    userMap.set('user-ravi', { ...engineer, account_status: 'Rejected' });
    expect(await loadSessionUser(store, { ...claims, pv: 2 })).toBeNull();

    userMap.set('user-ravi', { ...engineer, role: 'purchaser' });
    expect(await loadSessionUser(store, { ...claims, pv: 2 })).toBeNull();
  });
});

describe('signing up', () => {
  const signUp = (store: Parameters<typeof registerAccount>[0], extra: Record<string, unknown> = {}) =>
    registerAccount(store, { name: 'Neha Sharma', phone: '98261 55555', role: 'purchaser', pin: '4826', ip: '203.0.113.7', ...extra });

  it('waits for approval, keeps only a hash of the PIN, and tells the approvers', async () => {
    const { store, userMap, credentials, notifications } = memoryAuthStore();
    const outcome = await signUp(store);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.user.account_status).toBe('Pending');
    expect(userMap.get(outcome.user.id)?.pin).toBeUndefined();
    expect(credentials.get(outcome.user.id)?.pinHash).toMatch(/^scrypt\$/);
    expect(notifications.map((n) => n.targetRoles)).toEqual([['director'], ['purchase_head']]);
    expect(JSON.stringify(notifications)).not.toContain('4826');
  });

  it('makes nobody a Director by signing up: that request waits for a Director too', async () => {
    const { store } = memoryAuthStore();
    expect(await signUp(store, { role: 'director' })).toMatchObject({ ok: true, user: { account_status: 'Pending' } });
  });

  it('refuses easy PINs and a second account on the same phone and role', async () => {
    const { store } = memoryAuthStore([{ ...engineer, phone: '9826155555', role: 'purchaser' }]);
    for (const pin of ['1234', '0000', '9876', '4321', '12']) {
      expect((await signUp(memoryAuthStore().store, { pin })).ok).toBe(false);
    }
    expect(await signUp(store)).toMatchObject({ status: 409, code: 'ALREADY_REGISTERED' });
  });

  it('accepts only a few sign-ups an hour from one address', async () => {
    const { store } = memoryAuthStore();
    for (let i = 0; i < 5; i++) expect((await signUp(store, { phone: `981000000${i}` })).ok).toBe(true);
    expect(await signUp(store, { phone: '9810000009' })).toMatchObject({ status: 429 });
  });

  it('ignores scope that does not belong to the role (a purchaser cannot claim sites)', async () => {
    const { store } = memoryAuthStore();
    const outcome = await signUp(store, { assigned_site_ids: ['site-odi'], assigned_materials: ['Steel'] });
    expect(outcome.ok && outcome.user.assigned_site_ids).toBeFalsy();
    expect(outcome.ok && outcome.user.assigned_materials).toBeFalsy();
  });
});

describe('easy PINs', () => {
  it('treats the demo PIN, repeated digits and straight runs as too easy', () => {
    expect(['1234', '1111', '0000', '4567', '9876', '123456'].every(isWeakPin)).toBe(true);
    expect(['4826', '1357', '9024', '1212'].some(isWeakPin)).toBe(false);
  });
});
