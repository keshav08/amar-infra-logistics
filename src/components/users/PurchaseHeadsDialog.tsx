'use client';

import React, { useState } from 'react';
import { Users, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useModalDismiss } from '@/lib/modal-stack';
import { purchasePersons } from '@/lib/purchase-person';
import { headIdsOf } from '@/lib/purchase-team';
import type { UserProfile } from '@/types';
import { HeadPicks } from './HeadPicks';

/** The Director sets which Purchase Heads an associate works under: one, several or none (Sunny, 29 Dec). */
export function PurchaseHeadsDialog({
  person,
  actor,
  onClose,
  onDone,
}: {
  person: UserProfile;
  actor: Pick<UserProfile, 'id' | 'name' | 'role'>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const heads = purchasePersons(dbStore.getUsers());
  const [picked, setPicked] = useState<string[]>(() => headIdsOf(person).filter((id) => heads.some((h) => h.id === id)));
  const [error, setError] = useState('');
  const title = `Purchase Heads of ${person.name}`;
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'purchase-heads', priority: 40 });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      dbStore.setPurchaseHeads(person.id, picked, actor);
      onDone(`Saved the Purchase Heads of ${person.name}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the Purchase Heads.');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
        data-testid="purchase-heads-dialog"
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Tick everyone {person.name} works under. {person.name} sees the requirements, POs and payments of each of them, and gets their notices.
        </p>
        {heads.length > 0 ? <HeadPicks heads={heads} picked={picked} onChange={setPicked} /> : <p className="text-xs font-semibold">No Purchase Head has an approved account yet.</p>}
        {picked.length === 0 && heads.length > 0 && <p className="text-xs text-slate-600 dark:text-slate-300">With nobody ticked, {person.name} sees the work of every Purchase Head.</p>}
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          <button type="submit" className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold">
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
