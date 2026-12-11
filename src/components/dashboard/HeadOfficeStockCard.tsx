'use client';

import React, { useEffect, useState } from 'react';
import { ChevronDown, FileSpreadsheet, FileText, Plus, Upload, Warehouse } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatQty } from '@/lib/amounts';
import { formatINR, toLocalDateKey, todayDateKey } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';
import { MOVEMENT_LABEL, addsToStock, mergedItemKey, withBalance } from '@/lib/head-office-stock';
import { mayEnterOpeningStock, seesStockCard } from '@/lib/transport-dept';
import { OpeningStockImport } from './OpeningStockImport';
import { OpeningStockCorrect } from './OpeningStockCorrect';
import { downloadCsv } from '@/lib/csv-export';
import { chargeText, stockCardCsv, stockCardPdf } from '@/lib/stock-card-export';

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/**
 * "Head Office stock" on Home (Changes.pdf point 9): each item, its unit, the quantity in hand and the last receipt,
 * A to Z, with a search. A tap opens the item's movements, each named and with the balance after it (T.D note 2).
 * The Director, Purchase Heads and T.D see it, kept up to date as records sync; PDF and Excel exports. The Director
 * enters the opening stock, since nothing before the app was recorded.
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
  const [rate, setRate] = useState(0);
  const [importing, setImporting] = useState(false);
  const [asOf, setAsOf] = useState(todayDateKey());
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [mergeInto, setMergeInto] = useState('');
  const [, setTick] = useState(0);
  // A movement synced from another phone shows here without a reload
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);

  const account = currentUser ? (dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser) : undefined;
  if (!currentUser || !seesStockCard(account)) return null;
  const isDirector = currentUser.role === 'director';
  const entersOpening = mayEnterOpeningStock(account);
  const items = dbStore.getHeadOfficeStock();
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.item.toLowerCase().includes(q)) : items;
  const exportName = (extension: string) => `AmarInfra_Head_Office_Stock_${toLocalDateKey(new Date().toISOString())}.${extension}`;
  const exportCsv = () => {
    const { headers, rows } = stockCardCsv(shown);
    downloadCsv(exportName('csv'), headers, rows);
  };
  const exportPdf = () => {
    try {
      stockCardPdf(shown, { filters: q ? [`Search: "${query.trim()}"`] : [] }).save(exportName('pdf'));
    } catch (err) {
      console.error('Head Office stock PDF error:', err);
    }
  };
  const aliases = dbStore.stockAliases();
  const runMerge = (fn: () => unknown, done: string) => {
    setError('');
    try {
      fn();
      setSaved(done);
      setMergeInto('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the merge.');
    }
  };
  const exportButton =
    'h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50';

  const saveOpening = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const row = dbStore.addOpeningStock({ itemName, unit, qty, date: asOf, rate: rate || undefined }, currentUser);
      setSaved(`Opening stock saved: ${row.item_name} ${formatQty(row.opening_stock)} ${row.unit}`);
      setItemName('');
      setUnit('');
      setQty(0);
      setRate(0);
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
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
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
        {open && entersOpening && (
          <div className="flex flex-wrap justify-end items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setImporting(true);
                setError('');
                setSaved('');
              }}
              data-testid="opening-import-open"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" /> Import
            </button>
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
          </div>
        )}
        {importing && (
          <OpeningStockImport
            actor={currentUser}
            onClose={() => setImporting(false)}
            onDone={(message) => {
              setImporting(false);
              setSaved(message);
            }}
          />
        )}
      </div>

      {open && (
        <div className="px-3 pb-3 space-y-2">
          {adding && (
            <form onSubmit={saveOpening} className="grid grid-cols-2 sm:grid-cols-[1fr_6rem_6rem_6rem_9rem_auto] gap-2 items-end p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" data-testid="opening-stock-form">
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
                Rate (optional)
                <NumberField value={rate} onValueChange={(v) => setRate(v ?? 0)} decimals={2} aria-label="Opening rate" className="mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal" />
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
          {error && !adding && (
            <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          {items.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nothing is recorded at Head Office yet. Receipts at Head Office and the in-house store show here
              {entersOpening ? '; enter what it already holds as opening stock.' : '.'}
            </p>
          ) : (
            <>
              <div className="flex gap-2">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search items"
                  aria-label="Search Head Office items"
                  className="flex-1 min-w-0 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                />
                <button type="button" onClick={exportPdf} disabled={shown.length === 0} className={exportButton} data-testid="ho-stock-pdf">
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" /> PDF
                </button>
                <button type="button" onClick={exportCsv} disabled={shown.length === 0} className={exportButton} data-testid="ho-stock-excel">
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Excel
                </button>
              </div>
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
                              <ul className="text-xs space-y-1 pl-2 border-l-2 border-teal-500/40" aria-label={`Movements of ${i.item}`} data-testid="ho-stock-movements">
                                {withBalance(i.movements).map((m, n) => (
                                  <li key={n} className="grid grid-cols-[1fr_auto_auto] gap-x-3 items-baseline">
                                    <span>
                                      <span className="font-semibold">{MOVEMENT_LABEL[m.kind]}</span>, {day(m.date)}: {m.ref}
                                      {m.detail ? <span className="text-slate-500 dark:text-slate-400">, {m.detail}</span> : null}
                                      {m.charged !== undefined ? (
                                        <span className={m.charged > 0 ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}>
                                          , {chargeText(m.charged, formatINR)}
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className={`font-mono text-right ${addsToStock(m.kind) ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                      {addsToStock(m.kind) ? '+' : '−'}
                                      {formatQty(m.qty)}
                                    </span>
                                    <span className="font-mono text-right text-slate-500 dark:text-slate-400" title="In hand after this movement">
                                      {formatQty(m.balance)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              {isDirector && (
                                <div className="mt-2 pl-2 space-y-1.5" data-testid="ho-stock-merge">
                                  {dbStore
                                    .getOpeningStock()
                                    .filter((r) => mergedItemKey(r.item_name, aliases) === i.key)
                                    .map((r) => (
                                      <OpeningStockCorrect key={r.id} row={r} actor={currentUser} onDone={setSaved} />
                                    ))}
                                  {Object.entries(aliases)
                                    .filter(([, into]) => into === i.key)
                                    .map(([alias]) => (
                                      <p key={alias} className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                                        <span>Also counted here: {alias}</span>
                                        <button
                                          type="button"
                                          onClick={() => runMerge(() => dbStore.separateStockItem(alias, currentUser), `${alias} is its own item again.`)}
                                          className="px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 font-bold"
                                        >
                                          Separate
                                        </button>
                                      </p>
                                    ))}
                                  {items.length > 1 && (
                                    <div className="flex items-center gap-2">
                                      <label className="flex items-center gap-2 min-w-0">
                                        <span className="shrink-0">Same item as</span>
                                        <select
                                          value={mergeInto}
                                          onChange={(e) => setMergeInto(e.target.value)}
                                          className="min-w-0 h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
                                        >
                                          <option value="">Choose…</option>
                                          {items
                                            .filter((o) => o.key !== i.key)
                                            .map((o) => (
                                              <option key={o.key} value={o.item}>
                                                {o.item}
                                              </option>
                                            ))}
                                        </select>
                                      </label>
                                      <button
                                        type="button"
                                        disabled={!mergeInto}
                                        onClick={() => runMerge(() => dbStore.mergeStockItems(i.item, mergeInto, currentUser), `${i.item} merged into ${mergeInto}.`)}
                                        className="h-8 px-2.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-bold disabled:opacity-50"
                                      >
                                        Merge
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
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
