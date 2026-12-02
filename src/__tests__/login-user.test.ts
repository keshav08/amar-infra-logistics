import { describe, it, expect } from 'vitest';
import { resolveSessionUser, withStoredScope } from '@/lib/login-user';
import type { UserProfile } from '@/types';

const engineer: UserProfile = {
  id: 'u-se',
  name: 'Ramesh Mohanty',
  phone: '9000000011',
  role: 'site_engineer',
  pin: '1111',
  account_status: 'Approved',
  assigned_site_ids: ['site-odi'],
  site_id: 'site-odi',
};
const director: UserProfile = { id: 'user-karan', name: 'Karan', phone: '9876543210', role: 'director', pin: '1234', account_status: 'Approved' };
const pendingHead: UserProfile = { id: 'u-ph', name: 'Yogesh Sir', phone: '9000000013', role: 'purchase_head', account_status: 'Pending', assigned_materials: ['Steel'] };

describe('resolveSessionUser', () => {
  it('returns the stored account with its own id and its saved scope', () => {
    const user = resolveSessionUser([director, engineer], '90000 00011', 'site_engineer');
    expect(user?.id).toBe('u-se');
    expect(user?.assigned_site_ids).toEqual(['site-odi']);
    expect(user?.role).toBe('site_engineer');
  });

  it('never hands out a different account, such as the director, for the same role request', () => {
    expect(resolveSessionUser([director, engineer], '9000000011', 'director')).toBeUndefined();
    expect(resolveSessionUser([director, engineer], '9876543210', 'site_engineer')).toBeUndefined();
  });

  it('only resolves approved accounts', () => {
    expect(resolveSessionUser([pendingHead], '9000000013', 'purchase_head')).toBeUndefined();
  });

  it('matches on the last 10 digits of the phone number', () => {
    expect(resolveSessionUser([engineer], '+91 90000 00011', 'site_engineer')?.id).toBe('u-se');
  });

  it('treats an account without a status as approved (older saved data)', () => {
    const legacy = { ...engineer, account_status: undefined };
    expect(resolveSessionUser([legacy], '9000000011', 'site_engineer')?.id).toBe('u-se');
  });

  it('returns a copy so the caller cannot change the stored account', () => {
    const user = resolveSessionUser([engineer], '9000000011', 'site_engineer')!;
    user.assigned_site_ids = ['site-everything'];
    expect(engineer.assigned_site_ids).toEqual(['site-odi']);
  });
});

describe('withStoredScope', () => {
  it('overlays the saved scope on a session user', () => {
    const session: UserProfile = { ...engineer, assigned_site_ids: ['site-x'], site_id: 'site-x' };
    const merged = withStoredScope(session, engineer);
    expect(merged.assigned_site_ids).toEqual(['site-odi']);
    expect(merged.site_id).toBe('site-odi');
  });

  it('returns the session user unchanged when there is no stored account', () => {
    expect(withStoredScope(engineer, undefined)).toBe(engineer);
  });
});
