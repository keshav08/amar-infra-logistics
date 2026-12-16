'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, FileSpreadsheet, FileText, Warehouse } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatQty } from '@/lib/amounts';
import { formatDate, todayDateKey } from '@/lib/utils';
import { mergedItemKey, type HeadOfficeItem } from '@/lib/head-office-stock';
import { mayEnterOpeningStock, seesStockCard } from '@/lib/transport-dept';
import {
  currentStockRows,
  itemsInHand,
  lastMovement,
  mergePreview,
  monthStart,
  stockListPdf,
  stockListSheet,
  stockTrail,
  stockTrailPdf,
  stockTrailSheet,
} from '@/lib/stock-view';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { DateField } from '@/components/common/DateField';
import { NumberField } from '@/components/common/NumberField';
import { OpeningStockImport } from '@/components/dashboard/OpeningStockImport';
import { OpeningStockCorrect } from '@/components/dashboard/OpeningStockCorrect';
import type { UserProfile } from '@/types';

type Panel = 'opening' | 'import' | 'correct' | 'adjust' | 'merge' | 'merged';

const button =
  'h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50';
const field = 'mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal';
const panelBox = 'p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2';
const qtyClass = (n: number) => `font-mono font-bold ${n < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`;
const fileDay = () => todayDateKey();
const fileSafe = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');

/**
 * The Stock page (client 11 Dec, item 2.5): "Where do I see the stock?" The current stock at Head Office, one row
 * per item with its last movement, A to Z, with a search and PDF or .xlsx exports. A tap opens the item's trail for a
 * date range, this month by default, from the balance brought forward. The Director, Purchase Heads and T.D see it;
 * merging, separating, opening stock and its corrections sit under "Manage" (opening stock also for whoever the
 * Director allows). Quantities only (item 2.1).
 */
export function StockPage() {
  const { currentUser } = useAuth();
  const [query, setQuery] = useState('');
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [from, setFrom] = useState(() => monthStart(todayDateKey()));
  const [to, setTo] = useState(() => todayDateKey());
  const [manageOpen, setManageOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [saved, setSaved] = useState('');
  const [, setTick] = useState(0);
  // A movement synced from another phone shows here without a reload
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);

  const account = currentUser ? (dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser) : undefined;
  if (!currentUser || !seesStockCard(account)) return null;
  const isDirector = currentUser.role === 'director';
  const entersOpening = mayEnterOpeningStock(account);
  const canAdjustStock = isDirector || Boolean(dbStore.getAppSettings().allow_stock_update);
  const items = dbStore.getHeadOfficeStock();
  const aliases = dbStore.stockAliases();
  const openingRows = dbStore.getOpeningStock();
  const rows = currentStockRows(items, query);
  const shown = shownKey ? items.find((i) => i.key === shownKey) : undefined;

  const choices: { id: Panel; label: string }[] = [
    ...(entersOpening
      ? [
          { id: 'opening' as const, label: 'Add opening stock' },
          { id: 'import' as const, label: 'Import opening stock' },
        ]
      : []),
    ...(isDirector && openingRows.length > 0 ? [{ id: 'correct' as const, label: 'Correct opening stock' }] : []),
    ...(canAdjustStock && items.length > 0 ? [{ id: 'adjust' as const, label: 'Update physical stock' }] : []),
    ...(isDirector && items.length > 1 ? [{ id: 'merge' as const, label: 'Merge two items' }] : []),
    ...(isDirector && Object.keys(aliases).length > 0 ? [{ id: 'merged' as const, label: 'Merged names' }] : []),
  ];
  const choose = (id: Panel) => {
    setPanel(panel === id ? null : id);
    setManageOpen(false);
    setSaved('');
  };
  const done = (message: string) => {
    setPanel(null);
    setSaved(message);
  };

  const exportListPdf = () => {
    try {
      stockListPdf(rows, { filters: query.trim() ? [`Search: "${query.trim()}"`] : [] }).save(`AmarInfra_Head_Office_Stock_${fileDay()}.pdf`);
    } catch (err) {
      console.error('Head Office stock PDF error:', err);
    }
  };
  const exportListXlsx = () => downloadXlsx(`AmarInfra_Head_Office_Stock_${fileDay()}.xlsx`, [stockListSheet(rows)]);

  return (
    <div className="space-y-4" data-testid="stock-page">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Warehouse className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
            Head Office stock
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400" data-testid="stock-count">
            {itemsInHand(items) === 1 ? '1 item' : `${itemsInHand(items)} items`} in hand
            {items.length > itemsInHand(items) ? `, ${items.length - itemsInHand(items)} at nil` : ''}
          </p>
        </div>
        {choices.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setManageOpen(!manageOpen)}
              aria-expanded={manageOpen}
              aria-haspopup="menu"
              data-testid="stock-manage"
              className={button}
            >
              Manage <ChevronDown className={`w-3.5 h-3.5 transition-transform ${manageOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {manageOpen && (
              <div
                role="menu"
                className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1"
              >
                {choices.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="menuitem"
                    onClick={() => choose(c.id)}
                    className="w-full text-left px-3 py-2.5 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {saved && (
        <p role="status" className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          {saved}
        </p>
      )}

      {panel === 'opening' && <OpeningStockForm actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />}
      {panel === 'import' && <OpeningStockImport actor={currentUser} onClose={() => setPanel(null)} onDone={done} />}
      {panel === 'correct' && (
        <CorrectOpening rows={openingRows} actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />
      )}
      {panel === 'adjust' && (
        <AdjustPhysicalStock items={currentStockRows(items, '')} actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />
      )}
      {panel === 'merge' && <MergeItems items={currentStockRows(items, '')} actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />}
      {panel === 'merged' && <MergedNames aliases={aliases} items={items} actor={currentUser} onDone={done} />}

      {shown ? (
        <ItemTrail item={shown} from={from} to={to} setFrom={setFrom} setTo={setTo} onBack={() => setShownKey(null)} />
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Nothing is recorded at Head Office yet. Receipts at Head Office and the in-house store show here
          {entersOpening ? '; enter what it already holds under Manage, Add opening stock.' : '.'}
        </p>
      ) : (
        <section aria-label="Current stock" className="space-y-2">
          <div className="flex gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search items"
              aria-label="Search Head Office stock"
              className="flex-1 min-w-0 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
            />
            <button type="button" onClick={exportListPdf} disabled={rows.length === 0} className={button} data-testid="stock-pdf">
              <FileText className="w-3.5 h-3.5" aria-hidden="true" /> PDF
            </button>
            <button type="button" onClick={exportListXlsx} disabled={rows.length === 0} className={button} data-testid="stock-xlsx">
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Excel
            </button>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-sm" data-testid="stock-list">
              <thead className="text-left text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                <tr>
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-2 py-2 font-semibold hidden sm:table-cell">Unit</th>
                  <th className="px-3 py-2 font-semibold text-right">In hand</th>
                  <th className="px-3 py-2 font-semibold hidden sm:table-cell">Last movement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((i) => {
                  const last = lastMovement(i)?.text ?? '';
                  return (
                    <tr key={i.key} onClick={() => setShownKey(i.key)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" data-testid={`stock-row-${i.key}`}>
                      <td className="px-3 py-2.5">
                        <button type="button" className="text-left font-semibold text-teal-700 dark:text-teal-300 hover:underline" aria-label={`${i.item}: open its trail`}>
                          {i.item}
                        </button>
                        {last && <span className="block sm:hidden text-xs text-slate-500 dark:text-slate-400">{last}</span>}
                      </td>
                      <td className="px-2 py-2.5 hidden sm:table-cell">{i.unit}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <span className={qtyClass(i.inHand)}>{formatQty(i.inHand)}</span>
                        <span className="sm:hidden text-xs text-slate-500 dark:text-slate-400"> {i.unit}</span>
                      </td>
                      <td className="px-3 py-2.5 hidden sm:table-cell text-slate-600 dark:text-slate-300">{last}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && <p className="px-3 py-3 text-sm text-slate-500 dark:text-slate-400">No item matches “{query}”.</p>}
          </div>
        </section>
      )}
    </div>
  );
}

/** One item's trail over the chosen dates, brought forward from before them, with its PDF and .xlsx. */
function ItemTrail({
  item,
  from,
  to,
  setFrom,
  setTo,
  onBack,
}: {
  item: HeadOfficeItem;
  from: string;
  to: string;
  setFrom: (day: string) => void;
  setTo: (day: string) => void;
  onBack: () => void;
}) {
  const today = todayDateKey();
  const trail = stockTrail(item, from, to);
  const name = `AmarInfra_Stock_Trail_${fileSafe(item.item)}_${from}_${to}`;
  const exportPdf = () => {
    try {
      stockTrailPdf(item, trail).save(`${name}.pdf`);
    } catch (err) {
      console.error('Stock trail PDF error:', err);
    }
  };
  const signed = (n: { in: number; out: number }) => (n.in ? `+${formatQty(n.in)}` : `−${formatQty(n.out)}`);
  const row = 'grid grid-cols-[3.75rem_1fr_auto_4.5rem] sm:grid-cols-[6.5rem_1fr_1fr_4.5rem_4.5rem_5.5rem] gap-x-2 px-3 py-2 items-baseline';
  return (
    <section aria-label={`Trail of ${item.item}`} className="space-y-3" data-testid="stock-trail">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm font-bold text-teal-700 dark:text-teal-300" data-testid="stock-trail-back">
        <ArrowLeft className="w-4 h-4" aria-hidden="true" /> All stock
      </button>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-slate-100">{item.item}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            In hand now: <span className={qtyClass(item.inHand)}>{formatQty(item.inHand)}</span> {item.unit}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={exportPdf} className={button} data-testid="stock-trail-pdf">
            <FileText className="w-3.5 h-3.5" aria-hidden="true" /> PDF
          </button>
          <button type="button" onClick={() => downloadXlsx(`${name}.xlsx`, [stockTrailSheet(item, trail)])} className={button} data-testid="stock-trail-xlsx">
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Excel
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 max-w-sm">
        <label className="text-xs font-bold">
          From
          <DateField value={from} max={to || today} onChange={(d) => d && setFrom(d)} aria-label="Trail from" data-testid="stock-trail-from" className={`${field} pr-9`} />
        </label>
        <label className="text-xs font-bold">
          To
          <DateField value={to} min={from} max={today} onChange={(d) => d && setTo(d)} aria-label="Trail to" data-testid="stock-trail-to" className={`${field} pr-9`} />
        </label>
      </div>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden text-sm">
        <div className={`${row} text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950`}>
          <span>Date</span>
          <span>What</span>
          <span className="hidden sm:block">Reference</span>
          <span className="hidden sm:block text-right">In</span>
          <span className="hidden sm:block text-right">Out</span>
          <span className="sm:hidden text-right">In / out</span>
          <span className="text-right">Balance</span>
        </div>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="stock-trail-rows">
          <li className={`${row} bg-slate-50/60 dark:bg-slate-950/40`} data-testid="stock-trail-bf">
            <span className="text-xs">{formatDate(trail.from)}</span>
            <span className="font-semibold">Brought forward</span>
            <span className="hidden sm:block" />
            <span className="hidden sm:block" />
            <span className="hidden sm:block" />
            <span className="sm:hidden" />
            <span className={`text-right ${qtyClass(trail.broughtForward)}`}>{formatQty(trail.broughtForward)}</span>
          </li>
          {trail.rows.map((r, n) => (
            <li key={n} className={row} data-testid="stock-trail-row">
              <span className="text-xs">{formatDate(r.date)}</span>
              <span className="min-w-0">
                {r.what}
                <span className="block sm:hidden text-xs text-slate-500 dark:text-slate-400 break-all">{r.reference}</span>
              </span>
              <span className="hidden sm:block text-xs text-slate-600 dark:text-slate-300 break-all">{r.reference}</span>
              <span className="hidden sm:block text-right font-mono text-emerald-700 dark:text-emerald-400">{r.in ? formatQty(r.in) : ''}</span>
              <span className="hidden sm:block text-right font-mono text-rose-600 dark:text-rose-400">{r.out ? formatQty(r.out) : ''}</span>
              <span className={`sm:hidden text-right font-mono ${r.in ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{signed(r)}</span>
              <span className={`text-right ${qtyClass(r.balance)}`}>{formatQty(r.balance)}</span>
            </li>
          ))}
          {trail.rows.length === 0 && <li className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">No movement in these dates.</li>}
          <li className={`${row} bg-slate-50/60 dark:bg-slate-950/40`} data-testid="stock-trail-closing">
            <span className="text-xs">{formatDate(trail.to)}</span>
            <span className="font-semibold">In hand at the end</span>
            <span className="hidden sm:block" />
            <span className="hidden sm:block" />
            <span className="hidden sm:block" />
            <span className="sm:hidden" />
            <span className={`text-right ${qtyClass(trail.closing)}`}>
              {formatQty(trail.closing)}
            </span>
          </li>
        </ul>
      </div>
    </section>
  );
}

/** Opening stock, one item at a time: what Head Office held before the app (the Director, or whom he allows). */
function OpeningStockForm({ actor, onCancel, onDone }: { actor: UserProfile; onCancel: () => void; onDone: (message: string) => void }) {
  const [itemName, setItemName] = useState('');
  const [unit, setUnit] = useState('');
  const [qty, setQty] = useState(0);
  const [rate, setRate] = useState(0);
  const [asOf, setAsOf] = useState(todayDateKey());
  const [error, setError] = useState('');
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const row = dbStore.addOpeningStock({ itemName, unit, qty, date: asOf, rate: rate || undefined }, actor);
      onDone(`Opening stock saved: ${row.item_name} ${formatQty(row.opening_stock)} ${row.unit}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the opening stock.');
    }
  };
  return (
    <form onSubmit={save} className={`${panelBox} grid grid-cols-2 sm:grid-cols-[1fr_6rem_6rem_6rem_9rem_auto] gap-2 items-end space-y-0`} data-testid="opening-stock-form">
      <p className="col-span-full font-bold">Add opening stock</p>
      <label className="col-span-2 sm:col-span-1 font-bold">
        Item
        <input value={itemName} onChange={(e) => setItemName(e.target.value)} required placeholder="Item name" className={field} />
      </label>
      <label className="font-bold">
        In hand
        <NumberField value={qty} onValueChange={(v) => setQty(v ?? 0)} decimals={3} aria-label="Opening quantity in hand" className={field} />
      </label>
      <label className="font-bold">
        Unit
        <input value={unit} onChange={(e) => setUnit(e.target.value)} required placeholder="PC, Bags…" className={field} />
      </label>
      <label className="font-bold">
        Rate (optional)
        <NumberField value={rate} onValueChange={(v) => setRate(v ?? 0)} decimals={2} aria-label="Opening rate" className={field} />
      </label>
      <label className="font-bold">
        As of
        <DateField value={asOf} max={todayDateKey()} onChange={setAsOf} aria-label="Opening stock as of" className={`${field} pr-9`} />
      </label>
      <div className="flex gap-2">
        <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold">
          Save
        </button>
        <button type="button" onClick={onCancel} className={button}>
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="col-span-full font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </form>
  );
}

/** The Director corrects an opening stock entry: he picks the item, then the existing correction form opens. */
function CorrectOpening({
  rows,
  actor,
  onCancel,
  onDone,
}: {
  rows: ReturnType<typeof dbStore.getOpeningStock>;
  actor: UserProfile;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [id, setId] = useState('');
  const row = rows.find((r) => r.id === id);
  const sorted = [...rows].sort((a, b) => a.item_name.localeCompare(b.item_name, 'en', { sensitivity: 'base', numeric: true }));
  return (
    <div className={panelBox} data-testid="opening-correct-panel">
      <p className="font-bold">Correct opening stock</p>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="font-bold min-w-0 flex-1">
          Which item?
          <select value={id} onChange={(e) => setId(e.target.value)} className={field}>
            <option value="">Choose…</option>
            {sorted.map((r) => (
              <option key={r.id} value={r.id}>
                {r.item_name}: {formatQty(r.opening_stock)} {r.unit}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={onCancel} className={button}>
          Cancel
        </button>
      </div>
      {row && <OpeningStockCorrect key={row.id} row={row} actor={actor} onDone={onDone} />}
    </div>
  );
}

const itemLabel = (i: Pick<HeadOfficeItem, 'item' | 'unit' | 'inHand'>) => `${i.item} (${formatQty(i.inHand)}${i.unit ? ` ${i.unit}` : ''})`;

/**
 * Merging two items that are one (QA defect 27): he picks both, sees each quantity and the total, chooses the name
 * to keep, and confirms before anything changes. "Merged names" undoes it.
 */
function MergeItems({
  items,
  actor,
  onCancel,
  onDone,
}: {
  items: HeadOfficeItem[];
  actor: UserProfile;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [firstKey, setFirstKey] = useState('');
  const [secondKey, setSecondKey] = useState('');
  const [keepKey, setKeepKey] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const first = items.find((i) => i.key === firstKey);
  const second = items.find((i) => i.key === secondKey && i.key !== firstKey);
  const keep = keepKey === second?.key ? second : first;
  const other = keep === first ? second : first;
  const preview = keep && other ? mergePreview(keep, other) : undefined;

  const merge = () => {
    if (!keep || !other || !preview) return;
    setError('');
    try {
      dbStore.mergeStockItems(other.item, keep.item, actor);
      onDone(`${other.item} now counts as ${keep.item}: ${formatQty(preview.total)}${keep.unit ? ` ${keep.unit}` : ''} in hand. Undo it under Manage, Merged names.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge the items.');
      setConfirming(false);
    }
  };
  const pick = (value: string, set: (key: string) => void) => {
    set(value);
    setKeepKey('');
    setConfirming(false);
  };

  return (
    <div className={panelBox} data-testid="stock-merge">
      <p className="font-bold">Merge two items that are the same thing</p>
      <div className="grid sm:grid-cols-2 gap-2">
        <label className="font-bold">
          First item
          <select value={firstKey} onChange={(e) => pick(e.target.value, setFirstKey)} className={field} data-testid="stock-merge-first">
            <option value="">Choose…</option>
            {items.map((i) => (
              <option key={i.key} value={i.key}>
                {itemLabel(i)}
              </option>
            ))}
          </select>
        </label>
        <label className="font-bold">
          Second item
          <select value={secondKey} onChange={(e) => pick(e.target.value, setSecondKey)} className={field} data-testid="stock-merge-second">
            <option value="">Choose…</option>
            {items
              .filter((i) => i.key !== firstKey)
              .map((i) => (
                <option key={i.key} value={i.key}>
                  {itemLabel(i)}
                </option>
              ))}
          </select>
        </label>
      </div>
      {first && second && preview && (
        <fieldset className="space-y-1" disabled={confirming}>
          <legend className="font-bold">Name to keep</legend>
          {[first, second].map((i) => (
            <label key={i.key} className="flex items-center gap-2">
              <input type="radio" name="merge-keep" checked={keep?.key === i.key} onChange={() => setKeepKey(i.key)} />
              <span>{itemLabel(i)}</span>
            </label>
          ))}
          <p className="text-slate-700 dark:text-slate-200" data-testid="stock-merge-preview">
            {preview.text}
          </p>
          {preview.unitsDiffer && (
            <p role="alert" className="font-semibold text-amber-700 dark:text-amber-400">
              The units differ ({first.unit} and {second.unit}). Merge only if they count the same way; the total is shown in {keep?.unit}.
            </p>
          )}
        </fieldset>
      )}
      {confirming && keep && other && preview ? (
        <div className="p-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 space-y-2" data-testid="stock-merge-confirm">
          <p className="font-semibold">
            Merge {other.item} into {keep.item}? Its movements will count under {keep.item} from now on. Nothing recorded is changed, and Merged names can separate them again.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={merge} className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold" data-testid="stock-merge-yes">
              Yes, merge
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={button}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!preview}
            onClick={() => setConfirming(true)}
            className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold disabled:opacity-50"
            data-testid="stock-merge-next"
          >
            Merge…
          </button>
          <button type="button" onClick={onCancel} className={button}>
            Cancel
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}

function AdjustPhysicalStock({
  items,
  actor,
  onCancel,
  onDone,
}: {
  items: HeadOfficeItem[];
  actor: UserProfile;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [selectedKey, setSelectedKey] = useState(items[0]?.key ?? '');
  const selected = items.find((i) => i.key === selectedKey) ?? items[0];
  const [newQty, setNewQty] = useState<number | undefined>(() => selected?.inHand ?? 0);
  const [date, setDate] = useState(() => todayDateKey());
  const [reason, setReason] = useState('');
  const [directorName, setDirectorName] = useState(() => (actor.role === 'director' ? actor.name : dbStore.getAppSettings().stock_update_turned_on_by ?? ''));
  const [error, setError] = useState('');
  const directors = dbStore.getDirectorChoices();

  const handleSelect = (key: string) => {
    setSelectedKey(key);
    const next = items.find((i) => i.key === key);
    setNewQty(next?.inHand ?? 0);
    setError('');
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setError('');
    try {
      dbStore.adjustHeadOfficeStock(
        {
          itemName: selected.item,
          unit: selected.unit || 'Nos',
          newQty: newQty ?? 0,
          date,
          reason,
          directorName,
        },
        actor
      );
      onDone(`${selected.item} physical stock updated to ${formatQty(newQty ?? 0)} ${selected.unit}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update stock.');
    }
  };

  return (
    <form onSubmit={save} className={panelBox} data-testid="stock-adjust-form">
      <p className="font-bold">Update physical stock (Director approved)</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <label className="font-bold">
          Item *
          <select value={selectedKey} onChange={(e) => handleSelect(e.target.value)} className={field}>
            {items.map((i) => (
              <option key={i.key} value={i.key}>
                {i.item} ({formatQty(i.inHand)} {i.unit})
              </option>
            ))}
          </select>
        </label>
        <label className="font-bold">
          Physical count ({selected?.unit || 'Nos'}) *
          <NumberField value={newQty} onValueChange={setNewQty} decimals={3} className={field} aria-label="Physical count" />
        </label>
        <label className="font-bold">
          Date
          <DateField value={date} onChange={setDate} max={todayDateKey()} className={field} aria-label="Adjustment date" />
        </label>
        {actor.role !== 'director' && (
          <label className="font-bold">
            Approved by Director *
            <select value={directorName} onChange={(e) => setDirectorName(e.target.value)} className={field}>
              <option value="">Select Director</option>
              {directors.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className="block font-bold">
        Reason for adjustment *
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Monthly physical stock verification"
          className={field}
        />
      </label>
      {error && (
        <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={button}>
          Cancel
        </button>
        <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 text-white text-xs font-bold">
          Save stock update
        </button>
      </div>
    </form>
  );
}

/** The names merged into another item, each with "Separate" to make it its own item again. */
function MergedNames({
  aliases,
  items,
  actor,
  onDone,
}: {
  aliases: Record<string, string>;
  items: HeadOfficeItem[];
  actor: UserProfile;
  onDone: (message: string) => void;
}) {
  const [error, setError] = useState('');
  const nameOf = (key: string) => items.find((i) => i.key === mergedItemKey(key, aliases))?.item ?? key;
  const separate = (alias: string) => {
    setError('');
    try {
      dbStore.separateStockItem(alias, actor);
      onDone(`${alias} is its own item again.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not separate the item.');
    }
  };
  return (
    <div className={panelBox} data-testid="stock-merged-names">
      <p className="font-bold">Merged names</p>
      <ul className="space-y-1.5">
        {Object.keys(aliases)
          .sort()
          .map((alias) => (
            <li key={alias} className="flex flex-wrap items-center gap-2">
              <span>
                {alias} counts as <span className="font-semibold">{nameOf(alias)}</span>
              </span>
              <button type="button" onClick={() => separate(alias)} className="px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 font-bold">
                Separate
              </button>
            </li>
          ))}
      </ul>
      {error && (
        <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}
