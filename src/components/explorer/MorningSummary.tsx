'use client';

import React, { useMemo, useState } from 'react';
import { ArrowRight, Sunrise, X } from 'lucide-react';
import { cardClass, noteClass } from '@/components/dashboard/DashboardParts';
import { startSpec, type Filter, type ViewSpec } from '@/lib/explorer';
import type { Explorer, SetId } from '@/lib/explorer-sets';
import { countSaid, daysSaid } from '@/lib/explorer-words';
import { morningOf, type MovedId } from '@/lib/morning';
import { DUE_SOON_DAYS } from '@/lib/payment-due';
import { formatDate, formatINR } from '@/lib/utils';
import { iconButton, linkClass } from './ExploreParts';
import { useSay } from './use-say';

/** What moved, in words, and the list and the day that show it. */
const MOVED: Record<MovedId, { words: [string, string]; set: SetId; day: string }> = {
  raised: { words: ['requirement raised', 'requirements raised'], set: 'requirements', day: 'date' },
  approved: { words: ['requirement approved', 'requirements approved'], set: 'lifecycle', day: 'approved' },
  ordered: { words: ['PO made', 'POs made'], set: 'orders', day: 'date' },
  received: { words: ['delivery received', 'deliveries received'], set: 'deliveries', day: 'date' },
  billed: { words: ['bill received', 'bills received'], set: 'bills', day: 'date' },
  paid: { words: ['payment made', 'payments made'], set: 'payments', day: 'date' },
};
const STUCK_SHOWN = 3;

const seenKey = (userId: string) => `explorer_morning_closed_${userId}`;
const closedOn = (userId: string) => {
  try {
    return localStorage.getItem(seenKey(userId));
  } catch {
    return null;
  }
};

/** The first thing on the board each morning: what moved yesterday, what is stuck, what is due. Closed, it is away until the next day. */
export function MorningSummary({ explorer, userId, onView, onRequirement, onStuck }: { explorer: Explorer; userId: string; onView: (spec: ViewSpec) => void; onRequirement: (id: string) => void; onStuck: () => void }) {
  const say = useSay();
  const { today } = explorer;
  const [closed, setClosed] = useState(() => closedOn(userId) === today);
  const { yesterday, moved, stuck, overdue, dueSoon } = useMemo(() => morningOf(explorer.data, explorer.life(), today), [explorer, today]);
  const keep = (next: boolean) => {
    setClosed(next);
    try {
      if (next) localStorage.setItem(seenKey(userId), today);
      else localStorage.removeItem(seenKey(userId));
    } catch {
      // A browser that keeps nothing shows it again at the next opening
    }
  };
  if (closed) {
    return (
      <button type="button" className={`${linkClass} inline-flex items-center gap-1.5`} onClick={() => keep(false)} data-testid="morning-show">
        <Sunrise className="w-4 h-4" aria-hidden="true" /> {say('Show the morning summary')}
      </button>
    );
  }
  /** One day of a list, whatever the dates at the top. */
  const ofYesterday = (id: MovedId) => {
    const { set, day } = MOVED[id];
    onView({ ...startSpec(set), on: '', filters: [...(set === 'lifecycle' ? [] : startSpec(set).filters), { f: day, min: yesterday, max: yesterday }] });
  };
  const owed = (filter: Filter) => onView({ ...startSpec('owed'), filters: [filter], sort: { f: 'daysLate', down: true } });
  const line = 'w-full flex items-baseline justify-between gap-3 min-h-9 py-1.5 px-2 -mx-2 rounded-lg text-left text-sm text-fg hover:bg-surface-muted';
  return (
    <section aria-labelledby="morning-title" className={cardClass} data-testid="morning-summary">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <h2 id="morning-title" className="text-base font-extrabold text-fg flex items-center gap-2">
            <Sunrise className="w-5 h-5 text-lane-fg" aria-hidden="true" /> {say('Morning summary')}
          </h2>
          <p className={noteClass}>{formatDate(today)}</p>
        </div>
        <button type="button" className={iconButton} aria-label={say('Close {what}', { what: say('Morning summary').toLowerCase() })} onClick={() => keep(true)} data-testid="morning-close">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-3">
        <div>
          <h3 className="text-xs font-bold text-fg-muted">{say('Yesterday, {day}', { day: formatDate(yesterday) })}</h3>
          {moved.length === 0 && <p className="py-2 text-sm text-fg-muted">{say('Nothing was entered.')}</p>}
          {moved.map((m) => (
            <button key={m.id} type="button" onClick={() => ofYesterday(m.id)} className={line} data-testid={`morning-${m.id}`}>
              <span>
                <strong>{m.count.toLocaleString('en-IN')}</strong> {say(MOVED[m.id].words[m.count === 1 ? 0 : 1])}
              </span>
              {m.amount ? <span className="font-bold tabular-nums whitespace-nowrap">{formatINR(m.amount)}</span> : null}
            </button>
          ))}
        </div>
        <div>
          <h3 className="text-xs font-bold text-fg-muted">{say('Stuck over the time limit')}</h3>
          {stuck.length === 0 && <p className="py-2 text-sm text-fg-muted">{say('Nothing is stuck.')}</p>}
          {stuck.slice(0, STUCK_SHOWN).map((r) => (
            <button key={r.id} type="button" onClick={() => onRequirement(r.id)} className={`${line} flex-col !gap-0`} data-testid="morning-stuck">
              <span className="font-semibold">{r.subject}, <span className="font-normal">{r.site}</span></span>
              <span className="text-xs text-rose-700 dark:text-rose-400">
                {say(r.where)}, {say('{days} over the limit', { days: daysSaid(say, r.over!) })}
              </span>
            </button>
          ))}
          {stuck.length > 0 && (
            <button type="button" onClick={onStuck} className={`${linkClass} inline-flex items-center gap-1`} data-testid="morning-all-stuck">
              {say('See all {n}', { n: stuck.length.toLocaleString('en-IN') })} <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div>
          <h3 className="text-xs font-bold text-fg-muted">{say('Due for payment')}</h3>
          {overdue.count + dueSoon.count === 0 && <p className="py-2 text-sm text-fg-muted">{say('Nothing is due this week.')}</p>}
          {overdue.count > 0 && (
            <button type="button" onClick={() => owed({ f: 'daysLate', min: 1 })} className={line} data-testid="morning-overdue">
              <span className="text-rose-700 dark:text-rose-400 font-semibold">{say('{bills} past the due date', { bills: countSaid(say, overdue.count, ['bill', 'bills']) })}</span>
              <span className="font-bold tabular-nums whitespace-nowrap">{formatINR(overdue.amount)}</span>
            </button>
          )}
          {dueSoon.count > 0 && (
            <button type="button" onClick={() => owed({ f: 'daysLate', min: -DUE_SOON_DAYS, max: 0 })} className={line} data-testid="morning-due">
              <span>{say('{bills} due in {n} days', { bills: countSaid(say, dueSoon.count, ['bill', 'bills']), n: DUE_SOON_DAYS })}</span>
              <span className="font-bold tabular-nums whitespace-nowrap">{formatINR(dueSoon.amount)}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
