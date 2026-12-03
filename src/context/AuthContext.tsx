'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserProfile, UserRole } from '@/types';
import { DEMO_USERS } from '@/lib/seed-data';
import { apiFetch } from '@/lib/api-client';
import { dbStore } from '@/lib/db-store';
import { SHOW_DEMO_LOGIN } from '@/lib/demo-login';

export type LoginResult = { ok: true } | { ok: false; code?: string; message: string };

interface AuthContextType {
  currentUser: UserProfile;
  /** Signs in with the server, which checks the PIN; nothing is decided on this device. */
  loginWithPhone: (phone: string, pin: string, role: UserRole) => Promise<LoginResult>;
  updateProfile: (updates: { name: string; phone: string }) => void;
  logout: () => void;
  isLoggedIn: boolean;
  demoUsers: UserProfile[];
  isLoginModalOpen: boolean;
  setIsLoginModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** The signed-in user as last confirmed by the server: shown at once on reload and used offline. */
const AUTH_STORAGE_KEY = 'siteprocure_auth_user';

const SIGNED_OUT_USER: UserProfile = { id: '', name: '', phone: '', role: 'site_engineer' };

function cachedUser(): UserProfile | null {
  try {
    const stored = localStorage.getItem(AUTH_STORAGE_KEY);
    const parsed = stored ? (JSON.parse(stored) as UserProfile) : null;
    return parsed?.id ? parsed : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserProfile>(SIGNED_OUT_USER);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);

  const signIn = useCallback((user: UserProfile) => {
    dbStore.beginSession(user.id);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
    setCurrentUser(user);
    setIsLoggedIn(true);
    setIsLoginModalOpen(false);
  }, []);

  const signOutLocally = useCallback(() => {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setIsLoggedIn(false);
    setCurrentUser(SIGNED_OUT_USER);
    if (window.location.pathname !== '/login') window.location.replace('/login');
  }, []);

  useEffect(() => {
    // Show the last confirmed user at once, then ask the server whether the session is still valid
    const t = setTimeout(() => {
      const cached = cachedUser();
      if (cached) {
        setCurrentUser(cached);
        setIsLoggedIn(true);
      }
    }, 0);

    let cancelled = false;
    apiFetch('/api/auth/session', { cache: 'no-store' })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as { authenticated?: boolean; user?: UserProfile } | null;
        if (cancelled || !json || res.status >= 500) return; // server unreachable: carry on offline
        if (json.authenticated && json.user) signIn(json.user);
        else if (cachedUser()) signOutLocally();
      })
      .catch(() => {
        // Offline: the cached user carries on; the server checks the session when the device is back online
      });

    const unsubscribe = dbStore.onSignedOut(signOutLocally);
    return () => {
      cancelled = true;
      clearTimeout(t);
      unsubscribe();
    };
  }, [signIn, signOutLocally]);

  const loginWithPhone = async (phone: string, pin: string, role: UserRole): Promise<LoginResult> => {
    try {
      const res = await apiFetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, pin, role }),
      });
      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; user?: UserProfile; code?: string; error?: string }
        | null;
      if (res.ok && json?.success && json.user) {
        signIn(json.user);
        return { ok: true };
      }
      return { ok: false, code: json?.code, message: json?.error || 'Could not sign in. Try again.' };
    } catch {
      return { ok: false, code: 'OFFLINE', message: 'No connection. Signing in needs the internet.' };
    }
  };

  const updateProfile = (updates: { name: string; phone: string }) => {
    const trimmedName = updates.name.trim();
    const trimmedPhone = updates.phone.trim();
    if (!trimmedName || trimmedPhone.replace(/\D/g, '').length < 10) return;

    const updatedUser: UserProfile = { ...currentUser, name: trimmedName, phone: trimmedPhone };
    setCurrentUser(updatedUser);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updatedUser));
    try {
      dbStore.updateUserDetails(currentUser.id, { name: trimmedName, phone: trimmedPhone }, currentUser.id, currentUser.role);
    } catch {
      // The account is not on this device yet; the next download brings it
    }
  };

  const logout = () => {
    void apiFetch('/api/auth/session', { method: 'DELETE' }).catch(() => {});
    setIsLoginModalOpen(true);
    signOutLocally();
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        loginWithPhone,
        updateProfile,
        logout,
        isLoggedIn,
        demoUsers: SHOW_DEMO_LOGIN ? DEMO_USERS : [],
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
