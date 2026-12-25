'use client';

import React, { useMemo, useState } from 'react';
import { Card, noteClass } from '@/components/dashboard/DashboardParts';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { daysSaid } from '@/lib/explorer-words';
import { AT_WORDS, TIMED_STEPS, type LifeRow, type TimedStep } from '@/lib/requirement-lifecycle';
import { stepTimes, stepTimesBy, type TimesBy, type TimesLine } from '@/lib/step-times';
import { Pills } from './ExploreParts';
import { STEP_ICON } from './LifecycleParts';
import { useSay } from './use-say';

/** What each step is counted from and to. */
const COUNTS: Record<TimedStep, string> = {
  approved: 'From the requirement to its approval',
  ordered: 'From the approval to the PO',
  sent: 'From the PO to the challan',
  received: 'From the challan to the last receipt',
  billed: 'From the receipt to the bill',
  paid: 'From the bill to the last payment',
};
const BY: { id: 'step' | TimesBy; label: string }[] = [
  { id: 'step', label: 'By step' },
  { id: 'site', label: 'By site' },
  { id: 'party', label: 'By party' },
  { id: 'person', label: 'By person' },
];

/** Where time is lost (Sunny, 25 Dec): the average days of each step, for the requirements the dates and filters leave. */
export function LifecycleTimes({ rows, limits, onStep, onName }: { rows: readonly LifeRow[]; limits: Record<TimedStep, number>; onStep: (step: TimedStep) => void; onName: (by: 'site' | 'party', name: string) => void }) {
  const say = useSay();
  const [by, setBy] = useState<'step' | TimesBy>('step');
  const all = useMemo(() => stepTimes(rows), [rows]);
  const lines = useMemo(() => (by === 'step' ? [] : stepTimesBy(rows, by)), [rows, by]);
  return (
    <div className="space-y-3" data-testid="lifecycle-times">
      <Pills label={say('Average days')} items={BY.map((b) => ({ ...b, label: say(b.label) }))} value={by} onPick={setBy} testId="lifecycle-times" />
      {by === 'step' ? <Steps line={all} limits={limits} onStep={onStep} /> : <Names key={by} by={by} lines={lines} onName={onName} />}
      <p className={noteClass}>{say('Only finished steps are in the averages. A requirement with several POs counts once for each PO.')}</p>
    </div>
  );
}

function Steps({ line, limits, onStep }: { line: TimesLine; limits: Record<TimedStep, number>; onStep: (step: TimedStep) => void }) {
  const say = useSay();
  const top = Math.max(1, ...TIMED_STEPS.map((s) => Math.max(line.steps[s].average ?? 0, limits[s] || 0)));
  const slowest = TIMED_STEPS.reduce((a, b) => ((line.steps[b].average ?? 0) > (line.steps[a].average ?? 0) ? b : a));
  return (
    <Card title={say('Average days for each step')} note={line.done ? say('The longest is {step}. The line marks the time limit.', { step: say(AT_WORDS[slowest]) }) : undefined}>
      <ul className="space-y-1">
        {TIMED_STEPS.map((step) => {
          const t = line.steps[step];
          const Icon = STEP_ICON[step];
          const limit = limits[step];
          const slow = Boolean(limit && t.average !== undefined && t.average > limit);
          return (
            <li key={step}>
              <button type="button" onClick={() => onStep(step)} className="block w-[calc(100%+1rem)] -mx-2 px-2 py-2 text-left rounded-lg hover:bg-surface-muted" data-testid={`lifecycle-time-${step}`}>
                <span className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-2 min-w-0 font-bold text-fg">
                    <Icon className="w-4 h-4 shrink-0 text-fg-muted" aria-hidden="true" /> {say(AT_WORDS[step])}
                  </span>
                  <span className={`font-extrabold tabular-nums whitespace-nowrap ${slow ? 'text-rose-700 dark:text-rose-400' : 'text-fg'}`}>{t.average === undefined ? '–' : daysSaid(say, t.average)}</span>
                </span>
                <span className="relative block h-3 mt-1.5" aria-hidden="true">
                  <span className="absolute inset-y-0 left-0 rounded-r" style={{ width: `${Math.max(t.average ? 0.6 : 0, ((t.average ?? 0) / top) * 100)}%`, background: 'var(--primary)' }} />
                  {limit > 0 && <span className="absolute -inset-y-1 w-0.5 bg-fg" style={{ left: `calc(${(limit / top) * 100}% - 2px)` }} />}
                </span>
                <span className={`${noteClass} block mt-1.5`}>
                  {say(COUNTS[step])}. {say('{n} done', { n: t.done.toLocaleString('en-IN') })}
                  {t.longest ? `, ${say('longest {days}', { days: daysSaid(say, t.longest) })}` : ''}
                  {limit ? `, ${say('limit {days}', { days: daysSaid(say, limit) })}` : ''}
                  {t.waiting ? `. ${say('{n} waiting now, {days} on average', { n: t.waiting.toLocaleString('en-IN'), days: daysSaid(say, t.waitingAverage ?? 0) })}` : ''}
                  {t.over ? <span className="font-bold text-rose-700 dark:text-rose-400">, {say('{n} over the limit', { n: t.over.toLocaleString('en-IN') })}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const cell = 'py-2.5 px-3 text-sm text-right tabular-nums whitespace-nowrap';

function Names({ by, lines, onName }: { by: TimesBy; lines: TimesLine[]; onName: (by: 'site' | 'party', name: string) => void }) {
  const say = useSay();
  const paged = usePagedRows(lines, by);
  if (!lines.length) return <p className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted">{say('No step is finished in these dates and filters.')}</p>;
  // One shade for days: the slowest cell is the darkest
  const top = Math.max(1, ...lines.flatMap((l) => TIMED_STEPS.map((s) => l.steps[s].average ?? 0)));
  const heading = say({ site: 'Site', party: 'Party', person: 'Person who did the step' }[by]);
  return (
    <div className="rounded-2xl border border-line bg-surface overflow-hidden">
      <p className={`${noteClass} p-3`}>{say('Average days for each step, the slowest first. The darker, the longer.')}</p>
      <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={say('Average days for each step')}>
        <table className="w-full" data-testid="lifecycle-times-table">
          <thead className="bg-surface-muted text-xs text-fg-muted">
            <tr>
              <th scope="col" className="py-2.5 px-3 text-left font-bold sticky left-0 bg-surface-muted">{heading}</th>
              {TIMED_STEPS.map((s) => (
                <th key={s} scope="col" className="py-2.5 px-3 text-right font-bold whitespace-nowrap">{say(AT_WORDS[s])}</th>
              ))}
              {by !== 'person' && <th scope="col" className="py-2.5 px-3 text-right font-bold whitespace-nowrap">{say('All steps')}</th>}
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((l) => (
              <tr key={l.name} className="border-t border-line-subtle">
                <th scope="row" className="py-2.5 px-3 text-left text-sm font-semibold sticky left-0 bg-surface min-w-32 max-w-60 break-words">
                  {by === 'person' ? (
                    say(l.name)
                  ) : (
                    <button type="button" onClick={() => onName(by, l.name)} className="text-left min-h-6 text-teal-700 dark:text-teal-300 hover:underline">
                      {l.name}
                    </button>
                  )}
                </th>
                {TIMED_STEPS.map((s) => {
                  const t = l.steps[s];
                  return (
                    <td key={s} className={`${cell} text-fg`} title={t.done ? say('{n} done', { n: t.done }) : undefined} style={t.average ? { background: `color-mix(in srgb, var(--primary) ${Math.round((t.average / top) * 42)}%, transparent)` } : undefined}>
                      {t.average === undefined ? <span className="text-fg-muted">–</span> : t.average}
                    </td>
                  );
                })}
                {by !== 'person' && <td className={`${cell} font-extrabold text-fg`}>{l.total}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore paged={paged} className="border-t border-line-subtle" />
    </div>
  );
}
