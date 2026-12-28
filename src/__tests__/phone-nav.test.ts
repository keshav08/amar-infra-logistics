import { describe, it, expect } from 'vitest';
import { ROLE_VISIBLE_TABS, PHONE_NAV_MAX, badgeText, phoneGroupOf, phoneNavEntries, tabsForAccount } from '@/components/layout/BottomNav';

const keys = (tabs: Parameters<typeof phoneNavEntries>[0]) => phoneNavEntries(tabs).entries.map((e) => e.key);

describe('phone bottom bar', () => {
  it('never shows more than five buttons for any role', () => {
    for (const tabs of Object.values(ROLE_VISIBLE_TABS)) {
      expect(phoneNavEntries(tabs).entries.length).toBeLessThanOrEqual(PHONE_NAV_MAX);
    }
  });

  it('groups POs with Challans, GRN with Stock, and Invoices with Payments', () => {
    expect(keys(ROLE_VISIBLE_TABS.purchaser)).toEqual(['requirements', 'orders', 'store', 'bills']);
    expect(keys(ROLE_VISIBLE_TABS.purchase_head)).toEqual(['requirements', 'orders', 'store', 'bills', 'users']);
    expect(phoneGroupOf('stock', ROLE_VISIBLE_TABS.director)?.tabs).toEqual(['grn', 'stock']);
  });

  it('gives the Stock tab only to the Director, Purchase Heads and T.D accounts (client 11 Dec, item 2.5)', () => {
    expect(tabsForAccount('director')).toContain('stock');
    expect(tabsForAccount('purchase_head')).toContain('stock');
    expect(tabsForAccount('site_engineer')).not.toContain('stock');
    // A Purchase Associate sees it only when the Director made the account a T.D account
    const associate = tabsForAccount('purchaser', { id: 'user-purchaser', role: 'purchaser' });
    expect(associate).not.toContain('stock');
    expect(keys(associate)).toEqual(['requirements', 'orders', 'grn', 'bills']);
    expect(tabsForAccount('purchaser', { id: 'transport-department', role: 'purchaser', transport_department: true })).toContain('stock');
    // or lets it issue from stock: it keeps the main store
    const keeper = tabsForAccount('purchaser', { id: 'user-purchaser', role: 'purchaser', may_issue_from_stock: true });
    expect(keeper).toContain('stock');
    expect(keys(keeper)).toEqual(['requirements', 'orders', 'store', 'bills']);
  });

  it('moves the Director’s Users tab to the account menu, keeping every other tab reachable', () => {
    const { entries, inAccountMenu } = phoneNavEntries(ROLE_VISIBLE_TABS.director);
    expect(entries.map((e) => e.key)).toEqual(['dashboard', 'needs', 'orders', 'store', 'bills']);
    expect(inAccountMenu).toEqual(['users']);
    const reachable = [...entries.flatMap((e) => e.tabs), ...inAccountMenu].sort();
    expect(reachable).toEqual([...ROLE_VISIBLE_TABS.director].sort());
  });

  it('a site login sees only Requirement and GRN (Karan, 30 Nov), never Orders', () => {
    expect(keys(ROLE_VISIBLE_TABS.site_engineer)).toEqual(['requirements', 'grn']);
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
