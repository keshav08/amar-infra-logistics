import { describe, it, expect } from 'vitest';
import { ROLE_VISIBLE_TABS, PHONE_NAV_MAX, badgeText, phoneGroupOf, phoneNavEntries } from '@/components/layout/BottomNav';

const keys = (tabs: Parameters<typeof phoneNavEntries>[0]) => phoneNavEntries(tabs).entries.map((e) => e.key);

describe('phone bottom bar', () => {
  it('never shows more than five buttons for any role', () => {
    for (const tabs of Object.values(ROLE_VISIBLE_TABS)) {
      expect(phoneNavEntries(tabs).entries.length).toBeLessThanOrEqual(PHONE_NAV_MAX);
    }
  });

  it('groups POs with Challans and Invoices with Payments', () => {
    expect(keys(ROLE_VISIBLE_TABS.purchaser)).toEqual(['requirements', 'orders', 'grn', 'bills']);
    expect(keys(ROLE_VISIBLE_TABS.purchase_head)).toEqual(['requirements', 'orders', 'grn', 'bills', 'users']);
  });

  it('moves the Director’s Users tab to the account menu, keeping every other tab reachable', () => {
    const { entries, inAccountMenu } = phoneNavEntries(ROLE_VISIBLE_TABS.director);
    expect(entries.map((e) => e.key)).toEqual(['dashboard', 'requirements', 'orders', 'grn', 'bills']);
    expect(inAccountMenu).toEqual(['users']);
    const reachable = [...entries.flatMap((e) => e.tabs), ...inAccountMenu].sort();
    expect(reachable).toEqual([...ROLE_VISIBLE_TABS.director].sort());
  });

  it('keeps a lone tab as its own button: the Site Engineer sees POs, not Orders', () => {
    expect(keys(ROLE_VISIBLE_TABS.site_engineer)).toEqual(['requirements', 'pos', 'grn']);
    expect(phoneGroupOf('pos', ROLE_VISIBLE_TABS.site_engineer)).toBeUndefined();
    expect(phoneGroupOf('payments', ROLE_VISIBLE_TABS.purchaser)?.tabs).toEqual(['invoice', 'payments']);
  });

  it('shows the true count up to 99, then 99+', () => {
    expect(badgeText(3)).toBe('3');
    expect(badgeText(10)).toBe('10');
    expect(badgeText(99)).toBe('99');
    expect(badgeText(100)).toBe('99+');
  });
});
