'use client';

import React, { useState } from 'react';

/** Rows a list draws at first, and adds with each "Show more" (Karan's PDF of 24 Dec, point 11: the screens were slow). */
export const LIST_PAGE = 40;

export interface PagedRows<T> {
  rows: T[];
  left: number;
  more: () => void;
}

/**
 * The first rows of a list, already sorted and filtered. `resetKey` is the filters and the sort: a change starts again
 * at the first page. `focused` is a row opened from a notification, drawn however far down it is.
 */
export function usePagedRows<T>(all: readonly T[], resetKey: string, focused?: (row: T) => boolean): PagedRows<T> {
  const [page, setPage] = useState({ key: resetKey, count: LIST_PAGE });
  const count = page.key === resetKey ? page.count : LIST_PAGE;
  const shown = Math.max(count, focused ? all.findIndex(focused) + 1 : 0);
  return {
    rows: all.slice(0, shown),
    left: Math.max(0, all.length - shown),
    more: () => setPage({ key: resetKey, count: shown + LIST_PAGE }),
  };
}

/** `words` says it in another language. */
export function ShowMore<T>({ paged, className = '', words }: { paged: PagedRows<T>; className?: string; words?: (next: number, left: number) => string }) {
  if (paged.left === 0) return null;
  return (
    <button
      type="button"
      onClick={paged.more}
      data-testid="show-more"
      className={`w-full py-3 text-xs font-bold text-teal-700 dark:text-teal-300 hover:bg-surface-muted ${className}`}
    >
      {words ? words(Math.min(LIST_PAGE, paged.left), paged.left) : `Show ${Math.min(LIST_PAGE, paged.left)} more of ${paged.left} remaining`}
    </button>
  );
}
