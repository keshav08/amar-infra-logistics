'use client';

import React from 'react';
import { AlarmClock, CheckCircle2, ChevronRight } from 'lucide-react';
import { stuckLineText, type StuckLine } from '@/lib/stuck-work';

/**
 * The Director's "Today" card at the top of the home screen (enhancement 2): the same stuck-work lines as the
 * morning alert, each opening the tab where it is acted on.
 */
export function TodaySummaryCard({ lines, onOpen }: { lines: StuckLine[]; onOpen: (tab: StuckLine['tab']) => void }) {
  return (
    <section aria-labelledby="today-heading" className="bg-surface border border-line rounded-3xl shadow-xs px-4 sm:px-5 py-4" data-testid="today-summary">
      <h2 id="today-heading" className="flex items-center gap-2 text-sm font-black text-slate-900 dark:text-slate-100">
        <AlarmClock className="w-4 h-4 text-amber-600" aria-hidden />
        Today: work that is waiting
      </h2>
      {lines.length === 0 ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-4 h-4" aria-hidden />
          Nothing is stuck. No approvals over a day, no late deliveries, nothing overdue.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
          {lines.map((line) => (
            <li key={line.id}>
              <button
                type="button"
                data-testid={`today-${line.id}`}
                onClick={() => onOpen(line.tab)}
                className="w-full flex items-center justify-between gap-3 py-2 text-left text-sm text-slate-800 dark:text-slate-200 hover:text-teal-700 dark:hover:text-teal-300"
              >
                <span>
                  <span
                    className={`inline-block w-2 h-2 rounded-full mr-2 align-middle ${
                      line.id === 'bills_overdue' || line.id === 'late_deliveries' ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                    aria-hidden
                  />
                  {stuckLineText(line)}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">The same list comes as an alert each morning after 8 AM.</p>
    </section>
  );
}
