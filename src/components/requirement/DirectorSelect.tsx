'use client';

import React from 'react';
import type { DirectorChoice } from '@/lib/directors';

interface DirectorSelectProps {
  /** The Director accounts and the Settings list (dbStore.getDirectorChoices()), A to Z. */
  directors: DirectorChoice[];
  value: string;
  onChange: (directorKey: string) => void;
  className?: string;
  id?: string;
  /** The empty first choice, shown while nothing is picked for the person (client 11 Dec, item 5). */
  placeholder?: string;
  required?: boolean;
}

/** Which Director approved: a dropdown of every Director; the value is the choice's key. */
export function DirectorSelect({ directors, value, onChange, className, id, placeholder = 'Select the Director', required }: DirectorSelectProps) {
  return (
    <select
      id={id}
      value={value}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      data-testid="director-select"
      className={
        className ??
        'w-full text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200'
      }
    >
      {directors.length === 0 && <option value="">No director to pick: add one in Settings</option>}
      {directors.length > 0 && !value && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {directors.map((director) => (
        <option key={director.key} value={director.key}>
          {director.name}
        </option>
      ))}
    </select>
  );
}
