'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import type { UserProfile } from '@/types';

/** Directors a Purchase Head can name as having confirmed an approval. */
export function getApprovedDirectors(): UserProfile[] {
  return dbStore
    .getUsers()
    .filter((user) => user.role === 'director' && (user.account_status || 'Approved') === 'Approved');
}

interface DirectorSelectProps {
  directors: UserProfile[];
  value: string;
  onChange: (directorId: string) => void;
  className?: string;
  id?: string;
}

/** Dropdown of real director accounts; the value is the director's user id. */
export function DirectorSelect({ directors, value, onChange, className, id }: DirectorSelectProps) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ??
        'w-full text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200'
      }
    >
      {directors.length === 0 && <option value="">No approved director available</option>}
      {directors.map((director) => (
        <option key={director.id} value={director.id}>
          {director.name}
        </option>
      ))}
    </select>
  );
}
