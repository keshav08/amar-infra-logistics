'use client';

import React from 'react';
import { sortAZ } from '@/lib/sort-az';
import { materialTypeLabel } from '@/lib/material-types';
import type { UserProfile } from '@/types';

/** The Purchase Heads an associate works under, to tick: one or several (Sunny, 29 Dec). */
export function HeadPicks({ heads, picked, onChange }: { heads: readonly Pick<UserProfile, 'id' | 'name' | 'assigned_materials'>[]; picked: readonly string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 p-1 text-xs" data-testid="head-picks">
      {sortAZ([...heads], (h) => h.name).map((h) => (
        <label key={h.id} className="flex items-start gap-2 px-2 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={picked.includes(h.id)}
            onChange={() => onChange(picked.includes(h.id) ? picked.filter((id) => id !== h.id) : [...picked, h.id])}
            className="w-4 h-4 mt-px shrink-0 accent-teal-600"
          />
          <span className="min-w-0">
            <span className="block font-semibold text-slate-800 dark:text-slate-200">{h.name}</span>
            {Boolean(h.assigned_materials?.length) && <span className="block text-slate-500 dark:text-slate-400">{h.assigned_materials!.map(materialTypeLabel).join(', ')}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}
