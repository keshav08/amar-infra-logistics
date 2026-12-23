'use client';

import React from 'react';

/**
 * "Requirement same as PO" (Karan, 23 Dec): ticking it fills the Requirement with the PO's quantity, for one line or for
 * every line, instead of typing it. The tick is read from the figures, so typing another quantity clears it; unticking
 * empties the box for typing.
 */
export function SameAsPO({
  label,
  ariaLabel,
  pairs,
  onFill,
  testId,
}: {
  label: string;
  ariaLabel?: string;
  /** Each line covered: its Requirement now, and what the PO ordered. */
  pairs: { needs: number | undefined; ordered: number }[];
  onFill: (same: boolean) => void;
  testId?: string;
}) {
  const same = pairs.length > 0 && pairs.every((p) => p.needs === p.ordered);
  return (
    <label className="inline-flex items-center gap-1.5 min-h-8 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
      <input type="checkbox" checked={same} onChange={(e) => onFill(e.target.checked)} aria-label={ariaLabel} data-testid={testId} className="w-4 h-4 accent-teal-600 shrink-0" />
      <span>{label}</span>
    </label>
  );
}
