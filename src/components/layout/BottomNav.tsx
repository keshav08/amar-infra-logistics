'use client';

import React, { useSyncExternalStore } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { UserRole } from '@/types';
import {
  LayoutDashboard,
  ClipboardList,
  FileSpreadsheet,
  FilePlus2,
  Truck,
  FileUp,
  CreditCard,
  UserCheck,
} from 'lucide-react';

export type ActiveTab = 'dashboard' | 'requirements' | 'pos' | 'challan' | 'grn' | 'invoice' | 'payments' | 'users';

// Visible options for each role, strictly adhering to the Master Owner Sequence:
// 1. Dashboard -> 2. Requirements -> 3. POs -> 4. Add Challan -> 5. GRN -> 6. Upload Invoice -> 7. Payments -> 8. Users (Approvers only)
export const ROLE_VISIBLE_TABS: Record<UserRole, ActiveTab[]> = {
  director: ['dashboard', 'requirements', 'pos', 'challan', 'grn', 'invoice', 'payments', 'users'],
  site_engineer: ['requirements', 'pos', 'grn'],
  purchase_head: ['requirements', 'pos', 'challan', 'grn', 'invoice', 'payments', 'users'],
  purchaser: ['requirements', 'pos', 'challan', 'grn', 'invoice', 'payments'],
};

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
    { id: 'dashboard' as ActiveTab, label: t('nav_dashboard'), shortLabel: t('nav_short_dashboard'), icon: LayoutDashboard },
    { id: 'requirements' as ActiveTab, label: t('nav_requirements'), shortLabel: t('nav_short_requirements'), icon: ClipboardList, badge: pendingRequirementsCount },
    { id: 'pos' as ActiveTab, label: t('nav_pos'), shortLabel: t('nav_short_pos'), icon: FileSpreadsheet, badge: pendingPOsCount },
    { id: 'challan' as ActiveTab, label: t('nav_challan'), shortLabel: t('nav_short_challan'), icon: FilePlus2, badge: pendingChallansCount },
    { id: 'grn' as ActiveTab, label: t('nav_grn'), shortLabel: t('nav_short_grn'), icon: Truck, badge: pendingReceiptsCount },
    { id: 'invoice' as ActiveTab, label: t('nav_invoice'), shortLabel: t('nav_short_invoice'), icon: FileUp, badge: pendingInvoicesCount },
    { id: 'payments' as ActiveTab, label: t('nav_payments'), shortLabel: t('nav_short_payments'), icon: CreditCard, badge: pendingPaymentsCount },
    { id: 'users' as ActiveTab, label: t('nav_users'), shortLabel: t('nav_short_users'), icon: UserCheck, badge: pendingUsersCount },
  ];

  // Filter visible tabs strictly according to role while preserving the exact Owner sequence
  // Use 'director' during SSR/hydration so server and initial client render match, then switch to currentUser.role after mount
  const effectiveRole = mounted ? currentUser.role : 'director';
  const allowedTabs = ROLE_VISIBLE_TABS[effectiveRole] || ROLE_VISIBLE_TABS.director;
  const navItems = masterNavItems.filter((item) => allowedTabs.includes(item.id));

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-950/95 border-t border-slate-200 dark:border-slate-800 backdrop-blur-lg pb-safe select-none shadow-[0_-4px_12px_rgba(0,0,0,0.05)]"
    >
      <div className="max-w-7xl mx-auto px-1 sm:px-2 flex items-center justify-between sm:justify-around h-16 overflow-x-auto no-scrollbar snap-x">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.label}
              className={`relative flex flex-col items-center justify-center flex-1 min-w-[54px] sm:min-w-[64px] h-full py-1 snap-start transition-all group min-h-[44px] active:scale-95 touch-manipulation ${
                isActive ? 'text-teal-600 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {/* Active Tab Indicator */}
              {isActive && (
                <span className="absolute top-0 w-8 sm:w-10 h-0.5 rounded-full bg-teal-600 dark:bg-teal-400" />
              )}

              <div className="relative">
                <Icon
                  aria-hidden="true"
                  className={`w-5 h-5 transition-transform duration-200 ${
                    isActive ? 'scale-110 stroke-[2.5]' : 'group-hover:scale-105'
                  }`}
                />
                {mounted && item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute -top-2 -right-3 min-w-5 h-5 px-1 rounded-full leading-none bg-rose-500 text-white text-xs font-black flex items-center justify-center shadow-md animate-pulse">
                    {item.badge}
                  </span>
                )}
              </div>

              <span
                className={`text-xs mt-1 font-medium tracking-tighter truncate max-w-full ${
                  isActive ? 'font-bold text-teal-600 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

