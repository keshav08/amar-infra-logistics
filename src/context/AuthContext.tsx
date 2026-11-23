'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, UserRole } from '@/types';
import { DEMO_USERS } from '@/lib/seed-data';

interface AuthContextType {
  currentUser: UserProfile;
  switchRole: (role: UserRole) => void;
  loginWithPhone: (phone: string, otp: string) => Promise<boolean>;
  logout: () => void;
  isLoggedIn: boolean;
  demoUsers: UserProfile[];
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_STORAGE_KEY = 'siteprocure_auth_user';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserProfile>(DEMO_USERS[2]); // Default to Director / Owner for full view
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(true);

  useEffect(() => {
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
  };

  const loginWithPhone = async (phone: string, otp: string): Promise<boolean> => {
    // In demo environment, OTP 1234 or any 4-digit code works
    if (otp.length >= 4) {
      const matched = DEMO_USERS.find((u) => u.phone.includes(phone.replace(/[^0-9]/g, ''))) || DEMO_USERS[2];
      setCurrentUser(matched);
      setIsLoggedIn(true);
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(matched));
      return true;
    }
    return false;
  };

  const logout = () => {
    setIsLoggedIn(false);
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

