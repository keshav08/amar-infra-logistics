'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { dbStore } from '@/lib/db-store';
import { playChime } from '@/lib/utils';
import { UserRole } from '@/types';
import {
  User,
  Phone,
  Lock,
  Eye,
  EyeOff,
  ShieldCheck,
  X,
  ArrowLeft,
  LogIn,
  UserPlus,
  Loader2,
  HardHat,
  Briefcase,
  ShoppingCart,
  Crown,
  Clock,
  CheckCircle2,
} from 'lucide-react';

const ROLE_OPTIONS: {
  role: UserRole;
  label: string;
  subtitle: string;
  approvalRule: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    role: 'site_engineer',
    label: 'Site Engineer',
    subtitle: 'Req, PO & GRN',
    approvalRule: 'Approved by Director',
    icon: HardHat,
  },
  {
    role: 'purchase_head',
    label: 'Purchase Head',
    subtitle: 'Req & PO Approvals',
    approvalRule: 'Approved by Director',
    icon: Briefcase,
  },
  {
    role: 'purchaser',
    label: 'Purchase Associate',
    subtitle: 'PO, Challan, Invoice, Pay',
    approvalRule: 'Approved by Admin / Purchase Head',
    icon: ShoppingCart,
  },
  {
    role: 'director',
    label: 'Admin / Director',
    subtitle: 'Full Governance & Sites',
    approvalRule: 'System Admin',
    icon: Crown,
  },
];

interface LoginModalProps {
  /** 'page' renders a full-screen architectural split-screen layout; 'modal' renders a centered dialog overlay. */
  variant?: 'page' | 'modal';
}

export function LoginModal({ variant }: LoginModalProps) {
  const { isLoggedIn, isLoginModalOpen, setIsLoginModalOpen, loginWithPhone, demoUsers } = useAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('Karan');
  const [phone, setPhone] = useState('9876543210');
  const [selectedRole, setSelectedRole] = useState<UserRole>('director');
  const [pinDigits, setPinDigits] = useState<string[]>(['1', '2', '3', '4']);
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pendingNotice, setPendingNotice] = useState<string>('');
  const pinRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];

  const showModal = !isLoggedIn || isLoginModalOpen;
  const effectiveVariant = variant ?? (isLoggedIn ? 'modal' : 'page');

  useEffect(() => {
    void dbStore.hydrateUsersFromNeon();
  }, []);

  useModalDismiss({
    isOpen: isLoggedIn && isLoginModalOpen,
    onDismiss: () => setIsLoginModalOpen(false),
    modalId: 'auth-login-modal',
    priority: 25,
  });

  if (!showModal) return null;

  const pin = pinDigits.join('');

  const handlePinChange = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      const next = [...pinDigits];
      next[index] = '';
      setPinDigits(next);
      return;
    }
    if (digits.length > 1) {
      const spread = digits.slice(0, 4).split('');
      const next = [0, 1, 2, 3].map((i) => spread[i] || '');
      setPinDigits(next);
      const focusIdx = Math.min(3, spread.length - 1);
      pinRefs[focusIdx].current?.focus();
      return;
    }
    const next = [...pinDigits];
    next[index] = digits;
    setPinDigits(next);
    if (index < 3) {
      pinRefs[index + 1].current?.focus();
    }
  };

  const handlePinKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !pinDigits[index] && index > 0) {
      pinRefs[index - 1].current?.focus();
    }
  };

  const handleFillDemo = (u: (typeof demoUsers)[number]) => {
    setMode('login');
    setName(u.name);
    setPhone(u.phone);
    setSelectedRole(u.role);
    setPinDigits(['1', '2', '3', '4']);
    setError('');
    setPendingNotice('');
  };

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError('');
    setPendingNotice('');
    if (nextMode === 'register') {
      setName('');
      setPhone('');
      setPinDigits(['', '', '', '']);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPendingNotice('');

    if (!name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Please enter a valid 10-digit contact number.');
      return;
    }
    if (pin.length < 4) {
      setError('Please enter your 4-digit PIN.');
      return;
    }

    setLoading(true);
    try {
      await dbStore.hydrateUsersFromNeon();

      if (mode === 'register') {
        const created = dbStore.registerUser({
          name: name.trim(),
          phone: phone.trim(),
          role: selectedRole,
          pin,
        });
        await dbStore.pushCollectionToNeon('siteprocure_users', dbStore.getUsers());

        if (created.account_status === 'Pending') {
          playChime('notification');
          const approver =
            selectedRole === 'purchaser'
              ? 'Admin (Director) or Purchase Head'
              : 'Director';
          setPendingNotice(
            `Account request submitted for ${created.name} (${ROLE_OPTIONS.find((r) => r.role === selectedRole)?.label}). Pending approval by ${approver}.`
          );
          return;
        }
        if (created.account_status === 'Rejected') {
          setError('This account request was declined. Contact Director.');
          return;
        }
        if (created.pin && created.pin !== pin) {
          setError('An approved account already exists for this number & role. Sign in with your PIN.');
          return;
        }
        await loginWithPhone(created.phone, pin, created.role, created.name);
        return;
      }

      const check = dbStore.verifyUserLogin(phone, selectedRole, pin);
      if (!check.ok) {
        if (check.reason === 'PENDING_APPROVAL') {
          const approver =
            selectedRole === 'purchaser'
              ? 'Admin (Director) or Purchase Head'
              : 'Director';
          setPendingNotice(
            `Your account (${check.user?.name || name}) is awaiting approval by ${approver}.`
          );
          return;
        }
        if (check.reason === 'REJECTED') {
          setError('This account request was declined. Contact Director.');
          return;
        }
        if (check.reason === 'INVALID_PIN') {
          setError('Incorrect 4-digit PIN. (Demo accounts use PIN 1234)');
          return;
        }
        setError('No account found for this contact number and role. Switch to "New User" to register.');
        return;
      }

      playChime('approve');
      const ok = await loginWithPhone(phone, pin, selectedRole, name.trim() || check.user?.name);
      if (!ok) {
        setError('Unable to start session. Please verify your PIN.');
      }
    } finally {
      setLoading(false);
    }
  };

  const formContent = (
    <form onSubmit={handleSubmit} className="space-y-4 text-xs">
      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => switchMode('login')}
          className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            mode === 'login'
              ? 'bg-teal-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <LogIn className="w-3.5 h-3.5" />
          <span>Sign In (PIN)</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          onClick={() => switchMode('register')}
          className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            mode === 'register'
              ? 'bg-amber-500 text-slate-950 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>New User Request</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold leading-relaxed"
        >
          {error}
        </div>
      )}

      {pendingNotice && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 flex items-start gap-2.5 font-semibold leading-relaxed"
        >
          <Clock className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{pendingNotice}</span>
        </div>
      )}

      {/* Name & Contact Number */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="login-full-name"
            className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Full Name <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <User className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
            <input
              id="login-full-name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ramesh Mohanty"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 font-semibold placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 transition-all"
              required
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="login-contact-phone"
            className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Contact Number <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
            <input
              id="login-contact-phone"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98261 00001"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 font-mono placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 transition-all"
              required
            />
          </div>
        </div>
      </div>

      {/* Interactive Role Cards */}
      <div>
        <span className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
          Select Role <span className="text-rose-500">*</span>
        </span>
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
          {ROLE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = selectedRole === opt.role;
            return (
              <button
                key={opt.role}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSelectedRole(opt.role);
                  setError('');
                }}
                className={`p-2.5 rounded-2xl border text-left transition-all active:scale-[0.98] flex items-start gap-2.5 cursor-pointer ${
                  active
                    ? 'border-teal-500 bg-teal-500/10 ring-2 ring-teal-500/25 shadow-xs'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                    active
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-900 dark:text-slate-100 truncate flex items-center justify-between gap-1">
                    <span className="truncate">{opt.label}</span>
                    {active && <CheckCircle2 className="w-3.5 h-3.5 text-teal-500 shrink-0" />}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                    {opt.subtitle}
                  </span>
                  {mode === 'register' && (
                    <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400 block mt-0.5">
                      {opt.approvalRule}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive 4-Digit PIN */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-teal-500" />
            <span>
              4-Digit Security PIN <span className="text-rose-500">*</span>
            </span>
          </label>
          <button
            type="button"
            onClick={() => setShowPin((v) => !v)}
            aria-label={showPin ? 'Hide security PIN' : 'Show security PIN'}
            className="text-[11px] font-semibold text-slate-500 hover:text-teal-600 dark:hover:text-teal-400 flex items-center gap-1 cursor-pointer transition-colors"
          >
            {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{showPin ? 'Hide PIN' : 'Show PIN'}</span>
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <input
              key={idx}
              ref={pinRefs[idx]}
              type={showPin ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={4}
              value={pinDigits[idx]}
              onChange={(e) => handlePinChange(idx, e.target.value)}
              onKeyDown={(e) => handlePinKeyDown(idx, e)}
              aria-label={`PIN digit ${idx + 1}`}
              className="h-12 text-center text-lg font-black tracking-widest rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-white focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 transition-all"
            />
          ))}
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="w-full h-11 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-teal-950/20 transition-all active:scale-[0.99] cursor-pointer"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : mode === 'register' ? (
          <UserPlus className="w-4 h-4" />
        ) : (
          <LogIn className="w-4 h-4" />
        )}
        <span>
          {mode === 'register' ? 'Submit Account for Approval' : 'Sign In with PIN'}
        </span>
      </button>

      {/* Quick Fill Approved Accounts */}
      {demoUsers.length > 0 && (
        <div className="pt-3 border-t border-slate-200 dark:border-[#22365A]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
            <span>Quick Fill Approved Account (PIN: 1234)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {demoUsers.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => handleFillDemo(u)}
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 bg-slate-50 dark:bg-slate-900/70 text-left transition-all active:scale-[0.98] flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="font-bold text-xs text-slate-900 dark:text-slate-100 block truncate">
                    {u.name}
                  </span>
                  <span className="text-[10px] text-teal-600 dark:text-teal-400 uppercase font-mono">
                    {u.role.replace('_', ' ')}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">{u.phone}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </form>
  );

  // Modal variant when switching accounts while already logged in
  if (effectiveVariant === 'modal') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="fixed inset-0 z-70 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
      >
        <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100 my-4">
          <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744] flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-white px-2.5 py-1 border border-slate-200 shadow-xs shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/amar-logo.png" alt="Amar Infra" className="h-7 w-auto object-contain" />
              </div>
              <div>
                <h2 id="login-modal-title" className="font-black text-sm sm:text-base tracking-tight">
                  SiteProcure Access
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Switch Account • PIN-verified Role Portal
                </p>
              </div>
            </div>

            {isLoggedIn && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsLoginModalOpen(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLoginModalOpen(false)}
                  aria-label="Close login modal"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="p-4 sm:p-5">{formContent}</div>
        </div>
      </div>
    );
  }

  // Centered single-pane page layout
  return (
    <main className="min-h-screen w-full bg-slate-50 dark:bg-[#0A1424] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="rounded-xl bg-white px-3 py-1.5 border border-slate-200 shadow-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/amar-logo.png" alt="Amar Infra" className="h-7 w-auto object-contain" />
          </div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">
            SiteProcure Portal
          </span>
        </div>

        <div className="rounded-3xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] shadow-xl p-5 sm:p-7 space-y-5">
          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
              {mode === 'login' ? 'Sign in to SiteProcure' : 'Request Team Access'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? 'Enter your registered contact, role, and 4-digit security PIN.'
                : 'Submit your details for Director or Purchase Head approval.'}
            </p>
          </div>

          {formContent}
        </div>

        <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
          Authorized Amar Infra personnel only • Session protected by HMAC-signed cookies
        </p>
      </div>
    </main>
  );
}
