'use client';

import React from 'react';
import { usePeriodFilter } from '@/context/PeriodFilterContext';

interface PeriodEmptyStateProps {
  message: string;
  /** Offer a one-click way out when records exist outside the active period. */
  showAllTime?: boolean;
}

/** Empty list message that names the active period and lets the user widen it. */
export function PeriodEmptyState({ message, showAllTime = false }: PeriodEmptyStateProps) {
  const { preset, setPreset } = usePeriodFilter();
  const canWiden = showAllTime && preset !== 'all_time';

  return (
    <div className="p-10 text-center text-slate-500 dark:text-slate-400 text-xs space-y-3">
      <p>{message}</p>
      {canWiden && (
        <button
          type="button"
          onClick={() => setPreset('all_time')}
          className="px-3.5 py-2 rounded-xl border border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300 font-bold hover:bg-teal-500/20 active:scale-95"
        >
          Show all time
        </button>
      )}
    </div>
  );
}
