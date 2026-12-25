'use client';

import React, { useId, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { PRESET_LABELS, type PeriodPreset } from '@/lib/period-presets';
import { DateField } from './DateField';
import {
  FILTER_ALL,
  FILTER_KEYS,
  NO_FILTERS,
  filterChoiceLabel,
  filterChoices,
  filtersOn,
  matchesFilters,
  type FilterFacts,
  type FilterKey,
  type FilterState,
} from '@/lib/list-filter';

const ALL_LABELS: Record<FilterKey, string> = {
  owner: 'All creditor owners',
  party: 'All parties',
  site: 'All sites',
  material: 'All materials',
  status: 'Every status',
};
const FILTER_NAMES: Record<FilterKey, string> = { owner: 'Creditor owner', party: 'Party', site: 'Site', material: 'Material', status: 'Status' };

const DATE_CHOICES: PeriodPreset[] = ['today', 'yesterday', 'this_week', 'this_month', 'last_month', 'this_quarter', 'this_financial_year', 'all_time', 'custom'];

export const filterFieldClass =
  'h-10 w-full min-w-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-teal-500';

export interface ListFilter<T> {
  state: FilterState;
  set: (change: Partial<FilterState>) => void;
  clear: () => void;
  choices: Record<FilterKey, string[]>;
  /** The rows that match, in the order given. */
  rows: T[];
  /** A list that keeps showing work of any day: only the dates chosen, when this is on. */
  datesOn: boolean;
  setDatesOn: (on: boolean) => void;
  /** Changes whenever the filters do, for a list that then starts again at its first page. */
  key: string;
}

/** The shared filters of a list. `dateOf` is for a list that opens with any date: its rows follow the dates once asked. */
export function useListFilter<T>(allRows: readonly T[], factsOf: (row: T) => FilterFacts, dateOf?: (row: T) => string | undefined): ListFilter<T> {
  const [state, setState] = useState<FilterState>(NO_FILTERS);
  const [datesOn, setDatesOn] = useState(false);
  const { isDateInRange, range } = usePeriodFilter();
  // A row with no date matches no dates
  const rows = dateOf && datesOn ? allRows.filter((row) => Boolean(dateOf(row)) && isDateInRange(dateOf(row))) : allRows;
  const withFacts = rows.map((row) => ({ row, facts: factsOf(row) }));
  return {
    state,
    set: (change) => setState((prev) => ({ ...prev, ...change })),
    clear: () => {
      setState(NO_FILTERS);
      setDatesOn(false);
    },
    choices: filterChoices(
      withFacts.map((r) => r.facts),
      state
    ),
    rows: withFacts.filter((r) => matchesFilters(r.facts, state)).map((r) => r.row),
    datesOn,
    setDatesOn,
    key: JSON.stringify([state, datesOn, range]),
  };
}

/** The dates a list shows: the same period as the header's. With `any`, the list opens with every date. */
export function DateChoice({ any, testId }: { any?: { on: boolean; set: (on: boolean) => void }; testId: string }) {
  const { preset, range, setPreset, setCustomRange } = usePeriodFilter();
  const value = any && !any.on ? 'any' : preset;
  return (
    <>
      <select
        aria-label="Date"
        data-testid={`${testId}-date`}
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          any?.set(next !== 'any');
          if (next !== 'any') setPreset(next as PeriodPreset);
        }}
        className={filterFieldClass}
      >
        {any && <option value="any">Any date</option>}
        {DATE_CHOICES.map((p) => (
          <option key={p} value={p}>
            {p === 'custom' ? 'Pick dates' : PRESET_LABELS[p]}
          </option>
        ))}
      </select>
      {value === 'custom' && (
        <div className="col-span-full sm:max-w-sm grid grid-cols-2 gap-2">
          <DateField aria-label="From date" value={range.from} onChange={(d) => d && setCustomRange(d, d > range.to ? d : range.to)} className={`${filterFieldClass} pr-9`} />
          <DateField aria-label="To date" value={range.to} onChange={(d) => d && setCustomRange(d < range.from ? d : range.from, d)} className={`${filterFieldClass} pr-9`} />
        </div>
      )}
    </>
  );
}

/** Takes every filter of a list off again. Shown only while one is on. */
export function ClearFilters({ onClick, testId, label = 'Clear filters' }: { onClick: () => void; testId: string; label?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={`${testId}-clear`} className="inline-flex items-center gap-1 min-h-8 text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline">
      <X className="w-3.5 h-3.5" aria-hidden="true" /> {label}
    </button>
  );
}

/**
 * One filter bar for the PO, Challan, GRN and Invoice lists (Karan's PDF of 24 Dec, point 12): search, date, creditor
 * owner, party, site, material and status, in the same order everywhere. A phone shows the search and a "Filters"
 * button that opens the rest. A filter with nothing to choose from stays away.
 */
export function ListFilterBar<T>({
  filter,
  testId,
  placeholder,
  anyDate = false,
  extra,
  children,
}: {
  filter: ListFilter<T>;
  testId: string;
  placeholder: string;
  /** The list opens with every date, so waiting work is never hidden; picking dates narrows it. */
  anyDate?: boolean;
  /** One more filter of this list alone, beside the shared ones. */
  extra?: React.ReactNode;
  /** Buttons beside the search. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { state, set, choices } = filter;
  const on = filtersOn(state) + Number(anyDate && filter.datesOn);
  return (
    <div className="space-y-2 text-xs" data-testid={`${testId}-filters`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[180px]">
          <span className="sr-only">{placeholder}</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" value={state.search} onChange={(e) => set({ search: e.target.value })} placeholder={placeholder} className={`${filterFieldClass} pl-9 font-medium`} />
        </label>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={panelId}
          className={`sm:hidden h-10 px-3 rounded-xl border font-bold flex items-center gap-1.5 shrink-0 ${
            open || on > 0 ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300' : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> Filters{on > 0 ? ` (${on})` : ''}
        </button>
        {children}
      </div>
      <div id={panelId} className={`${open ? 'grid' : 'hidden'} sm:grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2`}>
        <DateChoice testId={testId} any={anyDate ? { on: filter.datesOn, set: filter.setDatesOn } : undefined} />
        {FILTER_KEYS.map((key) =>
          choices[key].length === 0 ? null : (
            <select
              key={key}
              aria-label={FILTER_NAMES[key]}
              data-testid={`${testId}-${key}`}
              value={state[key]}
              onChange={(e) => set({ [key]: e.target.value })}
              className={filterFieldClass}
            >
              <option value={FILTER_ALL}>{ALL_LABELS[key]}</option>
              {choices[key].map((v) => (
                <option key={v} value={v}>
                  {filterChoiceLabel(v)}
                </option>
              ))}
            </select>
          )
        )}
        {extra}
      </div>
      {(on > 0 || state.search.trim() !== '') && (
        <ClearFilters onClick={filter.clear} testId={testId} />
      )}
    </div>
  );
}
