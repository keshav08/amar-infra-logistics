'use client';

import React from 'react';
import { noteClass } from '@/components/dashboard/DashboardParts';
import { dbStore } from '@/lib/db-store';
import type { SavedView, UserProfile } from '@/types';
import { useSay } from './use-say';

/** The other Data explorer logins a view can be sent to. */
export const othersToShare = (userId: string): UserProfile[] => dbStore.getUsers().filter((u) => u.role === 'explorer' && u.id !== userId && (u.account_status ?? 'Approved') === 'Approved');

/** Who else may open a saved view: a tick sends it, taking the tick off takes it back. */
export function ShareWith({ view, user }: { view: SavedView; user: Pick<UserProfile, 'id' | 'name'> }) {
  const say = useSay();
  const chosen = view.shared_with ?? [];
  const others = othersToShare(user.id);
  return (
    <fieldset className="w-full rounded-xl bg-surface-muted p-3" data-testid="explore-share">
      <legend className="sr-only">{say('Send {what} to', { what: view.name })}</legend>
      {others.length === 0 ? (
        <p className={noteClass}>{say('There is no other Data explorer login. The Director makes one in Users.')}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-6">
            {others.map((u) => (
              <label key={u.id} className="flex items-center gap-2.5 min-h-11 sm:min-h-9 text-sm text-fg cursor-pointer">
                <input type="checkbox" checked={chosen.includes(u.id)} onChange={(e) => dbStore.shareView(user, view.id, e.target.checked ? [...chosen, u.id] : chosen.filter((id) => id !== u.id))} className="h-4 w-4 accent-teal-600" /> {u.name}
              </label>
            ))}
          </div>
          <p className={noteClass}>{say('It is on their board under "Shared with you". They can open it and keep a copy, and yours stays as it is.')}</p>
        </>
      )}
    </fieldset>
  );
}
