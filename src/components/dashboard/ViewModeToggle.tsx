'use client';

import React from 'react';
import { List, LayoutGrid } from 'lucide-react';

export type ViewMode = 'grid' | 'table';

interface ViewModeToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

const OPTIONS: { mode: ViewMode; label: string; ariaLabel: string; Icon: typeof List }[] = [
  { mode: 'table', label: 'List', ariaLabel: 'List view', Icon: List },
  { mode: 'grid', label: 'Grid', ariaLabel: 'Grid view', Icon: LayoutGrid },
];

/** List / Grid segmented switch shared by the Site Wise and Material Wise dashboard tabs. */
export function ViewModeToggle({ value, onChange }: ViewModeToggleProps) {
  return (
    <div className="inline-flex rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] p-0.5">
      {OPTIONS.map(({ mode, label, ariaLabel, Icon }) => (
        <button
          key={mode}
          type="button"
          aria-label={ariaLabel}
          aria-pressed={value === mode}
          onClick={() => onChange(mode)}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${
            value === mode
              ? 'bg-teal-600 text-white'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Icon className="w-3.5 h-3.5" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
