'use client';

import React, { useState } from 'react';
import { EyeOff, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import type { UserProfile } from '@/types';

/** The Director hides bank details or phone numbers from a Data explorer login (Sunny, 25 Dec). The server leaves them out of what it sends that login. */
export function HiddenDetailsDialog({ person, actor, onClose, onDone }: { person: UserProfile; actor: Pick<UserProfile, 'id' | 'name' | 'role'>; onClose: () => void; onDone: (message: string) => void }) {
  const [bank, setBank] = useState(Boolean(person.hide_bank));
  const [phones, setPhones] = useState(Boolean(person.hide_phones));
  const [error, setError] = useState('');
  const title = `Details hidden from ${person.name}`;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      dbStore.setHiddenDetails(person.id, { bank, phones }, actor);
      onDone(`Saved what ${person.name} does not see`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'It could not be saved.');
    }
  };
  const tick = 'flex items-start gap-2.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer text-xs';
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60">
      <form role="dialog" aria-modal="true" aria-label={title} onSubmit={submit} data-testid="hidden-details-dialog" className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <EyeOff className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <label className={tick}>
          <input type="checkbox" checked={bank} onChange={(e) => setBank(e.target.checked)} className="w-4 h-4 mt-px accent-teal-600" data-testid="hide-bank" />
          <span>
            <strong className="block">Hide bank details</strong> Account numbers, IFSC and bank names of the parties
          </span>
        </label>
        <label className={tick}>
          <input type="checkbox" checked={phones} onChange={(e) => setPhones(e.target.checked)} className="w-4 h-4 mt-px accent-teal-600" data-testid="hide-phones" />
          <span>
            <strong className="block">Hide phone numbers</strong> Of parties, sites, drivers and people
          </span>
        </label>
        <p className="text-xs text-slate-600 dark:text-slate-300">They are not sent to this login at all, from the next time it connects. A scanned bill or challan still shows whatever is printed on it.</p>
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          <button type="submit" className="px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
