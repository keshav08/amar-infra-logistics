'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import type { UserProfile, UserRole } from '@/types';
import { dbStore } from '@/lib/db-store';
import { seesStockCard } from '@/lib/transport-dept';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import {
  LayoutDashboard,
  ClipboardList,
  FileSpreadsheet,
  FilePlus2,
  Truck,
  FileUp,
  CreditCard,
  UserCheck,
  Package,
  ReceiptIndianRupee,
  Warehouse,
  Telescope,
  Route,
  ListChecks,
} from 'lucide-react';
import { badgeText } from '@/lib/badges';

export type ActiveTab = 'checks' | 'explore' | 'lifecycle' | 'dashboard' | 'requirements' | 'pos' | 'challan' | 'grn' | 'stock' | 'invoice' | 'payments' | 'users';

// Visible options for each role, strictly adhering to the Master Owner Sequence:
// 1. Dashboard -> 2. Requirements -> 3. POs -> 4. Add Challan -> 5. GRN -> 6. Upload Invoice -> 7. Payments -> 8. Users (Approvers only)
// Stock (client 11 Dec, item 2.5) is for the Director, Purchase Heads and T.D accounts: a purchaser outside T.D does
// not get it (see tabsForAccount), and a site engineer never does.
export const ROLE_VISIBLE_TABS: Record<UserRole, ActiveTab[]> = {
  director: ['dashboard', 'requirements', 'lifecycle', 'pos', 'challan', 'grn', 'stock', 'invoice', 'payments', 'users'],
  // A site login sees only Requirement and GRN (Karan, 30 Nov voice note): POs are received on the GRN tab
  site_engineer: ['requirements', 'grn'],
  purchase_head: ['requirements', 'pos', 'challan', 'grn', 'stock', 'invoice', 'payments', 'users'],
  purchaser: ['requirements', 'pos', 'challan', 'grn', 'stock', 'invoice', 'payments'],
  // Sees everything, payments included, and changes nothing (Sunny, 23 Dec); accounts stay the Director's
  viewer: ['dashboard', 'requirements', 'pos', 'challan', 'grn', 'stock', 'invoice', 'payments'],
  // Its own tabs and no other (Sunny, 25 and 27 Dec): what to check, every record, and each requirement from start to finish
  explorer: ['checks', 'explore', 'lifecycle'],
};

/** All that the person who buys only diesel sees: no challan, GRN or stock (Karan, 25 Dec). */
const DIESEL_BUYER_TABS: ActiveTab[] = ['requirements', 'pos', 'invoice', 'payments'];

/**
 * The tabs one account sees: its role's, less Stock for anyone who does not see Head Office stock; four for the person
 * who buys only diesel.
 */
export function tabsForAccount(role: UserRole, account?: Parameters<typeof seesStockCard>[0] & Parameters<typeof buysOnlyDiesel>[0]): ActiveTab[] {
  const tabs = ROLE_VISIBLE_TABS[role] || [];
  if (account && account.role === role && buysOnlyDiesel(account)) return tabs.filter((tab) => DIESEL_BUYER_TABS.includes(tab));
  return tabs.filter((tab) => tab !== 'stock' || seesStockCard(account ?? { id: '', role }));
}

/** The signed-in account as the store holds it, with the Transport Department settings the Director gave it. */
export const storedAccount = (user: Pick<UserProfile, 'id' | 'role'> & Partial<UserProfile>): Pick<UserProfile, 'id' | 'role'> & Partial<UserProfile> =>
  dbStore.getUsers().find((u) => u.id === user.id) ?? user;

/** The most buttons the phone bar shows; more do not fit at 390 px without cutting labels. */
export const PHONE_NAV_MAX = 5;

/** Tabs that share one button on the phone bar, with a switch at the top of the page between them. */
export const PHONE_NAV_GROUPS = [
  // The Director's Lifecycle (Sunny, 25 Dec) sits beside the requirements it follows
  { id: 'needs', tabs: ['requirements', 'lifecycle'] as ActiveTab[] },
  { id: 'orders', tabs: ['pos', 'challan'] as ActiveTab[] },
  // "GRN | Stock" (client 11 Dec, B2): the Director already has five buttons
  { id: 'store', tabs: ['grn', 'stock'] as ActiveTab[] },
  { id: 'bills', tabs: ['invoice', 'payments'] as ActiveTab[] },
] as const;

export type PhoneNavGroupId = (typeof PHONE_NAV_GROUPS)[number]['id'];

/** One button on the phone bar: a single tab, or a group of tabs. */
export interface PhoneNavEntry {
  key: ActiveTab | PhoneNavGroupId;
  /** The visible tabs behind this button, in the Owner sequence. */
  tabs: ActiveTab[];
}

/**
 * The phone bar for a set of allowed tabs: grouped tabs share one button (a group with only one
 * allowed tab keeps that tab's own button), and if that is still more than PHONE_NAV_MAX buttons,
 * Users moves to the account menu. Access stays decided by ROLE_VISIBLE_TABS alone.
 */
export function phoneNavEntries(allowedTabs: ActiveTab[]): { entries: PhoneNavEntry[]; inAccountMenu: ActiveTab[] } {
  const entries: PhoneNavEntry[] = [];
  for (const tab of allowedTabs) {
    const group = PHONE_NAV_GROUPS.find((g) => g.tabs.includes(tab));
    if (!group) {
      entries.push({ key: tab, tabs: [tab] });
      continue;
    }
    if (entries.some((e) => e.key === group.id || e.tabs.some((t) => group.tabs.includes(t)))) continue;
    const members = group.tabs.filter((t) => allowedTabs.includes(t));
    entries.push(members.length > 1 ? { key: group.id, tabs: members } : { key: tab, tabs: [tab] });
  }
  const inAccountMenu: ActiveTab[] = [];
  if (entries.length > PHONE_NAV_MAX && entries.some((e) => e.key === 'users')) {
    inAccountMenu.push('users');
    entries.splice(entries.findIndex((e) => e.key === 'users'), 1);
  }
  return { entries, inAccountMenu };
}

/** The phone group a tab belongs to, if its group has more than one tab for this user. */
export function phoneGroupOf(tab: ActiveTab, allowedTabs: ActiveTab[]): PhoneNavEntry | undefined {
  return phoneNavEntries(allowedTabs).entries.find((e) => e.tabs.length > 1 && e.tabs.includes(tab));
}

export { badgeText };

interface BottomNavProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  pendingRequirementsCount?: number;
  pendingPOsCount?: number;
  pendingPaymentsCount?: number;
  pendingChallansCount?: number;
  pendingReceiptsCount?: number;
  /** Received lots waiting for the vendor's invoice. */
  pendingInvoicesCount?: number;
  pendingUsersCount?: number;
}

export function BottomNav({
  activeTab,
  onTabChange,
  pendingRequirementsCount = 0,
  pendingPOsCount = 0,
  pendingPaymentsCount = 0,
  pendingChallansCount = 0,
  pendingReceiptsCount = 0,
  pendingInvoicesCount = 0,
  pendingUsersCount = 0,
}: BottomNavProps) {
  const { t } = useLanguage();
  const { currentUser } = useAuth();
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  // Master sequence of tabs (Owner lifecycle sequence)
  const masterNavItems = [
    { id: 'checks' as ActiveTab, label: t('nav_checks'), shortLabel: t('nav_short_checks'), icon: ListChecks },
    { id: 'explore' as ActiveTab, label: t('nav_explore'), shortLabel: t('nav_short_explore'), icon: Telescope },
    { id: 'lifecycle' as ActiveTab, label: t('nav_lifecycle'), shortLabel: t('nav_short_lifecycle'), icon: Route },
    { id: 'dashboard' as ActiveTab, label: t('nav_dashboard'), shortLabel: t('nav_short_dashboard'), icon: LayoutDashboard },
    { id: 'requirements' as ActiveTab, label: t('nav_requirements'), shortLabel: t('nav_short_requirements'), icon: ClipboardList, badge: pendingRequirementsCount },
    { id: 'pos' as ActiveTab, label: t('nav_pos'), shortLabel: t('nav_short_pos'), icon: FileSpreadsheet, badge: pendingPOsCount },
    { id: 'challan' as ActiveTab, label: t('nav_challan'), shortLabel: t('nav_short_challan'), icon: FilePlus2, badge: pendingChallansCount },
    { id: 'grn' as ActiveTab, label: t('nav_grn'), shortLabel: t('nav_short_grn'), icon: Truck, badge: pendingReceiptsCount },
    { id: 'stock' as ActiveTab, label: t('nav_stock'), shortLabel: t('nav_short_stock'), icon: Warehouse },
    { id: 'invoice' as ActiveTab, label: t('nav_invoice'), shortLabel: t('nav_short_invoice'), icon: FileUp, badge: pendingInvoicesCount },
    { id: 'payments' as ActiveTab, label: t('nav_payments'), shortLabel: t('nav_short_payments'), icon: CreditCard, badge: pendingPaymentsCount },
    { id: 'users' as ActiveTab, label: t('nav_users'), shortLabel: t('nav_short_users'), icon: UserCheck, badge: pendingUsersCount },
  ];

  // Filter visible tabs strictly according to role while preserving the exact Owner sequence
  // Use 'director' during SSR/hydration so server and initial client render match, then switch to currentUser.role after mount
  const effectiveRole = mounted ? currentUser.role : 'director';
  const allowedTabs = mounted ? tabsForAccount(currentUser.role, storedAccount(currentUser)) : ROLE_VISIBLE_TABS[effectiveRole] || ROLE_VISIBLE_TABS.director;
  const itemFor = (tab: ActiveTab) => masterNavItems.find((item) => item.id === tab)!;
  const navItems = allowedTabs.map(itemFor);

  // Phone bar: at most five buttons, grouped tabs share one
  const groupLook: Record<PhoneNavGroupId, { label: string; icon: typeof Package }> = {
    needs: { label: t('nav_short_requirements'), icon: ClipboardList },
    orders: { label: t('nav_short_orders'), icon: Package },
    store: { label: t('nav_short_grn'), icon: Truck },
    bills: { label: t('nav_short_bills'), icon: ReceiptIndianRupee },
  };
  const phoneItems = phoneNavEntries(allowedTabs).entries.map((entry) => {
    if (entry.tabs.length === 1) {
      const item = itemFor(entry.tabs[0]);
      return { ...item, key: entry.key, tabs: entry.tabs, label: item.label };
    }
    const look = groupLook[entry.key as PhoneNavGroupId];
    const members = entry.tabs.map(itemFor);
    return {
      key: entry.key,
      tabs: entry.tabs,
      id: entry.tabs[0],
      label: `${look.label}: ${members.map((m) => m.label).join(', ')}`,
      shortLabel: look.label,
      icon: look.icon,
      badge: members.reduce((sum, m) => sum + (m.badge ?? 0), 0),
      subLabels: members.map((m) => m.shortLabel),
    };
  });

  // A group button reopens the sub-tab last used in that group
  const lastInGroup = useRef<Partial<Record<string, ActiveTab>>>({});
  useEffect(() => {
    const group = PHONE_NAV_GROUPS.find((g) => g.tabs.includes(activeTab));
    if (group) lastInGroup.current[group.id] = activeTab;
  }, [activeTab]);

  const renderBadge = (count: number | undefined) =>
    mounted && count !== undefined && count > 0 ? (
      <span className="absolute -top-2 -right-3 min-w-5 h-5 px-1 rounded-full leading-none bg-rose-500 text-white text-xs font-bold flex items-center justify-center">
        {badgeText(count)}
      </span>
    ) : null;

  const buttonClass = (isActive: boolean) =>
    `relative flex flex-col items-center justify-center flex-1 h-full py-1 transition-colors group min-h-[44px] active:scale-95 touch-manipulation ${
      isActive ? 'text-teal-600 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
    }`;

  const renderInner = (Icon: typeof Package, isActive: boolean, badge: number | undefined, shortLabel: string) => (
    <>
      {isActive && <span className="absolute top-0 w-8 sm:w-10 h-0.5 rounded-full bg-teal-600 dark:bg-teal-400" />}
      <div className="relative">
        <Icon aria-hidden="true" className={`w-5 h-5 ${isActive ? 'stroke-[2.5]' : ''}`} />
        {renderBadge(badge)}
      </div>
      <span className={`text-xs mt-1 truncate max-w-full ${isActive ? 'font-bold' : 'font-medium'}`}>{shortLabel}</span>
    </>
  );

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-950/95 border-t border-slate-200 dark:border-slate-800 backdrop-blur-lg pb-safe select-none shadow-[0_-4px_12px_rgba(0,0,0,0.05)]"
    >
      {/* Phone: at most five buttons */}
      <div className="flex sm:hidden items-center justify-between h-16 px-1">
        {phoneItems.map((item) => {
          const isActive = item.tabs.includes(activeTab);
          const groupId = item.tabs.length > 1 ? (item.key as PhoneNavGroupId) : null;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                if (isActive) return;
                const remembered = groupId ? lastInGroup.current[groupId] : undefined;
                onTabChange(remembered && item.tabs.includes(remembered) ? remembered : item.tabs[0]);
              }}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.label}
              data-subtabs={'subLabels' in item ? item.subLabels?.join('|') : undefined}
              className={`${buttonClass(isActive)} min-w-0`}
            >
              {renderInner(item.icon, isActive, item.badge, item.shortLabel)}
            </button>
          );
        })}
      </div>

      {/* Wider screens: every tab has its own button */}
      <div className="hidden sm:flex max-w-7xl mx-auto px-2 items-center justify-around h-16">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.label}
              className={`${buttonClass(isActive)} min-w-[64px]`}
            >
              {renderInner(item.icon, isActive, item.badge, item.shortLabel)}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * On a phone, the switch at the top of a page whose tab shares a bottom-bar button with another
 * (POs and Challans, Invoices and Payments). Shows nothing on wider screens or for a single tab.
 */
export function PhoneSectionSwitch({
  activeTab,
  onTabChange,
  badges,
}: {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  badges: Partial<Record<ActiveTab, number>>;
}) {
  const { t } = useLanguage();
  const { currentUser } = useAuth();
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  if (!mounted) return null;
  const allowedTabs = tabsForAccount(currentUser.role, storedAccount(currentUser));
  const group = phoneGroupOf(activeTab, allowedTabs);
  if (!group) return null;
  const labels: Partial<Record<ActiveTab, string>> = {
    requirements: t('nav_short_requirements'),
    lifecycle: t('nav_short_lifecycle'),
    pos: t('nav_short_pos'),
    challan: t('nav_short_challan'),
    grn: t('nav_short_grn'),
    stock: t('nav_short_stock'),
    invoice: t('nav_short_invoice'),
    payments: t('nav_short_payments'),
  };
  return (
    <div
      role="tablist"
      aria-label="Section"
      className="sm:hidden mb-3 flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-line"
    >
      {group.tabs.map((tab) => {
        const isActive = tab === activeTab;
        const count = badges[tab] ?? 0;
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-section-tab={tab}
            onClick={() => !isActive && onTabChange(tab)}
            className={`flex-1 min-h-[36px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
              isActive
                ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-300 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <span>{labels[tab] ?? tab}</span>
            {count > 0 && (
              <span className="min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-xs font-bold leading-none flex items-center justify-center">
                {badgeText(count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
