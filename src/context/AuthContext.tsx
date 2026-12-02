'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, UserRole } from '@/types';
import { DEMO_USERS } from '@/lib/seed-data';
import { apiFetch } from '@/lib/api-client';
import { dbStore } from '@/lib/db-store';
import { resolveSessionUser, withStoredScope } from '@/lib/login-user';

interface LoginScopeOptions {
  assigned_site_ids?: string[];
  assigned_materials?: string[];
  reports_to_head_id?: string;
  reports_to_head_name?: string;
}

interface AuthContextType {
  currentUser: UserProfile;
  switchRole: (role: UserRole) => void;
  loginWithPhone: (
    phone: string,
    otp: string,
    role?: UserRole,
    name?: string,
    scope?: LoginScopeOptions
  ) => Promise<boolean>;
  updateProfile: (updates: { name: string; phone: string }) => void;
  logout: () => void;
  isLoggedIn: boolean;
  demoUsers: UserProfile[];
  isLoginModalOpen: boolean;
  setIsLoginModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_STORAGE_KEY = 'siteprocure_auth_user';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserProfile>(DEMO_USERS[0]); // Live Admin: Karan
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const stored = localStorage.getItem(AUTH_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          const matched = DEMO_USERS.find((u) => u.id === parsed.id) || parsed;
          setCurrentUser(matched);
          setIsLoggedIn(true);
        }
      } catch {
        // default to logged out (login landing page)
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const switchRole = (role: UserRole) => {
    const user = DEMO_USERS.find((u) => u.role === role) || {
      id: `user-${role}`,
      name: role.toUpperCase(),
      phone: '+91 99999 88888',
      role,
    };
    setCurrentUser(user);
    setIsLoggedIn(true);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
    if (typeof window !== 'undefined') {
      void apiFetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: user.phone, role, otp: '1234' }),
      }).catch(() => {});
    }
  };

  const loginWithPhone = async (
    phone: string,
    otp: string,
    role?: UserRole,
    name?: string,
    scope?: LoginScopeOptions
  ): Promise<boolean> => {
    if (!otp || otp.trim().length < 4) return false;

    // The stored account is authoritative for identity and scope. A form-supplied
    // scope is only honoured when there is no stored account (first registration).
    const storedUser = role ? resolveSessionUser(dbStore.getUsers(), phone, role) : undefined;

    const applyScope = (base: UserProfile): UserProfile => {
      const merged: UserProfile = {
        ...base,
        name: storedUser ? storedUser.name : name?.trim() || base.name,
        account_status: 'Approved',
      };
      if (storedUser) return withStoredScope(merged, storedUser);
      if (scope?.assigned_site_ids) {
        merged.assigned_site_ids = scope.assigned_site_ids;
        merged.site_id = scope.assigned_site_ids[0] || merged.site_id;
      }
      if (scope?.assigned_materials) {
        merged.assigned_materials = scope.assigned_materials;
      }
      if (scope?.reports_to_head_id !== undefined) {
        merged.reports_to_head_id = scope.reports_to_head_id;
        merged.reports_to_head_name = scope.reports_to_head_name;
      }
      return merged;
    };

    try {
      const res = await apiFetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otp, role, name }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json?.user) {
          // The stored account's id keeps requested_by_id, notifications and scoping consistent;
          // the server only confirms the PIN.
          const resolvedUser = applyScope(storedUser ?? (json.user as UserProfile));
          setCurrentUser(resolvedUser);
          setIsLoggedIn(true);
          setIsLoginModalOpen(false);
          localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(resolvedUser));
          return true;
        }
      }
    } catch {
      // Offline fallback to demo user match
    }

    const cleanDigits = phone.replace(/[^0-9]/g, '');
    const matchedBase: UserProfile = storedUser ?? {
      ...(DEMO_USERS.find((u) => cleanDigits && u.phone.replace(/[^0-9]/g, '').endsWith(cleanDigits.slice(-10))) ||
        (role ? DEMO_USERS.find((u) => u.role === role) : undefined) ||
        DEMO_USERS[0]),
      name: name?.trim() || DEMO_USERS[0].name,
      role: role || DEMO_USERS[0].role,
    };
    const fallbackUser = applyScope(matchedBase);
    setCurrentUser(fallbackUser);
    setIsLoggedIn(true);
    setIsLoginModalOpen(false);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(fallbackUser));
    return true;
  };

  const updateProfile = (updates: { name: string; phone: string }) => {
    const trimmedName = updates.name.trim();
    const trimmedPhone = updates.phone.trim();
    if (!trimmedName || trimmedPhone.replace(/\D/g, '').length < 10) return;

    const updatedUser: UserProfile = {
      ...currentUser,
      name: trimmedName,
      phone: trimmedPhone,
    };
    setCurrentUser(updatedUser);
    if (typeof window !== 'undefined') {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updatedUser));
    }
    try {
      dbStore.updateUserDetails(
        currentUser.id,
        { name: trimmedName, phone: trimmedPhone },
        currentUser.id,
        currentUser.role
      );
    } catch {
      // Ignore if user only exists in session storage
    }
  };

  const logout = () => {
    setIsLoggedIn(false);
    setIsLoginModalOpen(true);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      void apiFetch('/api/auth/session', { method: 'DELETE' }).catch(() => {});
      if (window.location.pathname !== '/login') {
        window.location.replace('/login');
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        switchRole,
        loginWithPhone,
        updateProfile,
        logout,
        isLoggedIn,
        demoUsers: DEMO_USERS,
        isLoginModalOpen,
        setIsLoginModalOpen,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
