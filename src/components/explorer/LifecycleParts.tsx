'use client';

import React from 'react';
import { ClipboardList, FileText, Flag, IndianRupee, LayoutList, PackageCheck, Receipt, ShieldCheck, Truck, X, type LucideIcon } from 'lucide-react';
import { LIFE_STEPS, type LifeAt, type LifeRow, type LifeStep, type StepInfo } from '@/lib/requirement-lifecycle';
import type { Say } from '@/lib/explorer-words';
import { formatDate } from '@/lib/utils';
import { useSay } from './use-say';

export const STEP_ICON: Record<LifeAt | 'all', LucideIcon> = { all: LayoutList, asked: ClipboardList, approved: ShieldCheck, ordered: FileText, sent: Truck, received: PackageCheck, billed: Receipt, paid: IndianRupee, finished: Flag, stopped: X };

/** "12 Dec", for the narrow space under a step. */
const shortDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** How a step stands, in words. */
export function stepWords(info: StepInfo, say: Say): string {
  const note = info.note && say(info.note);
  switch (info.state) {
    case 'done': return info.day ? say('Done on {day}', { day: formatDate(info.day) }) : say('Done');
    case 'part': return note ?? (info.day ? say('Part done, last on {day}', { day: formatDate(info.day) }) : say('Part done'));
    case 'waiting': return note ?? say('Waiting');
    case 'skipped': return note ?? say('Not needed');
    case 'failed': return note ?? say('Refused');
    default: return say('Not yet');
  }
}

const LOOK: Record<StepInfo['state'], string> = {
  done: 'bg-teal-700 border-teal-700 text-white',
  part: 'bg-surface border-teal-600 text-teal-800 dark:text-teal-200',
  waiting: 'bg-surface border-line text-fg-muted',
  later: 'bg-surface border-line text-fg-muted/60',
  skipped: 'bg-surface border-dashed border-line text-fg-muted/60',
  failed: 'bg-rose-600 border-rose-600 text-white',
};

/** The payment step in words, so a bill still to be paid never reads "Paid" (Karan, 26 Dec evening). */
export function payWord(info: StepInfo): string {
  return info.state === 'done' ? 'Paid' : info.state === 'part' ? 'Part paid' : info.state === 'waiting' ? 'Not paid' : 'Payment';
}
/** Red where it stands: a step that takes too long, and a bill that is not paid. */
export const isRed = (row: Pick<LifeRow, 'at' | 'over'>): boolean => Boolean(row.over) || row.at === 'paid';

export function StepDot({ step, info, here, over, className = 'w-8 h-8' }: { step: LifeStep; info: StepInfo; here: boolean; over?: boolean; className?: string }) {
  const Icon = info.state === 'failed' ? X : STEP_ICON[step];
  return (
    <span aria-hidden="true" className={`relative z-1 grid place-items-center shrink-0 rounded-full border-2 ${here && over ? 'bg-rose-600 border-rose-600 text-white' : here ? 'bg-lane border-lane text-slate-950' : LOOK[info.state]} ${className}`}>
      <Icon className="w-4 h-4" />
    </span>
  );
}

/** The seven steps in a row: filled when done, yellow where it stands now (red when that takes too long, or the bill is not paid), dashed where it is not needed. */
export function StepTrack({ row }: { row: LifeRow }) {
  const say = useSay();
  return (
    <span className="grid grid-cols-7 isolate" role="list" aria-label={say('Steps')}>
      {LIFE_STEPS.map(({ id, label, short }, i) => {
        const info = row.steps[id];
        const here = row.at === id;
        const reached = i > 0 && ['done', 'part'].includes(info.state);
        return (
          <span key={id} role="listitem" className="relative flex flex-col items-center min-w-0 text-center">
            {i > 0 && <span aria-hidden="true" className={`absolute top-[15px] right-1/2 w-full h-0.5 ${reached ? 'bg-teal-700' : 'bg-line'}`} />}
            <StepDot step={id} info={info} here={here} over={isRed(row)} />
            <span aria-hidden="true" className="hidden sm:block text-xs font-bold text-fg mt-1">
              {say(id === 'paid' ? payWord(info) : short)}
            </span>
            <span aria-hidden="true" className={`text-xs tabular-nums max-sm:mt-1 ${here ? `font-bold ${isRed(row) ? 'text-rose-700 dark:text-rose-400' : 'text-lane-fg'}` : 'text-fg-muted'}`}>
              {info.day && !(here && info.state !== 'part') ? shortDay(info.day) : here ? (id === 'paid' ? <><span className="sm:hidden">{say('Not paid')}</span><span className="max-sm:hidden">{say('Now')}</span></> : say('Now')) : '–'}
            </span>
            <span className="sr-only">
              {say(label)}: {stepWords(info, say)}
              {here ? `. ${say(row.where)}` : ''}
            </span>
          </span>
        );
      })}
    </span>
  );
}
