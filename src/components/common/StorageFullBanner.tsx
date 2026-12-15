'use client';

import React, { useEffect, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { dbStore } from '@/lib/db-store';

/**
 * Said on every screen when this phone's storage for the app is full (enhancement 9): the records still save to the
 * server while there is signal, but this phone cannot keep a copy, so it will not work offline until space is freed.
 * Before, this was only a line in the browser's console.
 */
export function StorageFullBanner() {
  const [, setTick] = useState(0);
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);
  if (dbStore.storageFullCollections().length === 0) return null;
  return (
    <div role="alert" data-testid="storage-full" className="w-full border-b border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/70 text-rose-950 dark:text-rose-100 px-3 py-2 text-xs">
      <div className="max-w-7xl mx-auto flex items-start gap-2">
        <HardDrive className="w-4 h-4 mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
        <p>
          <span className="font-bold">This phone&apos;s storage for the app is full.</span> Entries still save to the server while you have signal, but this
          phone cannot keep a copy, so it will not work offline. Stay online, and tell the office.
        </p>
      </div>
    </div>
  );
}
