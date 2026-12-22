'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import { knownVehicles, vehicleMatches } from '@/lib/fleet';
import { SuggestBox } from './SuggestBox';

/**
 * The vehicle carrying a delivery, typed. Often only the last part of the number is known (Karan, 22 Dec: "CK1111",
 * not the "CG07" before it): typing any part offers the full numbers used before, and what is typed is accepted too.
 */
export function VehicleInput({
  value,
  onChange,
  className,
  id,
  testId,
  ariaLabel = 'Vehicle number',
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  className: string;
  id?: string;
  testId?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const known = knownVehicles(dbStore.getVehicles({ activeOnly: true }), dbStore.getChallans(), dbStore.getGRNs());
  const options = disabled ? [] : vehicleMatches(known, value).map((number) => ({ key: number, label: number }));
  return (
    <SuggestBox
      id={id}
      inputTestId={testId}
      disabled={disabled}
      value={value}
      onType={onChange}
      options={options}
      onPick={(o) => onChange(o.label)}
      ariaLabel={ariaLabel}
      listLabel="Vehicles used before"
      listTestId="vehicle-suggestions"
      placeholder="e.g. CG07LY4441 or Auto - 1234"
      openOnFocus={false}
      styles={{
        input: className,
        list: 'mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 shadow-lg',
        option: 'px-3 py-2 text-xs cursor-pointer font-mono font-semibold',
        optionActive: 'bg-teal-500/15',
        optionIdle: 'hover:bg-slate-50 dark:hover:bg-slate-800',
      }}
    />
  );
}
