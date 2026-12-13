import { useState } from 'react';

export type SortDirection = 'asc' | 'desc';

/** A column a list can be sorted by: its label (as on the table header) and the value of a row to compare. */
export interface SortColumn<T> {
  key: string;
  label: string;
  value: (row: T) => string | number | null | undefined;
  /** The direction the first tap sorts in: newest or largest first for dates and amounts, A to Z for text. */
  firstDirection?: SortDirection;
}

const collator = new Intl.Collator('en-IN', { numeric: true, sensitivity: 'base' });

/** Compares two values of a column; empty values always go last, whichever the direction. */
function compareValues(a: string | number | null | undefined, b: string | number | null | undefined, direction: SortDirection): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  const order = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
  return direction === 'asc' ? order : -order;
}

/** The rows in the column's order (a copy; rows that compare equal keep their order). */
export function sortRows<T>(rows: readonly T[], column: SortColumn<T> | undefined, direction: SortDirection): T[] {
  if (!column) return [...rows];
  return rows
    .map((row, index) => ({ row, index, value: column.value(row) }))
    .sort((a, b) => compareValues(a.value, b.value, direction) || a.index - b.index)
    .map((entry) => entry.row);
}

/** The direction a column sorts in when first chosen. */
export function firstDirectionOf<T>(column: SortColumn<T>): SortDirection {
  return column.firstDirection ?? 'asc';
}

export interface ListSort<T> {
  columns: SortColumn<T>[];
  key: string;
  direction: SortDirection;
  /** Sort by this column; the column already sorted by flips direction. */
  sortBy: (key: string) => void;
  /** Sort by this column in this direction (the phone's "Sort by" menu). */
  set: (key: string, direction: SortDirection) => void;
  apply: (rows: readonly T[]) => T[];
}

/**
 * A list's sort: by `initialKey` (the date, newest first, unless the list keeps an order of its own) until the user
 * taps a header or picks from the "Sort by" menu.
 */
export function useListSort<T>(columns: SortColumn<T>[], initialKey: string, initialDirection?: SortDirection): ListSort<T> {
  const initialColumn = columns.find((c) => c.key === initialKey) ?? columns[0];
  const [state, setState] = useState<{ key: string; direction: SortDirection }>({
    key: initialColumn.key,
    direction: initialDirection ?? firstDirectionOf(initialColumn),
  });
  const column = columns.find((c) => c.key === state.key);
  return {
    columns,
    key: state.key,
    direction: state.direction,
    sortBy: (key) =>
      setState((prev) => {
        if (prev.key === key) return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
        const next = columns.find((c) => c.key === key);
        return { key, direction: next ? firstDirectionOf(next) : 'asc' };
      }),
    set: (key, direction) => setState({ key, direction }),
    apply: (rows) => sortRows(rows, column, state.direction),
  };
}

/**
 * "Longest waiting": a work queue in the order things started waiting, oldest first. Rows with no date (not waiting,
 * such as a bill already paid) go last. Lists open newest first; this is the other order people pick to work a queue.
 */
export function waitingColumn<T>(value: (row: T) => string | null | undefined): SortColumn<T> {
  return { key: 'waiting', label: 'Longest waiting', value, firstDirection: 'asc' };
}

/** A date column: compared as ISO text, newest first on the first tap. */
export function dateColumn<T>(key: string, label: string, value: (row: T) => string | null | undefined): SortColumn<T> {
  return { key, label, value, firstDirection: 'desc' };
}

/** An amount or count column: largest first on the first tap. */
export function numberColumn<T>(key: string, label: string, value: (row: T) => number | null | undefined): SortColumn<T> {
  return { key, label, value, firstDirection: 'desc' };
}

/** A text column: A to Z on the first tap. */
export function textColumn<T>(key: string, label: string, value: (row: T) => string | null | undefined): SortColumn<T> {
  return { key, label, value, firstDirection: 'asc' };
}
