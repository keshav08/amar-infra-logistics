'use client';

import React, { useState } from 'react';
import { vehicleNumberProblem } from '@/lib/utils';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { vehicleKey } from '@/lib/fleet';
import { VehiclePicker } from '@/components/stock/VehiclePicker';

interface VehicleNumberFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Show the problem only once the person has typed enough, or tried to save. */
  showProblem?: boolean;
  labelClassName?: string;
  inputClassName?: string;
}

/** The vehicle (gaadi) a diesel PO fuels. It may be left empty (Karan, 24 Dec); one that is typed is checked by the same rule as a challan's vehicle number. */
export function VehicleNumberField(props: VehicleNumberFieldProps) {
  // Once the fleet list has vehicles, the diesel PO's vehicle is picked from it (client 15 Dec, item 3)
  const hasFleet = dbStore.getVehicles({ activeOnly: true }).length > 0;
  return hasFleet ? <FleetVehicleField {...props} /> : <TypedVehicleField {...props} />;
}

function FleetVehicleField({ value, onChange, showProblem, labelClassName, inputClassName }: VehicleNumberFieldProps) {
  const { currentUser } = useAuth();
  const [addError, setAddError] = useState('');
  const known = dbStore.getVehicles({ activeOnly: true }).some((v) => vehicleKey(v.number) === vehicleKey(value));
  const problem = addError || (value.trim() && !known ? `${vehicleKey(value)} is not in the fleet list. Pick it from the list, or add it with "+ Add vehicle".` : null);
  const visibleProblem = problem && (showProblem || value.trim().length > 4) ? problem : null;
  return (
    <div data-testid="po-vehicle-fleet">
      <span className={labelClassName ?? 'block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1'}>Vehicle (diesel is for), optional</span>
      <VehiclePicker
        value={value}
        onType={(t) => {
          setAddError('');
          onChange(t.toUpperCase());
        }}
        onPick={(v) => {
          setAddError('');
          onChange(v.number);
        }}
        onError={setAddError}
        actor={currentUser}
        ariaLabel="Vehicle the diesel is for"
        inputClassName={inputClassName ?? 'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold'}
      />
      {visibleProblem && <p className="text-xs text-rose-500 mt-1">{visibleProblem}</p>}
    </div>
  );
}

function TypedVehicleField({ value, onChange, showProblem, labelClassName, inputClassName }: VehicleNumberFieldProps) {
  const problem = value.trim() ? vehicleNumberProblem(value) : null;
  const visibleProblem = problem && (showProblem || value.trim().length > 4) ? problem : null;
  return (
    <div>
      <label htmlFor="po-vehicle-number" className={labelClassName ?? 'block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1'}>
        Vehicle number (diesel is for), optional
      </label>
      <input
        id="po-vehicle-number"
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        placeholder="e.g. CG07LY4441 or Auto - 1234"
        autoComplete="off"
        aria-invalid={Boolean(visibleProblem)}
        aria-describedby={visibleProblem ? 'po-vehicle-number-problem' : undefined}
        className={
          inputClassName ??
          'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold'
        }
      />
      {visibleProblem && (
        <p id="po-vehicle-number-problem" className="text-xs text-rose-500 mt-1">
          {visibleProblem}
        </p>
      )}
    </div>
  );
}
