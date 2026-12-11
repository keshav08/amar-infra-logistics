'use client';

import React from 'react';
import { vehicleNumberProblem } from '@/lib/utils';

interface VehicleNumberFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Show the problem only once the person has typed enough, or tried to save. */
  showProblem?: boolean;
  labelClassName?: string;
  inputClassName?: string;
}

/** The vehicle (gaadi) a diesel PO fuels. Required, checked by the same rule as a challan's vehicle number. */
export function VehicleNumberField({ value, onChange, showProblem, labelClassName, inputClassName }: VehicleNumberFieldProps) {
  const problem = vehicleNumberProblem(value);
  const visibleProblem = problem && (showProblem || value.trim().length > 4) ? problem : null;
  return (
    <div>
      <label htmlFor="po-vehicle-number" className={labelClassName ?? 'block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1'}>
        Vehicle number (diesel is for) *
      </label>
      <input
        id="po-vehicle-number"
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        placeholder="e.g. CG07LY4441"
        autoComplete="off"
        aria-invalid={Boolean(visibleProblem)}
        aria-describedby={visibleProblem ? 'po-vehicle-number-problem' : undefined}
        className={
          inputClassName ??
          'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold'
        }
        required
      />
      {visibleProblem && (
        <p id="po-vehicle-number-problem" className="text-xs text-rose-500 mt-1">
          {visibleProblem}
        </p>
      )}
    </div>
  );
}
