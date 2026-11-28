'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, UserRole } from '@/types';
import { DEMO_USERS } from '@/lib/seed-data';
import { apiFetch } from '@/lib/api-client';

interface AuthContextType {
  currentUser: UserProfile;
  switchRole: (role: UserRole) => void;
  loginWithPhone: (phone: string, otp: string, role?: UserRole) => Promise<boolean>;
  logout: () => void;
  isLoggedIn: boolean;
  demoUsers: UserProfile[];
  isLoginModalOpen: boolean;
  setIsLoginModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_STORAGE_KEY = 'siteprocure_auth_user';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserProfile>(DEMO_USERS[2]); // Default to Director / Owner for full view
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(true);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const stored = localStorage.getItem(AUTH_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          const matched = DEMO_USERS.find((u) => u.id === parsed.id) || parsed;
          setCurrentUser(matched);
        }
      } catch {
        // default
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

  const loginWithPhone = async (phone: string, otp: string, role?: UserRole): Promise<boolean> => {
    if (!otp || otp.trim().length < 4) return false;

    try {
      const res = await apiFetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otp, role }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json?.user) {
          setCurrentUser(json.user);
          setIsLoggedIn(true);
          setIsLoginModalOpen(false);
          localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(json.user));
          return true;
        }
      }
    } catch {
      // Offline fallback to demo user match
    }

    const cleanDigits = phone.replace(/[^0-9]/g, '');
    const matched =
      DEMO_USERS.find((u) => cleanDigits && u.phone.replace(/[^0-9]/g, '').endsWith(cleanDigits.slice(-10))) ||
      (role ? DEMO_USERS.find((u) => u.role === role) : undefined) ||
      DEMO_USERS[2];
    setCurrentUser(matched);
    setIsLoggedIn(true);
    setIsLoginModalOpen(false);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(matched));
    return true;
  };

  const logout = () => {
    setIsLoggedIn(false);
    setIsLoginModalOpen(true);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      void apiFetch('/api/auth/session', { method: 'DELETE' }).catch(() => {});
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        switchRole,
        loginWithPhone,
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
