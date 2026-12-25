'use client';

import React from 'react';
import { noteClass } from '@/components/dashboard/DashboardParts';
import { changeOf, comparesLines, figureText, measure, measureKind, measureLabel, type ComparedRows, type ViewSpec } from '@/lib/explorer';
import { setOf, type ExploreRow } from '@/lib/explorer-sets';
import { dateRangeSaid } from './dates-said';
import { ChangeMark } from './ExploreResult';
import { useSay } from './use-say';

/** The view's figures now, in the period it is compared with, and the change (Sunny, 25 Dec). */
export function CompareStrip({ rows, before, spec, small }: { rows: readonly ExploreRow[]; before: ComparedRows; spec: ViewSpec; small?: boolean }) {
  const say = useSay();
  const set = setOf(spec.set);
  // The number of records is always among them
  const measures = [...spec.measures, ...(spec.measures.some((m) => m.how === 'count') || small ? [] : [{ f: '', how: 'count' as const }])].slice(0, small ? 1 : undefined);
  return (
    <section aria-label={say('Compared')} className={small ? 'mb-3' : 'rounded-2xl border border-line bg-surface p-4'} data-testid="explore-compared">
      <p className={noteClass}>{say('{now}, against {before}', { now: dateRangeSaid(say, before.now), before: dateRangeSaid(say, before.before) })}</p>
      <dl className="mt-1 flex flex-wrap gap-x-8 gap-y-3">
        {measures.map((m, i) => {
          const kind = measureKind(set, m);
          const [now, then] = [measure(rows, set, m), measure(before.rows, set, m)];
          return (
            <div key={i}>
              <dt className={noteClass}>{measureLabel(set, m, say)}</dt>
              <dd className="text-base font-extrabold tabular-nums text-fg">
                {figureText(now, kind, say)} <ChangeMark change={changeOf(now, then)} className="ml-1" />
                <span className="block text-xs font-normal text-fg-muted">{say('was {figure}', { figure: figureText(then, kind, say) })}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      {!small && spec.show !== 'list' && !comparesLines(spec) && <p className={`${noteClass} mt-2`}>{say('Added up by dates or spread across columns, the lines below are of these dates alone.')}</p>}
    </section>
  );
}
