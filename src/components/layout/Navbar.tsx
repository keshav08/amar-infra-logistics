'use client';

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useRealtime } from '@/context/RealtimeContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { PeriodFilterControl } from '@/components/common/PeriodFilterControl';
import { UserRole, SiteRequirement } from '@/types';
import {
  Bell,
  BellRing,
  Sun,
  Moon,
  Globe,
  HardHat,
  CheckCircle2,
  X,
  Settings,
  LogIn,
  LogOut,
  Download,
  Search,
} from 'lucide-react';
import { formatDateTime } from '@/lib/utils';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface NavbarProps {
  onOpenAdmin: () => void;
  onOpenSearch?: () => void;
}

export function Navbar({ onOpenAdmin, onOpenSearch }: NavbarProps) {
  const { currentUser, switchRole, demoUsers, logout, setIsLoginModalOpen } = useAuth();
  const { language, toggleLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    openPopupForRequirement,
  } = useRealtime();

  const [showRoleDropdown, setShowRoleDropdown] = useState<boolean>(false);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useModalDismiss({
    isOpen: showNotifications,
    onDismiss: () => setShowNotifications(false),
    modalId: 'navbar-notifications-flyout',
    priority: 12,
  });

  useModalDismiss({
    isOpen: showRoleDropdown,
    onDismiss: () => setShowRoleDropdown(false),
    modalId: 'navbar-role-flyout',
    priority: 12,
  });
  const [pushEnabled, setPushEnabled] = useState<boolean>(false);
  const isStrictAuth = process.env.NEXT_PUBLIC_STRICT_AUTH === 'true';

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const handleEnablePush = async () => {
    try {
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;

      let subscriptionPayload: Record<string, unknown> = {
        endpoint: `browser://${currentUser.id}-${Date.now()}`,
      };
      if ('serviceWorker' in navigator && process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        const sub =
          existing ||
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
          }));
        subscriptionPayload = sub.toJSON() as Record<string, unknown>;
      }
      await fetch('/api/notifications/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'subscribe', subscription: subscriptionPayload }),
      });
      setPushEnabled(true);
    } catch {
      // Ignore permission rejection or unsupported browser push manager
    }
  };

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
      case 'project_manager':
        return 'bg-teal-500/15 text-teal-400 border-teal-500/30';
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
      case 'project_manager':
        return 'Project Manager';
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/90 backdrop-blur-md text-slate-900 dark:text-slate-100 transition-colors">
      <div className="max-w-7xl mx-auto px-2.5 sm:px-6 h-16 flex items-center justify-between gap-1.5 sm:gap-2">
        {/* Brand */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-teal-600/15 border border-teal-600/30 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
            <HardHat className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="font-black text-base sm:text-lg tracking-wider text-slate-900 dark:text-slate-100 font-sans whitespace-nowrap">
                AMAR <span className="text-teal-600 dark:text-teal-400 font-black">INFRA</span>
              </span>
              <span className="hidden min-[380px]:inline-block text-[9px] sm:text-[10px] uppercase font-bold tracking-widest px-1.5 py-0.5 rounded bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20 whitespace-nowrap">
                SiteProcure
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:block leading-tight font-medium truncate">
              Amar Infrastructure &amp; Logistics • Site Procurement
            </p>
          </div>
        </div>

        {/* Right Action Icons & Controls */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Install PWA CTA when browser supports installation */}
          {installPrompt && (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold shadow-sm transition-all active:scale-95 min-h-[38px]"
              title="Install Amar Infra App"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('install_app')}</span>
            </button>
          )}
          {/* Global Command Search Trigger */}
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Quick Search"
              className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-teal-500/40 bg-slate-100 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] justify-center active:scale-95"
              title="Quick Search (Ctrl/⌘ + K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline text-[11px] font-mono text-slate-400">⌘K</span>
            </button>
          )}
          {/* Global Period Filter Control */}
          <PeriodFilterControl />

          {/* Language Toggle (EN / HI) */}
          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={language === 'en' ? 'Switch language to Hindi' : 'Switch language to English'}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[44px] justify-center active:scale-95"
            title="Toggle English / हिन्दी"
          >
            <Globe className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span className="text-[11px] sm:text-xs">{language === 'en' ? 'हिन्दी' : 'EN'}</span>
          </button>

          {/* Theme Toggle (Dark / Light) */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center cursor-pointer active:scale-95"
            title={theme === 'dark' ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-600" />
            )}
          </button>

          {/* Admin Settings Button (Director Only) */}
          {currentUser.role === 'director' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              aria-label="Manage Sites, Vendors & SLA"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center active:scale-95"
              title="Manage Sites, Vendors & SLA"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}

          {/* Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowNotifications(!showNotifications)}
              aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
              aria-expanded={showNotifications}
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
                    <button
                      type="button"
                      onClick={handleEnablePush}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 border transition-colors ${
                        pushEnabled
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                          : 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20 hover:bg-teal-500/20'
                      }`}
                    >
                      <BellRing className="w-3 h-3" />
                      <span>{pushEnabled ? 'Alerts On' : t('enable_alerts')}</span>
                    </button>
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllAsRead}
                        className="text-xs text-amber-600 dark:text-amber-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      aria-label="Close notifications"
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
                            openPopupForRequirement(notif.data as SiteRequirement);
                            setShowNotifications(false);
                          }
                        }}
                        className={`p-2.5 rounded-xl transition-all cursor-pointer ${
                          notif.read ? 'bg-transparent opacity-75' : 'bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800/80 border-l-2 border-amber-500'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {notif.type === 'NEW_SITE_PROPOSAL' && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-500 text-slate-950">
                                SITE APPROVAL
                              </span>
                            )}
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{notif.title}</p>
                          </div>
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
              type="button"
              onClick={() => setShowRoleDropdown(!showRoleDropdown)}
              aria-label={`Switch role (${getRoleDisplayName(currentUser.role)})`}
              aria-expanded={showRoleDropdown}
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
                {!isStrictAuth && (
                  <>
                    <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                        Switch Active Role (Demo)
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-tight">
                        1-click preview of role-configured workflows.
                      </p>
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
                  </>
                )}
                <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1.5 px-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowRoleDropdown(false);
                      setIsLoginModalOpen(true);
                    }}
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 text-[11px] font-bold flex items-center justify-center gap-1 transition-colors"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>OTP Login</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowRoleDropdown(false);
                      logout();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-bold flex items-center justify-center gap-1 transition-colors"
                    title="Sign Out"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

