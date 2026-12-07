'use client';

import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import type { UserProfile } from '@/types';

/** The Director confirms deleting someone's account. Nothing changes until the server has the deletion. */
export function DeleteUserDialog({
  user,
  actor,
  onClose,
  onDone,
}: {
  user: Pick<UserProfile, 'id' | 'name' | 'phone'>;
  actor: Pick<UserProfile, 'id' | 'name' | 'role'>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const title = `Delete ${user.name}?`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleting(true);
    setError('');
    try {
      await dbStore.deleteUser(user.id, actor);
      onDone(`Deleted the account of ${user.name}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the account. Please try again.');
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60" onClick={deleting ? undefined : onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            {title}
          </h2>
          <button type="button" onClick={onClose} disabled={deleting} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {user.name} ({user.phone}) can no longer sign in, is signed out of every device, and leaves every phone&apos;s list. What
          they entered stays, under their name. This cannot be undone here.
        </p>
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={deleting} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          <button type="submit" disabled={deleting} className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold">
            {deleting ? 'Deleting…' : 'Delete account'}
          </button>
        </div>
      </form>
    </div>
  );
}
