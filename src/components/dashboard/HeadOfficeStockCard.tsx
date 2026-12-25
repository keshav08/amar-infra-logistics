'use client';

import React, { useEffect, useState } from 'react';
import { ChevronRight, Warehouse } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { useAuth } from '@/context/AuthContext';
import { seesStockCard } from '@/lib/transport-dept';
import { itemsInHand } from '@/lib/stock-view';
import { visibleStock } from '@/lib/stock-rights';
import { openTab } from '@/lib/open-tab';

/**
 * "Head Office stock" on Home and in Requirements (Changes.pdf point 9), now a short card (client 11 Dec, item 2.5):
 * how many items are in hand, and "View stock", which opens the Stock page with the list, each item's trail, the
 * exports and Manage. The Director, Purchase Heads (not one who buys only diesel) and T.D see it, kept up to date as records sync.
 */
export function HeadOfficeStockCard() {
  const { currentUser } = useAuth();
  const [, setTick] = useState(0);
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);

  const account = currentUser ? (dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser) : undefined;
  if (!currentUser || !seesStockCard(account) || buysOnlyDiesel(account)) return null;
  // Without T.D's spare parts for anyone outside T.D (Karan, 21 Dec evening)
  const items = visibleStock(dbStore.getHeadOfficeStock(), account);
  const inHand = itemsInHand(items);

  return (
    <section
      aria-labelledby="ho-stock-title"
      data-testid="head-office-stock"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2 p-3"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Warehouse className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
        <h2 id="ho-stock-title" className="text-sm font-bold">
          Head Office stock
        </h2>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {items.length === 0 ? 'nothing recorded yet' : `${inHand === 1 ? '1 item' : `${inHand} items`} in hand`}
        </span>
      </div>
      <button
        type="button"
        onClick={() => openTab('stock')}
        data-testid="view-stock"
        className="shrink-0 inline-flex items-center gap-0.5 h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
      >
        View stock <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </section>
  );
}
