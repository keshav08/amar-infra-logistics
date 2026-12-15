'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { canAddParty } from '@/lib/party-add';
import { creditDaysProblem } from '@/lib/payment-due';
import type { VendorMaster } from '@/types';

/**
 * A party's credit days, with a small editor for the purchase team and the Director (enhancement 3): the days the
 * party gives to pay after its bill, from which each bill's due date is worked out.
 */
export function PartyCreditDays({ vendor }: { vendor: Pick<VendorMaster, 'id' | 'name' | 'credit_days'> }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const mayEdit = canAddParty(currentUser);
  const days = vendor.credit_days;

  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    setValue(days === undefined ? '' : String(days));
    setError('');
    setEditing(true);
  };

  const save = () => {
    const next = value.trim() === '' ? undefined : Number(value);
    const problem = creditDaysProblem(next);
    if (problem) return setError(problem);
    try {
      dbStore.setPartyCreditDays(vendor.id, next, currentUser);
      setEditing(false);
      showToast(next === undefined ? `Credit days taken off ${vendor.name}.` : `${vendor.name}: bills now due ${next} days after the bill date.`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credit days were not saved.');
    }
  };

  if (editing) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 text-xs" onClick={(e) => e.stopPropagation()} data-testid={`credit-days-editor-${vendor.id}`}>
        <label className="font-semibold text-slate-600 dark:text-slate-300" htmlFor={`credit-days-${vendor.id}`}>
          Credit days
        </label>
        <input
          id={`credit-days-${vendor.id}`}
          type="number"
          inputMode="numeric"
          min={0}
          max={365}
          step={1}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditing(false);
            }
          }}
          placeholder="none"
          className="w-16 h-7 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 font-mono text-slate-900 dark:text-slate-100"
        />
        <button type="button" onClick={save} className="h-7 px-2 rounded-md bg-teal-600 text-white font-bold hover:bg-teal-500">
          Save
        </button>
        <button type="button" onClick={() => setEditing(false)} className="h-7 px-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
          Cancel
        </button>
        {error && (
          <span role="alert" className="basis-full text-rose-600 dark:text-rose-400 font-semibold">
            {error}
          </span>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-normal text-slate-500 dark:text-slate-400" data-testid={`credit-days-${vendor.id}`}>
      {days === undefined ? 'No credit days set' : `${days} credit days`}
      {mayEdit && (
        <button type="button" onClick={start} className="font-bold text-teal-700 dark:text-teal-400 hover:underline">
          {days === undefined ? 'Set' : 'Change'}
        </button>
      )}
    </span>
  );
}
