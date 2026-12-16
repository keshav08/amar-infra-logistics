'use client';

import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useModalDismiss } from '@/lib/modal-stack';

interface PinDialogProps {
  /** change: your own PIN (asks for the current one). reset: the Director sets someone else's. */
  mode: 'change' | 'reset';
  /** The account being reset (reset only). */
  target?: { id: string; name: string };
  onClose: () => void;
  onDone: (message: string) => void;
}

const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 4);

export function PinDialog({ mode, target, onClose, onDone }: PinDialogProps) {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: `pin-dialog-${mode}`, priority: 40 });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'change' && currentPin.length < 4) return setError('Enter your current PIN.');
    if (newPin.length !== 4) return setError('A PIN is 4 digits.');
    if (newPin !== confirmPin) return setError('The two new PINs do not match.');

    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'change'
            ? { action: 'change', currentPin, newPin }
            : { action: 'reset', userId: target?.id, newPin }
        ),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) {
        setError(json?.error || 'Could not save the PIN. Try again.');
        return;
      }
      onDone(mode === 'change' ? 'PIN changed.' : `New PIN set for ${target?.name}. Tell them in person or by phone.`);
      onClose();
    } catch {
      setError('No connection. Changing a PIN needs the internet.');
    } finally {
      setSaving(false);
    }
  };

  const field =
    'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tracking-[0.4em] focus:outline-none focus:border-teal-500';
  const title = mode === 'change' ? 'Change my PIN' : `Reset PIN for ${target?.name}`;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60">
      <form
        data-enter-submits
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {mode === 'change'
            ? 'Your other signed-in devices will need the new PIN.'
            : 'Their signed-in devices are signed out. Avoid 1234, one repeated digit, or a straight run.'}
        </p>
        {mode === 'change' && (
          <label className="block space-y-1 text-xs font-semibold">
            <span>Current PIN</span>
            <input type="password" inputMode="numeric" autoComplete="current-password" value={currentPin} onChange={(e) => setCurrentPin(digitsOnly(e.target.value))} className={field} />
          </label>
        )}
        <label className="block space-y-1 text-xs font-semibold">
          <span>New PIN</span>
          <input type="password" inputMode="numeric" autoComplete="new-password" value={newPin} onChange={(e) => setNewPin(digitsOnly(e.target.value))} className={field} />
        </label>
        <label className="block space-y-1 text-xs font-semibold">
          <span>New PIN again</span>
          <input type="password" inputMode="numeric" autoComplete="new-password" value={confirmPin} onChange={(e) => setConfirmPin(digitsOnly(e.target.value))} className={field} />
        </label>
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white text-xs font-bold">
            {saving ? 'Saving…' : mode === 'change' ? 'Change PIN' : 'Set PIN'}
          </button>
        </div>
      </form>
    </div>
  );
}
