'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import { fleetNumberProblem, vehicleKey } from '@/lib/fleet';
import { isTransportAccount } from '@/lib/transport-dept';
import { SuggestBox } from '@/components/common/SuggestBox';
import type { UserProfile, Vehicle } from '@/types';

const ADD = '__add_vehicle__';

/**
 * A vehicle picked from the fleet (client 15 Dec, item 3): type part of the number, pick with the arrow keys and
 * Enter. A number not in the list is refused; the Director and T.D get "+ Add vehicle" for it, marked for the
 * Director to check.
 */
export function VehiclePicker({
  value,
  onType,
  onPick,
  actor,
  ariaLabel,
  inputClassName,
  testId,
  onError,
}: {
  /** What is typed in the box. */
  value: string;
  onType: (text: string) => void;
  onPick: (vehicle: Vehicle) => void;
  actor: Pick<UserProfile, 'id' | 'name' | 'role'>;
  ariaLabel: string;
  inputClassName: string;
  testId?: string;
  onError?: (message: string) => void;
}) {
  const fleet = dbStore.getVehicles({ activeOnly: true });
  const key = vehicleKey(value);
  const account = dbStore.getUsers().find((u) => u.id === actor.id) ?? actor;
  const mayAdd = actor.role === 'director' || isTransportAccount(account);
  const matching = fleet.filter((v) => !key || vehicleKey(v.number).includes(key)).slice(0, 40);
  const exact = fleet.some((v) => vehicleKey(v.number) === key);
  const options = [
    ...matching.map((v) => ({ key: v.id, label: v.number, hint: [v.type, v.site_name].filter(Boolean).join(' • ') || undefined })),
    ...(mayAdd && key.length > 4 && !exact ? [{ key: ADD, label: `+ Add vehicle ${key}` }] : []),
  ];
  const pick = (optionKey: string) => {
    if (optionKey !== ADD) {
      const vehicle = fleet.find((v) => v.id === optionKey);
      if (vehicle) onPick(vehicle);
      return;
    }
    const problem = fleetNumberProblem(key);
    if (problem) return onError?.(problem);
    try {
      onPick(dbStore.addVehicle({ number: key, fromIssue: actor.role !== 'director' }, actor));
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Could not add the vehicle.');
    }
  };
  return (
    <SuggestBox
      value={value}
      onType={onType}
      options={options}
      onPick={(o) => pick(o.key)}
      ariaLabel={ariaLabel}
      listLabel="Fleet vehicles"
      placeholder={fleet.length ? 'Type the number: 4441, CG07…' : 'No vehicles in the fleet list yet'}
      listTestId={testId}
      openOnFocus
      styles={{
        input: inputClassName,
        list: 'mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 shadow-lg',
        option: 'px-3 py-2 text-xs cursor-pointer font-semibold',
        optionActive: 'bg-teal-500/15',
        optionIdle: 'hover:bg-slate-50 dark:hover:bg-slate-800',
      }}
    />
  );
}
