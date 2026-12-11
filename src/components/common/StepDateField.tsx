'use client';

import React, { useState } from 'react';
import { DateField } from './DateField';
import { useAuth } from '@/context/AuthContext';
import { dbStore } from '@/lib/db-store';
import { mayBackDate, stepDateWindow, type StepBefore } from '@/lib/step-dates';
import { formatDate, todayDateKey } from '@/lib/utils';

/**
 * The date of a step (approval, PO, receipt, payment) for the Director entering an old purchase with past dates on
 * (QA 1112, K1): today unless changed, never after today, never before the step before it. Everyone else's steps are
 * dated today, so for them the box is not shown at all.
 */
export function useStepDate(): { show: boolean; date: string; setDate: (date: string) => void; dateFor: () => string | undefined } {
  const { currentUser } = useAuth();
  const show = mayBackDate(currentUser?.role, dbStore.getAppSettings());
  const [date, setDate] = useState(() => todayDateKey());
  // Only a date picked here is sent: with the box hidden the store dates the step today
  return { show, date, setDate, dateFor: () => (show && date ? date : undefined) };
}

interface StepDateFieldProps {
  /** "Approval date", "PO date", "Received date", "Payment date". */
  label: string;
  value: string;
  onChange: (date: string) => void;
  before?: StepBefore;
  id: string;
  className?: string;
  /** 'dark' on the forms that are dark in both themes (the PO form). */
  tone?: 'auto' | 'dark';
}

export function StepDateField({ label, value, onChange, before, id, className = '', tone = 'auto' }: StepDateFieldProps) {
  const range = stepDateWindow(before);
  const dark = tone === 'dark';
  return (
    <div className={className} data-testid={`${id}-wrap`}>
      <label htmlFor={id} className={`block text-xs font-bold mb-1 ${dark ? 'text-slate-200' : 'text-slate-800 dark:text-slate-200'}`}>
        {label}
      </label>
      <DateField
        id={id}
        data-testid={id}
        value={value}
        min={range.min}
        max={range.max}
        onChange={onChange}
        required
        className={`w-full h-9 rounded-xl border px-2.5 pr-9 text-xs focus:outline-none focus:border-teal-500 font-semibold ${
          dark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
        }`}
      />
      <p className={`mt-1 text-xs ${dark ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'}`}>
        {range.min ? `${formatDate(range.min)} (${before?.label}) to today` : 'Any day up to today'}. Past dates are on in Settings.
      </p>
    </div>
  );
}
