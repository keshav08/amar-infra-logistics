import type { DayRange } from '@/lib/dashboard-rows';
import type { Say } from '@/lib/explorer-words';
import { formatDate } from '@/lib/utils';

/** The dates chosen, in the language of the screen; a file has rangeText's. */
export function dateRangeSaid(say: Say, { from, to }: DayRange): string {
  if (from <= '1900-01-01') return to >= '2999-12-31' ? say('All dates') : say('Up to {day}', { day: formatDate(to) });
  return from === to ? formatDate(from) : say('{from} to {to}', { from: formatDate(from), to: formatDate(to) });
}
