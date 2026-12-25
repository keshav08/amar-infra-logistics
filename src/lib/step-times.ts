import { roundQty } from './amounts';
import { TIMED_STEPS, type LifeRow, type StepSpan, type TimedStep } from './requirement-lifecycle';

/** Where the time goes (Sunny, 25 Dec): how many days each step takes on average, whole or by site, party or person. */

export type TimesBy = 'site' | 'party' | 'person';

export interface StepTime {
  /** Finished steps counted, and their average in days. */
  done: number;
  average?: number;
  /** The longest one. */
  longest?: number;
  /** Still at this step, their average wait so far, and those over the limit. */
  waiting: number;
  waitingAverage?: number;
  over: number;
}
export interface TimesLine {
  name: string;
  steps: Record<TimedStep, StepTime>;
  /** All its steps one after another: the days a purchase takes there. */
  total: number;
  done: number;
}

const mean = (days: readonly number[]) => (days.length ? roundQty(days.reduce((a, b) => a + b, 0) / days.length) : undefined);
const oneDecimal = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 10) / 10);

interface Held {
  spans: StepSpan[];
  rows: LifeRow[];
}
function lineOf(name: string, { spans, rows }: Held): TimesLine {
  const steps = Object.fromEntries(
    TIMED_STEPS.map((step): [TimedStep, StepTime] => {
      const days = spans.filter((s) => s.step === step).map((s) => s.days);
      const here = rows.filter((r) => r.at === step);
      return [step, { done: days.length, average: oneDecimal(mean(days)), longest: days.length ? Math.max(...days) : undefined, waiting: here.length, waitingAverage: oneDecimal(mean(here.map((r) => r.waited ?? 0))), over: here.filter((r) => r.over).length }];
    })
  ) as Record<TimedStep, StepTime>;
  return { name, steps, total: oneDecimal(TIMED_STEPS.reduce((n, s) => n + (steps[s].average ?? 0), 0))!, done: spans.length };
}

export const stepTimes = (rows: readonly LifeRow[]): TimesLine => lineOf('', { spans: rows.flatMap((r) => r.spans), rows: [...rows] });

/** The same for each site, party or person, the slowest first. What waits now belongs to no person yet. */
export function stepTimesBy(rows: readonly LifeRow[], by: TimesBy): TimesLine[] {
  const held = new Map<string, Held>();
  const at = (name: string) => {
    const key = name.trim().toLowerCase();
    if (!held.has(key)) held.set(key, { spans: [], rows: [] });
    return { key, group: held.get(key)! };
  };
  const names = new Map<string, string>();
  const put = (name: string, add: (g: Held) => void) => {
    if (!name.trim()) return;
    const { key, group } = at(name);
    if (!names.has(key)) names.set(key, name.trim());
    add(group);
  };
  for (const r of rows) {
    if (by === 'site') put(r.site, (g) => { g.spans.push(...r.spans); g.rows.push(r); });
    if (by === 'party') {
      for (const s of r.spans) if (s.party) put(s.party, (g) => g.spans.push(s));
      // With several parties it is not known here whose turn it is
      if (r.parties.length === 1) put(r.parties[0], (g) => g.rows.push(r));
    }
    if (by === 'person') for (const s of r.spans) put(s.person, (g) => g.spans.push(s));
  }
  return [...held].map(([key, g]) => lineOf(names.get(key)!, g)).filter((l) => l.done > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}
