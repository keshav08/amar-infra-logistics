'use client';

import React, { useState } from 'react';
import { ChevronDown, Plus, Warehouse } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatQty } from '@/lib/amounts';
import { todayDateKey } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/**
 * "Head Office stock" on Home (Changes.pdf point 9): each item, its unit, the quantity in hand and the last receipt,
 * A to Z, with a search. A tap opens the item's movements. The Director enters the opening stock, since nothing
 * before the app was recorded.
 */
export function HeadOfficeStockCard({ defaultOpen = true }: { defaultOpen?: boolean }) {
  const { currentUser } = useAuth();
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState('');
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [itemName, setItemName] = useState('');
  const [unit, setUnit] = useState('');
  const [qty, setQty] = useState(0);
  const [asOf, setAsOf] = useState(todayDateKey());
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  if (!currentUser || (currentUser.role !== 'director' && currentUser.role !== 'purchase_head')) return null;
  const isDirector = currentUser.role === 'director';
  const items = dbStore.getHeadOfficeStock();
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.item.toLowerCase().includes(q)) : items;

  const saveOpening = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const row = dbStore.addOpeningStock({ itemName, unit, qty, date: asOf }, currentUser);
      setSaved(`Opening stock saved: ${row.item_name} ${formatQty(row.opening_stock)} ${row.unit}`);
      setItemName('');
      setUnit('');
      setQty(0);
      setAdding(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the opening stock.');
    }
  };

  return (
    <section
      aria-labelledby="ho-stock-title"
      data-testid="head-office-stock"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
    >
      <div className="flex items-center justify-between gap-2 p-3">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 text-left min-w-0">
          <Warehouse className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
          <h2 id="ho-stock-title" className="text-sm font-bold">
            Head Office stock
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {items.length} {items.length === 1 ? 'item' : 'items'}
          </span>
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {open && isDirector && (
          <button
            type="button"
            onClick={() => {
              setAdding(!adding);
              setError('');
              setSaved('');
            }}
            aria-expanded={adding}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Opening stock
          </button>
        )}
      </div>

      {open && (
        <div className="px-3 pb-3 space-y-2">
          {adding && (
            <form onSubmit={saveOpening} className="grid grid-cols-2 sm:grid-cols-[1fr_6rem_6rem_9rem_auto] gap-2 items-end p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" data-testid="opening-stock-form">
              <label className="col-span-2 sm:col-span-1 text-xs font-bold">
                Item
                <input value={itemName} onChange={(e) => setItemName(e.target.value)} required placeholder="Item name" className="mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal" />
              </label>
              <label className="text-xs font-bold">
                In hand
                <NumberField value={qty} onValueChange={(v) => setQty(v ?? 0)} decimals={3} aria-label="Opening quantity in hand" className="mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal" />
              </label>
              <label className="text-xs font-bold">
                Unit
                <input value={unit} onChange={(e) => setUnit(e.target.value)} required placeholder="PC, Bags…" className="mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal" />
              </label>
              <label className="text-xs font-bold">
                As of
                <input type="date" value={asOf} max={todayDateKey()} onChange={(e) => setAsOf(e.target.value)} className="mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal" />
              </label>
              <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold">
                Save
              </button>
              {error && (
                <p role="alert" className="col-span-full text-xs font-semibold text-rose-600 dark:text-rose-400">
                  {error}
                </p>
              )}
            </form>
          )}
          {saved && (
            <p role="status" className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              {saved}
            </p>
          )}

          {items.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nothing is recorded at Head Office yet. Receipts at Head Office and the in-house store show here
              {isDirector ? '; enter what it already holds as opening stock.' : '.'}
            </p>
          ) : (
            <>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search items"
                aria-label="Search Head Office items"
                className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
              <table className="w-full text-xs">
                <thead className="text-left text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1.5 font-semibold">Item</th>
                    <th className="py-1.5 font-semibold text-right">In hand</th>
                    <th className="py-1.5 pl-2 font-semibold">Unit</th>
                    <th className="py-1.5 font-semibold text-right">Last receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shown.map((i) => {
                    const isShown = shownKey === i.key;
                    return (
                      <React.Fragment key={i.key}>
                        <tr onClick={() => setShownKey(isShown ? null : i.key)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="py-2 pr-2">
                            <button type="button" aria-expanded={isShown} className="text-left font-semibold">
                              {i.item}
                            </button>
                          </td>
                          <td className={`py-2 text-right font-mono font-bold ${i.inHand < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>{formatQty(i.inHand)}</td>
                          <td className="py-2 pl-2">{i.unit}</td>
                          <td className="py-2 text-right whitespace-nowrap text-slate-500 dark:text-slate-400">{day(i.lastReceipt)}</td>
                        </tr>
                        {isShown && (
                          <tr>
                            <td colSpan={4} className="pb-2">
                              <ul className="text-xs space-y-0.5 pl-2 border-l-2 border-teal-500/40" aria-label={`Movements of ${i.item}`}>
                                {i.movements.map((m, n) => (
                                  <li key={n} className="flex justify-between gap-2">
                                    <span>
                                      {day(m.date)}: {m.ref}
                                      {m.detail ? <span className="text-slate-500 dark:text-slate-400">, {m.detail}</span> : null}
                                    </span>
                                    <span className={`font-mono ${m.kind === 'out' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                      {m.kind === 'out' ? '−' : '+'}
                                      {formatQty(m.qty)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              {shown.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">No item matches “{query}”.</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
