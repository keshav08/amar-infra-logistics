'use client';

import React, { useState } from 'react';
import { mainButton, noteClass } from '@/components/dashboard/DashboardParts';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { dbStore } from '@/lib/db-store';
import { AT_WORDS, DEFAULT_STEP_DAYS, stepDaysOf, TIMED_STEPS, type TimedStep } from '@/lib/requirement-lifecycle';
import type { UserProfile } from '@/types';
import { labelClass, linkClass } from './ExploreParts';
import { useSay } from './use-say';

const typedFrom = (days: Record<TimedStep, number>) => Object.fromEntries(TIMED_STEPS.map((s) => [s, days[s] ? String(days[s]) : ''])) as Record<TimedStep, string>;

/** How many days each step may take (Sunny, 25 Dec): the Director types them, in Settings or on Lifecycle; others read them. */
export function StepLimits({ user }: { user: Pick<UserProfile, 'name' | 'role'> }) {
  const say = useSay();
  const days = stepDaysOf(dbStore.getAppSettings());
  const [typed, setTyped] = useState(() => typedFrom(days));
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  if (user.role !== 'director') {
    return (
      <div className="space-y-2">
        <dl className="grid grid-cols-3 sm:grid-cols-6 gap-3">
          {TIMED_STEPS.map((s) => (
            <div key={s}>
              <dt className={noteClass}>{say(AT_WORDS[s])}</dt>
              <dd className="text-sm font-bold text-fg">{days[s] ? say(days[s] === 1 ? '{n} day' : '{n} days', { n: days[s] }) : say('No limit')}</dd>
            </div>
          ))}
        </dl>
        <p className={noteClass}>{say('The Director sets these.')}</p>
      </div>
    );
  }
  return (
    <form
      className="space-y-3"
      data-testid="step-limits"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          dbStore.setStepDays(Object.fromEntries(TIMED_STEPS.map((s) => [s, Number(typed[s] || 0)])), user);
          setSaid({ text: say('Saved. Lifecycle uses these limits now, for everyone.') });
        } catch (err) {
          setSaid({ text: err instanceof Error ? err.message : say('It could not be saved.'), bad: true });
        }
      }}
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {TIMED_STEPS.map((s) => (
          <label key={s} className="block min-w-0">
            <span className={labelClass}>{say('{step}, days', { step: say(AT_WORDS[s]) })}</span>
            <input type="text" inputMode="numeric" value={typed[s]} placeholder={say('No limit')} onChange={(e) => { setTyped({ ...typed, [s]: e.target.value.replace(/\D/g, '').slice(0, 3) }); setSaid(undefined); }} className={`${filterFieldClass} h-11`} data-testid={`step-limit-${s}`} />
          </label>
        ))}
      </div>
      <p className={noteClass}>{say('How long a requirement may wait at each step. Past it, Lifecycle shows it in red, at the top. Leave one empty for no limit.')}</p>
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={mainButton} data-testid="step-limits-save">
          {say('Save')}
        </button>
        <button type="button" className={linkClass} onClick={() => setTyped(typedFrom(DEFAULT_STEP_DAYS))}>
          {say('Back to the usual limits')}
        </button>
      </div>
      <p role="status" className={`text-sm font-bold empty:hidden ${said?.bad ? 'text-rose-700 dark:text-rose-400' : 'text-fg'}`}>{said?.text}</p>
    </form>
  );
}
