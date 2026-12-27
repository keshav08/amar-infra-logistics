import { ActiveTab, ROLE_VISIBLE_TABS, tabsForAccount } from '@/components/layout/BottomNav';
import { UserRole } from '@/types';

const VALID_TABS = new Set<ActiveTab>([
  'checks',
  'explore',
  'lifecycle',
  'dashboard',
  'requirements',
  'pos',
  'challan',
  'grn',
  'stock',
  'invoice',
  'payments',
  'users',
]);

export function isValidTab(tab: string | null | undefined): tab is ActiveTab {
  return Boolean(tab && VALID_TABS.has(tab as ActiveTab));
}

export function getDefaultTabForRole(role: UserRole): ActiveTab {
  if (role === 'site_engineer') return 'requirements';
  if (role === 'purchaser' || role === 'purchase_head') return 'pos';
  if (role === 'explorer') return 'checks';
  if (role === 'director' || role === 'viewer') return 'dashboard';
  const allowed = ROLE_VISIBLE_TABS[role] || ROLE_VISIBLE_TABS.director;
  return allowed[0];
}

export function resolveTabForRole(
  requestedTab: string | null | undefined,
  role: UserRole,
  /** The signed-in account, when some of its role's tabs are not its own (the person who buys only diesel). */
  account?: Parameters<typeof tabsForAccount>[1]
): ActiveTab {
  const allowed = account ? tabsForAccount(role, account) : ROLE_VISIBLE_TABS[role] || ROLE_VISIBLE_TABS.director;
  if (isValidTab(requestedTab) && allowed.includes(requestedTab)) {
    return requestedTab;
  }
  return getDefaultTabForRole(role);
}

export function buildTabUrl(currentHref: string, tab: ActiveTab): string {
  const url = new URL(currentHref);
  url.searchParams.set('tab', tab);
  return `${url.pathname}${url.search}${url.hash}`;
}

