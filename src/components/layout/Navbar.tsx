'use client';

import React, { useState, useSyncExternalStore, useRef, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useTheme } from '@/context/ThemeContext';
import { useRealtime, type AppNotification } from '@/context/RealtimeContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { isPushOn, turnPushOn } from '@/lib/push-client';
import { PeriodFilterControl } from '@/components/common/PeriodFilterControl';
import { UserRole } from '@/types';
import {
  Bell,
  BellRing,
  MessageSquare,
  MessageSquareOff,
  Sun,
  Moon,
  Globe,
  X,
  Settings,
  LogIn,
  LogOut,
  Search,
  Pencil,
  Check,
  KeyRound,
  UserCheck,
} from 'lucide-react';
import { PinDialog } from '@/components/auth/PinDialog';
import { badgeText } from '@/lib/badges';
import { useToast } from '@/context/ToastContext';
import { formatDateTime, formatRelativeTime, getInitials } from '@/lib/utils';

interface NavbarProps {
  onOpenAdmin: () => void;
  onOpenSearch?: () => void;
  /** Opens the screen a tapped notification is about. */
  onOpenNotification?: (notification: AppNotification) => void;
  /** Given when the phone's bottom bar has no room for Users: the account menu links to it instead. */
  onOpenUsers?: () => void;
  /** Sign-ups waiting for this user, shown beside that link. */
  pendingUsersCount?: number;
}

export function Navbar({ onOpenAdmin, onOpenSearch, onOpenNotification, onOpenUsers, pendingUsersCount = 0 }: NavbarProps) {
  const { currentUser, logout, setIsLoginModalOpen, updateProfile } = useAuth();
  const { language, toggleLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    popupsMuted,
    setPopupsMuted,
  } = useRealtime();

  const [activeMenu, setActiveMenu] = useState<'period' | 'notifications' | 'profile' | null>(null);
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isChangingPin, setIsChangingPin] = useState(false);
  const { showToast } = useToast();
  const [editName, setEditName] = useState(currentUser.name);
  const [editPhone, setEditPhone] = useState(currentUser.phone);
  const [profileError, setProfileError] = useState('');
  const showRoleDropdown = activeMenu === 'profile';
  const showNotifications = activeMenu === 'notifications';
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  useEffect(() => {
    if (!activeMenu) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setActiveMenu(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [activeMenu]);

  useModalDismiss({
    isOpen: activeMenu !== null,
    onDismiss: () => setActiveMenu(null),
    modalId: 'navbar-active-menu',
    priority: 12,
  });
  const [pushEnabled, setPushEnabled] = useState<boolean>(false);
  const [pushMessage, setPushMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    void isPushOn().then((on) => {
      if (!cancelled) setPushEnabled(on);
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const handleEnablePush = async () => {
    setPushMessage('');
    const result = await turnPushOn();
    if (result.ok) {
      setPushEnabled(true);
      setPushMessage('Alerts are on for this phone. You will be told even when the app is closed.');
    } else {
      setPushMessage(result.message);
    }
  };

  const getRoleBadgeColor = (role: UserRole) => {
    switch (role) {
      case 'director':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
      case 'site_engineer':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
      case 'purchase_head':
        return 'bg-teal-500/15 text-teal-400 border-teal-500/30';
      case 'purchaser':
        return 'bg-blue-500/15 text-blue-400 border-blue-500/30';
      case 'viewer':
      case 'explorer':
        return 'bg-slate-500/15 text-slate-500 dark:text-slate-300 border-slate-500/30';
    }
  };

  const getRoleDisplayName = (role: UserRole) => {
    switch (role) {
      case 'director':
        return t('role_director');
      case 'site_engineer':
        return t('role_site_engineer');
      case 'purchase_head':
        return t('role_purchase_head');
      case 'purchaser':
        return t('role_purchaser');
      case 'viewer':
        return t('role_viewer');
      case 'explorer':
        return t('role_explorer');
    }
  };

  return (
    <>
    {isChangingPin && (
      <PinDialog mode="change" onClose={() => setIsChangingPin(false)} onDone={(message) => showToast(message, 'success')} />
    )}
    <header className="relative z-40 w-full border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/90 backdrop-blur-md text-slate-900 dark:text-slate-100 transition-colors">
      <div className="max-w-7xl mx-auto px-2.5 sm:px-6 h-16 flex items-center justify-between gap-1.5 sm:gap-2">
        {/* Brand */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <div className="rounded-xl bg-white px-1.5 sm:px-2 py-1 border border-slate-200 dark:border-slate-700 shadow-xs shrink-0 flex items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/amar-icon.png"
              alt="Amar Infrastructure & Logistics"
              className="h-7 w-7 object-contain min-[420px]:hidden"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/amar-logo.png"
              alt="Amar Infrastructure & Logistics"
              className="hidden min-[420px]:block h-7 sm:h-9 w-auto object-contain"
            />
          </div>
          {/* The name beside the logo only where the header has room: on a tablet it pushed the bell and account menu off
              screen (QA 1112, defect 10) */}
          <div className="min-w-0 hidden xl:block">
            <span className="inline-block text-xs font-bold px-1.5 py-0.5 rounded bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20 whitespace-nowrap">
              SiteProcure
            </span>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-tight font-medium truncate mt-0.5">
              Site Procurement &amp; Logistics
            </p>
          </div>
        </div>

        {/* Right Action Icons & Controls */}
        <div ref={headerMenuRef} className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Global Command Search Trigger */}
          {onOpenSearch && (
            <button
              type="button"
              onClick={() => {
                setActiveMenu(null);
                onOpenSearch();
              }}
              aria-label="Quick Search"
              className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-teal-500/40 bg-slate-100 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] justify-center active:scale-95"
              title="Quick Search (Ctrl/⌘ + K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden lg:inline text-xs font-mono text-slate-400">⌘K</span>
            </button>
          )}
          {/* Global Period Filter Control */}
          <PeriodFilterControl
            isOpen={activeMenu === 'period'}
            onToggle={() => setActiveMenu((prev) => (prev === 'period' ? null : 'period'))}
            onClose={() => setActiveMenu(null)}
          />

          {/* Language Toggle (EN / HI) - Desktop/Tablet */}
          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={(mounted ? language : 'en') === 'en' ? 'Switch language to Hindi' : 'Switch language to English'}
            className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[40px] min-w-[44px] justify-center active:scale-95"
            title="Toggle English / हिन्दी"
          >
            <Globe className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span className="text-xs">{(mounted ? language : 'en') === 'en' ? 'हिन्दी' : 'EN'}</span>
          </button>

          {/* Theme Toggle (Dark / Light) - Desktop/Tablet */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={(mounted ? theme : 'light') === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="hidden sm:flex p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[40px] min-w-[40px] items-center justify-center cursor-pointer active:scale-95"
            title={(mounted ? theme : 'light') === 'dark' ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {(mounted ? theme : 'light') === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-600" />
            )}
          </button>

          {/* Admin Settings Button (Director Only) - Desktop/Tablet */}
          {mounted && currentUser.role === 'director' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              aria-label="Manage Sites, Vendors & SLA"
              className="hidden sm:flex p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 transition-all min-h-[40px] min-w-[40px] items-center justify-center active:scale-95"
              title="Manage Sites, Vendors & SLA"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}

          {/* Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setActiveMenu((prev) => (prev === 'notifications' ? null : 'notifications'))}
              aria-label={mounted && unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
              aria-expanded={showNotifications}
              className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-all min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center active:scale-95"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {mounted && unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full leading-none bg-rose-500 text-white text-xs font-bold flex items-center justify-center shadow-md">
                  {badgeText(unreadCount)}
                </span>
              )}
            </button>

            {/* Notification Flyout Menu */}
            {showNotifications && (
              <div className="fixed left-3 right-3 top-[68px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3.5 sm:p-4 z-50 text-slate-900 dark:text-slate-100">
                {/* The switches go under the title when they do not fit beside it (the "new" count overlapped them) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-sm truncate">{t('notification_center')}</span>
                    {unreadCount > 0 && (
                      <span className="shrink-0 whitespace-nowrap text-xs bg-rose-500/15 text-rose-600 dark:text-rose-400 px-2 py-0.5 rounded-full">
                        {unreadCount} new
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* On a phone the alerts switch is an icon, so the header stays on one line */}
                    <button
                      type="button"
                      onClick={handleEnablePush}
                      aria-label={pushEnabled ? 'Alerts on' : t('enable_alerts')}
                      title={pushEnabled ? 'Alerts on' : t('enable_alerts')}
                      className={`px-2 py-1 min-h-[30px] rounded-lg text-xs font-bold flex items-center gap-1 border transition-colors ${
                        pushEnabled
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                          : 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20 hover:bg-teal-500/20'
                      }`}
                    >
                      <BellRing className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                      <span className="hidden sm:inline">{pushEnabled ? 'Alerts on' : t('enable_alerts')}</span>
                    </button>
                    {/* Pop-ups on screen for new notices: a user who finds them in the way turns them off */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!popupsMuted}
                      onClick={() => setPopupsMuted(!popupsMuted)}
                      aria-label="Pop-ups for new notices"
                      title={popupsMuted ? 'Pop-ups off: new notices only show here and on the badges' : 'Pop-ups on: tap to turn them off'}
                      data-testid="popups-switch"
                      className={`px-2 py-1 min-h-[30px] rounded-lg text-xs font-bold flex items-center gap-1 border transition-colors ${
                        popupsMuted
                          ? 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30'
                          : 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20 hover:bg-teal-500/20'
                      }`}
                    >
                      {popupsMuted ? <MessageSquareOff className="w-3.5 h-3.5 sm:w-3 sm:h-3" /> : <MessageSquare className="w-3.5 h-3.5 sm:w-3 sm:h-3" />}
                      <span className="hidden sm:inline">{popupsMuted ? 'Pop-ups off' : 'Pop-ups on'}</span>
                    </button>
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllAsRead}
                        className="whitespace-nowrap text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveMenu(null)}
                      aria-label="Close notifications"
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {pushMessage && (
                  <p role="status" className="mt-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-lg px-2.5 py-2">
                    {pushMessage}
                  </p>
                )}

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
                          if (onOpenNotification) {
                            setActiveMenu(null);
                            onOpenNotification(notif);
                          }
                        }}
                        className={`p-2.5 rounded-xl transition-all cursor-pointer ${
                          notif.read ? 'bg-transparent opacity-75' : 'bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800/80 border-l-2 border-amber-500'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {notif.type === 'NEW_SITE_PROPOSAL' && (
                            <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
                              Site approval
                            </span>
                          )}
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{notif.title}</p>
                        </div>
                        <time
                          dateTime={notif.timestamp}
                          title={formatDateTime(notif.timestamp)}
                          className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5"
                        >
                          {formatRelativeTime(notif.timestamp)}
                        </time>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">{notif.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Active Profile & Account Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setActiveMenu((prev) => (prev === 'profile' ? null : 'profile'))}
              aria-label={mounted ? `Account (${currentUser.name})` : 'Account'}
              aria-expanded={showRoleDropdown}
              className={`relative flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all min-h-[38px] sm:min-h-[40px] active:scale-95 ${
                mounted ? getRoleBadgeColor(currentUser.role) : getRoleBadgeColor('director')
              }`}
            >
              <div className="w-2 h-2 rounded-full bg-current animate-pulse shrink-0" />
              {/* Name and role from a laptop up; initials on phones and tablets (QA 1112, defect 10) */}
              <div className="text-left hidden lg:block">
                <span className="block font-bold leading-none">{mounted ? currentUser.name.split(' ')[0] : 'Director'}</span>
                <span className="text-xs opacity-80 leading-none">{mounted ? getRoleDisplayName(currentUser.role) : getRoleDisplayName('director')}</span>
              </div>
              <span className="lg:hidden font-black text-xs">{mounted ? getInitials(currentUser.name) : 'DIR'}</span>
              {/* Phone: sign-ups are waiting behind the Users link in this menu */}
              {mounted && onOpenUsers && pendingUsersCount > 0 && (
                <span aria-hidden="true" className="sm:hidden absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-950" />
              )}
            </button>

            {/* Profile Popover */}
            {showRoleDropdown && (
              <div className="absolute right-0 mt-2 w-[calc(100vw-24px)] min-[420px]:w-72 max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-3 z-50 text-slate-900 dark:text-slate-100 space-y-2.5">
                {isEditingProfile ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setProfileError('');
                      if (!editName.trim()) {
                        setProfileError('Name cannot be empty.');
                        return;
                      }
                      if (editPhone.replace(/\D/g, '').length < 10) {
                        setProfileError('Enter a valid 10-digit contact number.');
                        return;
                      }
                      updateProfile({ name: editName, phone: editPhone });
                      setIsEditingProfile(false);
                    }}
                    className="space-y-2 pb-2 border-b border-slate-200 dark:border-slate-800"
                  >
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Edit My Profile
                    </div>
                    {profileError && (
                      <div className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                        {profileError}
                      </div>
                    )}
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Full Name"
                      aria-label="Edit full name"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold focus:outline-none focus:border-teal-500"
                    />
                    <input
                      type="tel"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="Contact Number"
                      aria-label="Edit contact number"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono focus:outline-none focus:border-teal-500"
                    />
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingProfile(false);
                          setProfileError('');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        <span>Save</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="pb-2 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">
                        {currentUser.name}
                      </div>
                      <div className="text-xs text-teal-600 dark:text-teal-400 font-semibold">
                        {getRoleDisplayName(currentUser.role)}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        {currentUser.phone}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditName(currentUser.name);
                          setEditPhone(currentUser.phone);
                          setProfileError('');
                          setIsEditingProfile(true);
                        }}
                        aria-label="Edit profile"
                        title="Edit Name & Contact"
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveMenu(null);
                          setIsChangingPin(true);
                        }}
                        aria-label="Change my PIN"
                        title="Change my PIN"
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
                {/* Phone: Users lives here when the bottom bar is full */}
                {onOpenUsers && (
                  <button
                    type="button"
                    data-nav-tab="users"
                    onClick={() => {
                      setActiveMenu(null);
                      onOpenUsers();
                    }}
                    className="sm:hidden w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <span className="flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      {t('nav_users')}
                    </span>
                    {pendingUsersCount > 0 && (
                      <span className="min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-xs font-bold leading-none flex items-center justify-center">
                        {badgeText(pendingUsersCount)}
                      </span>
                    )}
                  </button>
                )}
                {/* Mobile Quick Preferences (Language, Theme, Admin) */}
                <div className="flex sm:hidden items-center gap-1.5 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={toggleLanguage}
                    className="flex-1 py-1.5 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    <Globe className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    <span>{(mounted ? language : 'en') === 'en' ? 'हिन्दी' : 'EN'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="flex-1 py-1.5 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    {(mounted ? theme : 'light') === 'dark' ? (
                      <Sun className="w-3.5 h-3.5 text-amber-400" />
                    ) : (
                      <Moon className="w-3.5 h-3.5 text-slate-600" />
                    )}
                    <span>{(mounted ? theme : 'light') === 'dark' ? 'Light' : 'Dark'}</span>
                  </button>
                  {mounted && currentUser.role === 'director' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMenu(null);
                        onOpenAdmin();
                      }}
                      className="flex-1 py-1.5 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1"
                    >
                      <Settings className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      <span>Admin</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMenu(null);
                      setIsLoginModalOpen(true);
                    }}
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 text-xs font-bold flex items-center justify-center gap-1 transition-colors"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Switch Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMenu(null);
                      logout();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center justify-center gap-1 transition-colors"
                    title="Logout"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Logout</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Direct 1-Click Logout Button (Desktop/Tablet; mobile uses popover Logout) */}
          <button
            type="button"
            onClick={() => {
              setActiveMenu(null);
              logout();
            }}
            aria-label="Logout"
            title="Logout"
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold transition-all min-h-[40px] active:scale-95"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden lg:inline">Logout</span>
          </button>
        </div>
      </div>
    </header>
    </>
  );
}

