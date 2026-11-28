'use client';

import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { apiFetch } from '@/lib/api-client';
import { UserRole } from '@/types';
import { HardHat, Phone, KeyRound, ShieldCheck, X, ArrowLeft, LogIn, Loader2 } from 'lucide-react';

export function LoginModal() {
  const { isLoggedIn, isLoginModalOpen, setIsLoginModalOpen, loginWithPhone, switchRole } = useAuth();

  const [phone, setPhone] = useState('+91 98261 00001');
  const [otp, setOtp] = useState('1234');
  const [selectedRole, setSelectedRole] = useState<UserRole>('director');
  const [loading, setLoading] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [otpHint, setOtpHint] = useState('');
  const [error, setError] = useState('');

  const handleRequestOtp = async () => {
    setError('');
    setOtpHint('');
    setSendingOtp(true);
    try {
      const res = await apiFetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request_otp', phone, role: selectedRole }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        devOtp?: string;
        expiresInSeconds?: number;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not dispatch OTP.');
      } else if (json.devOtp) {
        setOtp(json.devOtp);
        setOtpHint(`OTP ${json.devOtp} dispatched (valid ${Math.round((json.expiresInSeconds || 300) / 60)}m).`);
      } else {
        setOtpHint('6-digit OTP sent to registered WhatsApp / SMS.');
      }
    } catch {
      setOtpHint('Offline mode: enter demo PIN 1234.');
    } finally {
      setSendingOtp(false);
    }
  };

  const showModal = !isLoggedIn || isLoginModalOpen;

  useModalDismiss({
    isOpen: isLoggedIn && isLoginModalOpen,
    onDismiss: () => setIsLoginModalOpen(false),
    modalId: 'auth-login-modal',
    priority: 25,
  });

  if (!showModal) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const ok = await loginWithPhone(phone, otp, selectedRole);
      if (!ok) {
        setError('Invalid credentials. Enter at least 4-digit OTP (demo: 1234).');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-70 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        <div className="p-5 border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <HardHat className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-black text-base tracking-tight">AMAR INFRA • Sign In</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Role-verified Site Procurement Session
              </p>
            </div>
          </div>

          {isLoggedIn && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsLoginModalOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => setIsLoginModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold">
              {error}
            </div>
          )}

          <div>
            <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
              Registered Mobile Number
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98261 00001"
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                required
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
              Access Role
            </label>
            <select
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as UserRole)}
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
            >
              <option value="director">Admin / Director — Full Access</option>
              <option value="site_engineer">Site Engineer — Requirement Upload</option>
              <option value="purchase_head">Purchase Head — PO Approval (Yogesh Sir)</option>
              <option value="purchaser">Purchase Associate — PO, Challan, Invoice, Payment Update</option>
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block font-bold text-slate-600 dark:text-slate-300">
                OTP / Security PIN <span className="text-[10px] font-normal text-slate-400">(demo: 1234)</span>
              </label>
              <button
                type="button"
                onClick={handleRequestOtp}
                disabled={sendingOtp}
                className="text-[11px] font-bold text-teal-600 dark:text-teal-400 hover:underline disabled:opacity-50"
              >
                {sendingOtp ? 'Sending...' : 'Send Live OTP'}
              </button>
            </div>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="password"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="Enter 4 or 6-digit OTP"
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                required
              />
            </div>
            {otpHint && (
              <p className="mt-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                {otpHint}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full h-11 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
            <span>Verify &amp; Start Session</span>
          </button>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              HttpOnly Session Cookie Enabled
            </span>
            <button
              type="button"
              onClick={() => {
                switchRole(selectedRole);
                setIsLoginModalOpen(false);
              }}
              className="text-teal-600 dark:text-teal-400 font-bold hover:underline"
            >
              Quick Demo Entry
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

