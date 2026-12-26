'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserProfile, UserRole } from '@/types';
import { DEMO_USERS } from '@/lib/seed-data';
import { apiFetch } from '@/lib/api-client';
import { dbStore } from '@/lib/db-store';
import { DEMO_EXPLORER, SHOW_DEMO_LOGIN } from '@/lib/demo-login';
import { turnPushOffHere } from '@/lib/push-client';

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

/** Set while a logout has not yet reached the server (e.g. offline), so the next load finishes it instead of signing back in. */
const LOGOUT_PENDING_KEY = 'siteprocure_logout_pending';

/** Asks the server to clear the session cookie. True once it has. */
async function endServerSession(): Promise<boolean> {
  try {
    const res = await apiFetch('/api/auth/session', { method: 'DELETE', keepalive: true, signal: AbortSignal.timeout(8000) });
    return res.ok;
  } catch {
    return false;
  }
}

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
    localStorage.removeItem(LOGOUT_PENDING_KEY);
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
    // A logout that never reached the server: finish it first, so the leftover cookie cannot sign the person back in
    const pendingLogout = localStorage.getItem(LOGOUT_PENDING_KEY)
      ? endServerSession().then((done) => {
          if (done) localStorage.removeItem(LOGOUT_PENDING_KEY);
        })
      : Promise.resolve();
    pendingLogout
      .then(() => apiFetch('/api/auth/session', { cache: 'no-store' }))
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as { authenticated?: boolean; user?: UserProfile } | null;
        if (cancelled || !json || res.status >= 500) return; // server unreachable: carry on offline
        if (localStorage.getItem(LOGOUT_PENDING_KEY)) {
          // Signed out on this device, but the server has not heard yet: stay signed out
          if (cachedUser()) signOutLocally();
          return;
        }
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

  const logout = async () => {
    // Wait for the server to clear the session cookie before leaving the page: going to /login straight away
    // cancelled the request, the cookie survived, and the sign-in page signed the person straight back in.
    localStorage.setItem(LOGOUT_PENDING_KEY, '1');
    // This phone stops getting the person's alerts, so the next person to sign in on it does not see them
    await turnPushOffHere();
    if (await endServerSession()) localStorage.removeItem(LOGOUT_PENDING_KEY);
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
        demoUsers: SHOW_DEMO_LOGIN ? [...DEMO_USERS, DEMO_EXPLORER] : [],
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
