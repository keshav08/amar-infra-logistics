'use client';

import React from 'react';
import { useLanguage } from '@/context/LanguageContext';
import {
  LayoutDashboard,
  ClipboardList,
  FileSpreadsheet,
  Truck,
  CreditCard,
  Fuel,
} from 'lucide-react';

export type ActiveTab = 'dashboard' | 'requirements' | 'pos' | 'grn' | 'payments' | 'consumption';

interface BottomNavProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  pendingRequirementsCount?: number;
  pendingPaymentsCount?: number;
}

export function BottomNav({
  activeTab,
  onTabChange,
  pendingRequirementsCount = 0,
  pendingPaymentsCount = 0,
}: BottomNavProps) {
  const { t } = useLanguage();

  const navItems: { id: ActiveTab; label: string; icon: React.ElementType; badge?: number }[] = [
    { id: 'dashboard', label: t('nav_dashboard'), icon: LayoutDashboard },
    { id: 'requirements', label: t('nav_requirements'), icon: ClipboardList, badge: pendingRequirementsCount },
    { id: 'pos', label: t('nav_pos'), icon: FileSpreadsheet },
    { id: 'grn', label: t('nav_grn'), icon: Truck },
    { id: 'payments', label: t('nav_payments'), icon: CreditCard, badge: pendingPaymentsCount },
    { id: 'consumption', label: t('nav_consumption'), icon: Fuel },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-950/95 border-t border-slate-200 dark:border-slate-800 backdrop-blur-lg pb-safe select-none shadow-[0_-4px_12px_rgba(0,0,0,0.05)]">
      <div className="max-w-7xl mx-auto px-1 sm:px-2 flex items-center justify-around h-16">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;

          return (
            <button
              key={item.id}
              onClick={() => onTabChange(item.id)}
              className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 transition-all group min-h-[44px] active:scale-95 touch-manipulation ${
                isActive ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {/* Active Tab Glow Pill */}
              {isActive && (
                <span className="absolute top-0 w-8 sm:w-10 h-1 rounded-full bg-amber-500 shadow-lg shadow-amber-500/50" />
              )}

              <div className="relative">
                <Icon
                  className={`w-5 h-5 transition-transform duration-200 ${
                    isActive ? 'scale-110 stroke-[2.5]' : 'group-hover:scale-105'
                  }`}
                />
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center shadow-md animate-pulse">
                    {item.badge}
                  </span>
                )}
              </div>

              <span
                className={`text-[9px] min-[380px]:text-[10px] mt-1 font-medium tracking-tight truncate max-w-[52px] min-[380px]:max-w-[64px] ${
                  isActive ? 'font-bold text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

