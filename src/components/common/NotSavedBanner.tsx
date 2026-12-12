'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { dbStore } from '@/lib/db-store';

/**
 * "Not saved" (12 Dec): when the server refuses an entry, such as a challan sending stock someone else has just sent,
 * every screen on the device that made it says so: what it was, the server's reason, and that it is only on this
 * device, until the person dismisses it or it is saved after all.
 */
export function NotSavedBanner() {
  const [, setTick] = useState(0);
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);
  const entries = dbStore.getNotSaved();
  if (entries.length === 0) return null;
  const one = entries.length === 1;
  return (
    <div
      role="alert"
      data-testid="not-saved"
      className="w-full border-b border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/70 text-amber-950 dark:text-amber-100 px-3 py-2 text-xs"
    >
      <div className="max-w-7xl mx-auto flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="font-bold">
            Not saved. The server refused {one ? 'this entry' : `these ${entries.length} entries`}, so {one ? 'it is' : 'they are'} only on this
            device and nobody else sees {one ? 'it' : 'them'}.
          </p>
          <ul className="space-y-1">
            {entries.map((e) => (
              <li key={e.key} className="flex flex-wrap items-baseline gap-x-2 gap-y-1" data-testid="not-saved-entry">
                <span className="min-w-0">
                  <span className="font-semibold">{e.what}</span>: {e.reason}
                </span>
                <button
                  type="button"
                  onClick={() => dbStore.dismissNotSaved([e.key])}
                  className="px-2 py-0.5 rounded-md border border-amber-400 dark:border-amber-700 font-bold hover:bg-amber-100 dark:hover:bg-amber-900"
                  aria-label={`Dismiss: ${e.what} not saved`}
                >
                  Dismiss
                </button>
              </li>
            ))}
          </ul>
        </div>
        {!one && (
          <button
            type="button"
            onClick={() => dbStore.dismissNotSaved()}
            className="shrink-0 px-2 py-0.5 rounded-md border border-amber-400 dark:border-amber-700 font-bold hover:bg-amber-100 dark:hover:bg-amber-900"
          >
            Dismiss all
          </button>
        )}
      </div>
    </div>
  );
}
