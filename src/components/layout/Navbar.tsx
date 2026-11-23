'use client';

import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useRealtime } from '@/context/RealtimeContext';
import { offlineSyncManager } from '@/lib/offline-sync';
import { UserRole } from '@/types';
import {
  Bell,
  Sun,
  Moon,
  Globe,
  HardHat,
  ShieldAlert,
  Wifi,
  WifiOff,
  UserCheck,
  CheckCircle2,
  X,
  Settings,
} from 'lucide-react';
import { formatDateTime } from '@/lib/utils';

interface NavbarProps {
  onOpenAdmin: () => void;
}

export function Navbar({ onOpenAdmin }: NavbarProps) {
  const { currentUser, switchRole, demoUsers } = useAuth();
  const { language, toggleLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { notifications, unreadCount, markAsRead, markAllAsRead, openPopupForRequirement } = useRealtime();

  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [showRoleDropdown, setShowRoleDropdown] = useState<boolean>(false);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);

  React.useEffect(() => {
    setIsOnline(offlineSyncManager.isOnline());
    return offlineSyncManager.subscribe((online) => setIsOnline(online));
  }, []);

  const getRoleBadgeColor = (role: UserRole) => {
    switch (role) {
      case 'director':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
      case 'purchaser':
        return 'bg-blue-500/15 text-blue-400 border-blue-500/30';
      case 'site_engineer':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
      case 'store_accounts':
        return 'bg-purple-500/15 text-purple-400 border-purple-500/30';
    }
  };

  const getRoleDisplayName = (role: UserRole) => {
    switch (role) {
      case 'director':
        return t('role_director');
      case 'purchaser':
        return t('role_purchaser');
      case 'site_engineer':
        return t('role_site_engineer');
      case 'store_accounts':
        return t('role_store_accounts');
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/90 backdrop-blur-md text-slate-900 dark:text-slate-100 transition-colors">
      <div className="max-w-7xl mx-auto px-2.5 sm:px-6 h-16 flex items-center justify-between gap-1.5 sm:gap-2">
        {/* Brand */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500 shadow-lg shadow-amber-500/10 shrink-0">
            <HardHat className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="font-black text-base sm:text-lg tracking-wider text-slate-900 dark:text-slate-100 font-sans whitespace-nowrap">
                AMAR <span className="text-amber-500 font-black">INFRA</span>
              </span>
              <span className="hidden min-[380px]:inline-block text-[9px] sm:text-[10px] uppercase font-bold tracking-widest px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 whitespace-nowrap">
                SITEPROCURE
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:block leading-tight font-medium truncate">
              Amar Infrastructure &amp; Logistics • Site Procurement
            </p>
          </div>
        </div>

        {/* Right Action Icons & Controls */}
        <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
          {/* Online/Offline Status Pill */}
          <div
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
              isOnline
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800/60'
                : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border-rose-300 dark:border-rose-800/60 animate-pulse'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? t('online') : t('offline')}</span>
          </div>

          {/* Language Toggle (EN / HI) */}
          <button
            onClick={toggleLanguage}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[44px] justify-center active:scale-95"
            title="Toggle English / हिन्दी"
          >
            <Globe className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
            <span className="text-[11px] sm:text-xs">{language === 'en' ? 'हिन्दी' : 'EN'}</span>
          </button>

          {/* Theme Toggle (Dark / Light) */}
          <button
            onClick={toggleTheme}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center cursor-pointer active:scale-95"
            title={theme === 'dark' ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-500" />
            ) : (
              <Moon className="w-4 h-4 text-blue-600" />
            )}
          </button>

          {/* Admin Settings Button */}
          <button
            onClick={onOpenAdmin}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-amber-500 transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center active:scale-95"
            title="Manage Sites, Vendors & SLA"
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Notification Bell */}
          <div className="relative">
            <button
              onClick={() => setShowNotifications(!showNotifications)}
              className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center active:scale-95"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-rose-500 text-white text-[9px] sm:text-[10px] font-bold flex items-center justify-center animate-bounce shadow-md">
                  {unreadCount}
                </span>
              )}
            </button>

            {/* Notification Flyout Menu */}
            {showNotifications && (
              <div className="absolute right-0 mt-2 w-[calc(100vw-24px)] min-[420px]:w-88 sm:w-96 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3.5 sm:p-4 z-50 text-slate-900 dark:text-slate-100">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm">{t('notification_center')}</span>
                    {unreadCount > 0 && (
                      <span className="text-[10px] bg-rose-500/20 text-rose-500 dark:text-rose-400 px-2 py-0.5 rounded-full border border-rose-500/30">
                        {unreadCount} new
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllAsRead}
                        className="text-xs text-amber-600 dark:text-amber-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                    <button
                      onClick={() => setShowNotifications(false)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 mt-2 space-y-1">
                  {notifications.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      No notifications yet
                    </div>
                  ) : (
                    notifications.map((notif) => (
                      <div
                        key={notif.id}
                        onClick={() => {
                          markAsRead(notif.id);
                          if (notif.data && notif.type === 'NEW_REQUIREMENT') {
                            openPopupForRequirement(notif.data as any);
                            setShowNotifications(false);
                          }
                        }}
                        className={`p-2.5 rounded-xl transition-all cursor-pointer ${
                          notif.read ? 'bg-transparent opacity-75' : 'bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800/80 border-l-2 border-amber-500'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{notif.title}</p>
                          <span className="text-[10px] text-slate-500 whitespace-nowrap">
                            {formatDateTime(notif.timestamp)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">{notif.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Quick Demo Role Switcher */}
          <div className="relative">
            <button
              onClick={() => setShowRoleDropdown(!showRoleDropdown)}
              className={`flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all min-h-[38px] sm:min-h-[40px] active:scale-95 ${getRoleBadgeColor(
                currentUser.role
              )}`}
            >
              <div className="w-2 h-2 rounded-full bg-current animate-pulse shrink-0" />
              <div className="text-left hidden sm:block">
                <span className="block font-bold leading-none">{currentUser.name.split(' ')[0]}</span>
                <span className="text-[10px] opacity-80 leading-none">{getRoleDisplayName(currentUser.role)}</span>
              </div>
              <span className="sm:hidden font-black text-[11px]">{currentUser.role.substring(0, 3).toUpperCase()}</span>
            </button>

            {/* Role Switcher Menu */}
            {showRoleDropdown && (
              <div className="absolute right-0 mt-2 w-[calc(100vw-24px)] min-[420px]:w-64 max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-2 z-50 text-slate-900 dark:text-slate-100">
                <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  Switch Active Role (Demo)
                </div>
                <div className="mt-1 space-y-1">
                  {demoUsers.map((u) => {
                    const isSelected = u.role === currentUser.role;
                    return (
                      <button
                        key={u.id}
                        onClick={() => {
                          switchRole(u.role);
                          setShowRoleDropdown(false);
                        }}
                        className={`w-full text-left px-3 py-2.5 rounded-xl text-xs flex items-center justify-between transition-colors ${
                          isSelected
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold border border-amber-500/30'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div>
                          <div className="font-semibold">{u.name}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">{getRoleDisplayName(u.role)}</div>
                        </div>
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-amber-500" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

