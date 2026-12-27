'use client';

import React, { useState } from 'react';
import { UserPlus, X } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { dbStore } from '@/lib/db-store';
import { useModalDismiss } from '@/lib/modal-stack';
import { MATERIAL_TYPES, materialTypeLabel } from '@/lib/material-types';
import { sortAZ } from '@/lib/sort-az';
import type { UserRole } from '@/types';

const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);
const field = 'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold';

/**
 * The Director makes a login for someone (Sunny, 23 Dec): name, phone, what they do and their first PIN. It works at
 * once, with nothing to approve. The PIN goes to the server only, which keeps a hash of it.
 */
export function CreateLoginDialog({ roles, onClose, onDone }: { roles: { value: UserRole; label: string }[]; onClose: () => void; onDone: (message: string) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<UserRole | ''>('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [materials, setMaterials] = useState<string[]>([]);
  const [headId, setHeadId] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'create-login', priority: 40 });

  const sites = sortAZ(dbStore.getSites(), (s) => s.name);
  const heads = sortAZ(
    dbStore.getUsers().filter((u) => u.role === 'purchase_head' && (u.account_status || 'Approved') === 'Approved'),
    (u) => u.name
  );
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Enter the person’s name.');
    if (phone.length !== 10) return setError('Enter a 10-digit phone number.');
    if (!role) return setError('Choose what this person does.');
    if (role === 'site_engineer' && siteIds.length === 0) return setError('Choose the sites this engineer looks after.');
    if (pin.length !== 4) return setError('A PIN is 4 digits.');
    if (pin !== again) return setError('The two PINs do not match.');
    const head = heads.find((h) => h.id === headId);
    setSaving(true);
    try {
      const res = await apiFetch('/api/auth/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone,
          role,
          pin,
          ...(role === 'site_engineer' ? { assigned_site_ids: siteIds } : {}),
          ...(role === 'purchase_head' && materials.length ? { assigned_materials: materials } : {}),
          ...(role === 'purchaser' && head ? { reports_to_head_id: head.id, reports_to_head_name: head.name, assigned_materials: head.assigned_materials } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) return setError(json?.error || 'Could not make the login. Try again.');
      await dbStore.hydrateFromNeon().catch(() => false);
      onDone(`${name.trim()} can sign in now. Tell them their PIN in person or by phone.`);
      onClose();
    } catch {
      setError('No connection. Making a login needs the internet.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center-safe justify-center p-4 bg-slate-950/60 overflow-y-auto">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Create a login"
        onSubmit={submit}
        data-testid="create-login-dialog"
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-xs text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" /> Create a login
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <label className="block space-y-1 font-semibold">
          <span>Name *</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} data-testid="create-login-name" />
        </label>
        <label className="block space-y-1 font-semibold">
          <span>Phone number *</span>
          <input type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(digits(e.target.value, 10))} className={`${field} font-mono`} data-testid="create-login-phone" />
        </label>
        <label className="block space-y-1 font-semibold">
          <span>Role *</span>
          <select value={role} onChange={(e) => setRole(e.target.value as UserRole | '')} className={field} data-testid="create-login-role">
            <option value="">Choose</option>
            {roles.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {role === 'viewer' && <p className="text-slate-600 dark:text-slate-300">Sees everything, payments included, and can change nothing. The same phone number can also have another login with another role.</p>}
        {role === 'explorer' && <p className="text-slate-600 dark:text-slate-300">Has three tabs. To check: records that need a look, such as a bill with no delivery, which they mark as checked or ask about. Explore: every record, to filter, add up, chart, open and download as wanted, with their own saved views. Lifecycle: each requirement from the day it was asked for to its last payment. Sees payments, bank details and phone numbers, and can change none of it. To hide bank details or phone numbers, make the login first, then use its Hidden details button in Users. The same phone number can also have another login with another role.</p>}
        {role === 'site_engineer' && (
          <fieldset className="space-y-1">
            <legend className="font-semibold">Sites *</legend>
            <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 p-2 space-y-1">
              {sites.map((s) => (
                <label key={s.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={siteIds.includes(s.id)} onChange={() => setSiteIds(toggle(siteIds, s.id))} className="w-4 h-4 accent-teal-600" />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {role === 'purchase_head' && (
          <fieldset className="space-y-1">
            <legend className="font-semibold">Materials (none ticked: all)</legend>
            <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 p-2 space-y-1">
              {MATERIAL_TYPES.map((t) => (
                <label key={t.category} className="flex items-center gap-2">
                  <input type="checkbox" checked={materials.includes(t.category)} onChange={() => setMaterials(toggle(materials, t.category))} className="w-4 h-4 accent-teal-600" />
                  <span>{materialTypeLabel(t.category)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {role === 'purchaser' && (
          <label className="block space-y-1 font-semibold">
            <span>Works under</span>
            <select value={headId} onChange={(e) => setHeadId(e.target.value)} className={field}>
              <option value="">Nobody in particular</option>
              {heads.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1 font-semibold">
            <span>PIN (4 digits) *</span>
            <input type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(digits(e.target.value, 4))} className={`${field} font-mono`} data-testid="create-login-pin" />
          </label>
          <label className="block space-y-1 font-semibold">
            <span>PIN again *</span>
            <input type="password" inputMode="numeric" autoComplete="new-password" value={again} onChange={(e) => setAgain(digits(e.target.value, 4))} className={`${field} font-mono`} data-testid="create-login-pin-again" />
          </label>
        </div>
        <p className="text-slate-500 dark:text-slate-400">Not 1234, one repeated digit, or a straight run. They can change it after signing in.</p>
        {error && (
          <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
            Cancel
          </button>
          <button type="submit" disabled={saving} data-testid="create-login-save" className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white font-bold">
            {saving ? 'Saving…' : 'Create login'}
          </button>
        </div>
      </form>
    </div>
  );
}
