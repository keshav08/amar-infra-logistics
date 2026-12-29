import { describe, expect, it } from 'vitest';
import { attemptLogin, createAccount, registerAccount } from '@/lib/server/login';
import { hashPin } from '@/lib/server/pin';
import type { UserProfile } from '@/types';
import { memoryAuthStore } from './helpers/memory-auth-store';

/** Sunny, 23 Dec: the Director creates everyone's login. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const input = { name: 'Asha Verma', phone: '98261 00077', role: 'purchaser', pin: '4826' };
const signIn = (store: Parameters<typeof attemptLogin>[0], role = 'purchaser', pin = '4826') => attemptLogin(store, { phone: '9826100077', role, pin, ip: '203.0.113.9' });

describe('the Director makes a login', () => {
  it('works at once, with no approval and no PIN kept in the record', async () => {
    const { store, userMap } = memoryAuthStore();
    const made = await createAccount(store, input, karan);
    expect(made).toMatchObject({ ok: true, user: { account_status: 'Approved', approved_by_name: 'Karan', phone: '9826100077' } });
    expect(JSON.stringify([...userMap.values()])).not.toContain('4826');
    expect(await signIn(store)).toMatchObject({ ok: true });
  });

  it('is the Director’s alone, and checks what is typed', async () => {
    const { store, userMap } = memoryAuthStore();
    expect(await createAccount(store, input, { ...karan, role: 'purchase_head' })).toMatchObject({ ok: false, status: 403 });
    for (const bad of [{ name: ' ' }, { phone: '123' }, { role: 'owner' }, { pin: '12' }, { pin: '1234' }, { role: 'site_engineer' }]) {
      expect(await createAccount(store, { ...input, ...bad }, karan)).toMatchObject({ ok: false, status: 400 });
    }
    expect(userMap.size).toBe(0);
  });

  it('never replaces a login in use; the same phone may have an Auditor one beside it', async () => {
    const { store, userMap } = memoryAuthStore();
    await createAccount(store, input, karan);
    expect(await createAccount(store, { ...input, pin: '9517' }, karan)).toMatchObject({ ok: false, status: 409 });
    expect(await signIn(store)).toMatchObject({ ok: true });
    expect(await createAccount(store, { ...input, role: 'explorer', pin: '7391' }, karan)).toMatchObject({ ok: true });
    expect(userMap.size).toBe(2);
    expect(await signIn(store, 'explorer', '7391')).toMatchObject({ ok: true, user: { role: 'explorer' } });
  });

  it('no longer makes a View only login (Karan, 28 Dec)', async () => {
    const { store, userMap } = memoryAuthStore();
    expect(await createAccount(store, { ...input, role: 'viewer' }, karan)).toMatchObject({ ok: false, status: 400 });
    expect(userMap.size).toBe(0);
  });

  it('turns a waiting request into the login', async () => {
    const waiting = { id: 'user-w', name: 'Asha', phone: '9826100077', role: 'purchaser', account_status: 'Pending' } as UserProfile;
    const { store, userMap, credentials } = memoryAuthStore([waiting]);
    credentials.set('user-w', { userId: 'user-w', pinHash: await hashPin('7391'), pinVersion: 1, failedAttempts: 3, lockedUntil: null });
    expect(await createAccount(store, input, karan)).toMatchObject({ ok: true, user: { id: 'user-w' } });
    expect(userMap.size).toBe(1);
    expect(await signIn(store)).toMatchObject({ ok: true });
  });
});

describe('asking for an account oneself', () => {
  it('still works until the Director turns it off, and never gives a view-only login', async () => {
    const { store, settings, userMap } = memoryAuthStore();
    expect(await registerAccount(store, { ...input, role: 'viewer', ip: '1' })).toMatchObject({ ok: false, status: 400 });
    expect(await registerAccount(store, { ...input, ip: '1' })).toMatchObject({ ok: true, user: { account_status: 'Pending' } });
    settings.sign_up_open = false;
    expect(await registerAccount(store, { ...input, phone: '9826100078', ip: '1' })).toMatchObject({ ok: false, code: 'SIGN_UP_CLOSED' });
    expect(userMap.size).toBe(1);
  });
});
