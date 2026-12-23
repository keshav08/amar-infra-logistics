'use client';

import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { billingCompanies } from '@/lib/billing-company';
import type { BillingCompany, UserProfile } from '@/types';

const field = 'w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs';

/** The companies vendors bill (Sunny, 23 Dec): the Director types them; with two or more, each new PO names one. */
export function BillingCompaniesSetting({ actor }: { actor: Pick<UserProfile, 'name' | 'role'> }) {
  const saved = billingCompanies(dbStore.getAppSettings());
  const [typed, setTyped] = useState<BillingCompany[] | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const list = typed ?? saved;
  const change = (i: number, part: Partial<BillingCompany>) => setTyped(list.map((c, at) => (at === i ? { ...c, ...part } : c)));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const now = dbStore.setBillingCompanies(list, actor).billing_companies ?? [];
      setTyped(null);
      setMessage(now.length > 1 ? 'Saved. Every new PO now asks which company is billed.' : 'Saved. The PO form asks once there are two companies.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the companies.');
    }
  };

  return (
    <form onSubmit={save} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs" data-testid="billing-companies-setting">
      <div className="space-y-1">
        <span className="block font-bold text-slate-900 dark:text-slate-100">Billing companies</span>
        <p className="text-slate-500 dark:text-slate-400">
          The companies vendors make their bills to. With two or more here, every new PO asks which one, prints it as “Bill to”, and the invoices can be
          sorted by it. GSTIN and address can be added later. Removing a company does not change POs already made.
        </p>
      </div>
      {list.map((c, i) => (
        <div key={c.id} className="grid grid-cols-1 sm:grid-cols-[2fr_1.4fr_2fr_auto] gap-2 items-end" data-testid="billing-company-row">
          <label className="font-semibold">
            Name *
            <input value={c.name} onChange={(e) => change(i, { name: e.target.value })} className={field} />
          </label>
          <label className="font-semibold">
            GSTIN (optional)
            <input value={c.gstin ?? ''} onChange={(e) => change(i, { gstin: e.target.value.toUpperCase() })} maxLength={15} className={`${field} font-mono`} />
          </label>
          <label className="font-semibold">
            Address (optional)
            <input value={c.address ?? ''} onChange={(e) => change(i, { address: e.target.value })} className={field} />
          </label>
          <button type="button" onClick={() => setTyped(list.filter((_, at) => at !== i))} aria-label={`Remove ${c.name || 'company'}`} className="h-10 w-10 flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      ))}
      {error && <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
      {message && <p role="status" className="font-semibold text-emerald-700 dark:text-emerald-300">{message}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTyped([...list, { id: `company-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: list.length === 0 ? 'Amar Infrastructure Ltd.' : '' }])}
          data-testid="billing-company-add"
          className="px-3 h-9 rounded-xl border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add company
        </button>
        {typed && (
          <button type="submit" data-testid="billing-companies-save" className="px-3 h-9 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold">
            Save companies
          </button>
        )}
      </div>
    </form>
  );
}
