'use client';

import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ListSort, SortDirection } from '@/lib/list-sort';

/**
 * A table header that sorts the list by its column: the first tap sorts (dates and amounts newest or largest first,
 * text A to Z), the next tap flips it. `aria-sort` tells screen readers the current order.
 */
export function SortableTh<T>({
  sort,
  column,
  className = '',
  children,
}: {
  sort: ListSort<T>;
  column: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const active = sort.key === column;
  const label = children ?? sort.columns.find((c) => c.key === column)?.label ?? column;
  const Icon = !active ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown;
  const alignRight = /\btext-right\b/.test(className);
  const alignCenter = /\btext-center\b/.test(className);
  return (
    <th scope="col" className={className} aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => sort.sortBy(column)}
        className={`inline-flex items-center gap-1 font-bold hover:text-slate-900 dark:hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-500 rounded ${
          alignRight ? 'flex-row-reverse' : ''
        } ${alignCenter ? 'mx-auto' : ''}`}
      >
        <span>{label}</span>
        <Icon aria-hidden="true" className={`w-3 h-3 shrink-0 ${active ? 'text-teal-600 dark:text-teal-400' : 'text-slate-400 opacity-60'}`} />
      </button>
    </th>
  );
}

const DIRECTION_TEXT: Record<SortDirection, string> = { asc: 'Oldest / A–Z / smallest first', desc: 'Newest / Z–A / largest first' };

/**
 * The phone's stand-in for the table headers: "Sort by" a column, and a button that flips the order. Hide it where
 * the table's headers show (`className="md:hidden"`), or leave it showing for lists that are cards on every screen.
 */
export function SortMenu<T>({ sort, className = '', label = 'Sort by' }: { sort: ListSort<T>; className?: string; label?: string }) {
  const id = React.useId();
  const flipped: SortDirection = sort.direction === 'asc' ? 'desc' : 'asc';
  return (
    <div className={`flex items-center justify-end gap-2 text-xs ${className}`} data-testid="sort-menu">
      <label htmlFor={id} className="text-slate-500 dark:text-slate-400 font-semibold">
        {label}
      </label>
      <select
        id={id}
        value={sort.key}
        onChange={(e) => sort.sortBy(e.target.value)}
        className="h-9 px-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold"
      >
        {sort.columns.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => sort.set(sort.key, flipped)}
        aria-label={`Sort order: ${DIRECTION_TEXT[sort.direction]}. Tap to flip.`}
        title={DIRECTION_TEXT[sort.direction]}
        className="h-9 w-9 flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-teal-700 dark:text-teal-300 active:scale-95"
      >
        {sort.direction === 'asc' ? <ArrowUp className="w-4 h-4" /> : <ArrowDown className="w-4 h-4" />}
      </button>
    </div>
  );
}
