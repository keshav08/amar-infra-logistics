'use client';

import React from 'react';
import { TrendingUp, Users } from 'lucide-react';
import { noteClass } from '@/components/dashboard/DashboardParts';
import { cellText } from '@/lib/explorer';
import type { ExploreRow } from '@/lib/explorer-sets';
import { formatDate, formatINR } from '@/lib/utils';
import { useSay } from './use-say';

/** Items bought above their last rate, or cheaper elsewhere, in words: rows of the "Rate check" list. */
export function RateLines({ rows, onOpen }: { rows: readonly ExploreRow[]; onOpen: (row: ExploreRow) => void }) {
  const say = useSay();
  const rate = (r: ExploreRow, f: string) => cellText(r.cells[f], 'rate');
  return (
    <ul className="divide-y divide-line-subtle">
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen(r)} className="w-full text-left py-2.5 px-2 -mx-2 rounded-lg hover:bg-surface-muted space-y-1" data-testid="rate-line">
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-bold text-fg min-w-0 break-words">{String(r.cells.item)}</span>
              <span className="text-sm font-bold tabular-nums whitespace-nowrap text-fg">
                {rate(r, 'rate')} <span className={`${noteClass} font-normal`}>/ {String(r.cells.unit ?? '')}</span>
              </span>
            </span>
            <span className={`${noteClass} block`}>
              {String(r.cells.po)}, {formatDate(String(r.cells.date))}
            </span>
            {r.cells.extra ? (
              <span className="flex gap-1.5 text-xs text-fg">
                <TrendingUp className="w-3.5 h-3.5 shrink-0 mt-px text-rose-700 dark:text-rose-400" aria-hidden="true" />
                {say('{percent}% above the last rate, {rate} from {party} on {day}. {extra} more in all.', { percent: Number(r.cells.rise), rate: rate(r, 'lastRate'), party: String(r.cells.lastParty), day: formatDate(String(r.cells.lastDay)), extra: formatINR(Number(r.cells.extra)) })}
              </span>
            ) : null}
            {r.cells.saving ? (
              <span className="flex gap-1.5 text-xs text-fg">
                <Users className="w-3.5 h-3.5 shrink-0 mt-px text-lane-fg" aria-hidden="true" />
                {say('{party} gave it at {rate} on {day}. {saving} less in all.', { party: String(r.cells.cheaperParty), rate: rate(r, 'cheaperRate'), day: formatDate(String(r.cells.cheaperDay)), saving: formatINR(Number(r.cells.saving)) })}
              </span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
