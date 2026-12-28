'use client';

import { useListKeys } from '@/lib/keyboard-entry';
import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ChevronDown, FileSpreadsheet, FileText, Warehouse } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatQty } from '@/lib/amounts';
import { formatDate, formatINR, formatRate, todayDateKey } from '@/lib/utils';
import { STORES, STORE_NAME, mergedItemKey, storeItemKey, storeOfRow, type HeadOfficeItem, type StoreId } from '@/lib/head-office-stock';
import { visibleRows, visibleStock } from '@/lib/stock-rights';
import { isTransportAccount, mayCountStock, mayEnterOpeningStock, seesStockCard, storeOfAccount } from '@/lib/transport-dept';
import { StockCountForm, StockCountList } from './StockCountPanel';
import { FleetPanel } from './FleetPanel';
import { unitsFrom } from '@/lib/po-units';
import {
  COMMON_UNITS,
  FILTER_LABEL,
  STOCK_PAGE_SIZE,
  LIST_OF_STORE,
  LIST_ORDER,
  STORE_LABEL,
  belowZeroAt,
  currentStockRows,
  filterCounts,
  inStore,
  isLow,
  itemsInHand,
  lastMovement,
  matchesSearch,
  mergePreview,
  minLevelOf,
  missingRate,
  monthStart,
  passesFilter,
  stockListPdf,
  stockListSheet,
  stockTrail,
  stockTrailPdf,
  stockTrailSheet,
  stockValue,
  stockWorth,
  stockWorthText,
  type StockFilter,
  type StockStore,
} from '@/lib/stock-view';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { DateField } from '@/components/common/DateField';
import { NumberField } from '@/components/common/NumberField';
import { OpeningStockImport } from '@/components/dashboard/OpeningStockImport';
import { OpeningStockCorrect } from '@/components/dashboard/OpeningStockCorrect';
import type { StockLedgerEntry, UserProfile } from '@/types';
import { raiseRequirementFor, restockPrefill } from '@/lib/restock';

type Panel = 'opening' | 'import' | 'correct' | 'merge' | 'merged' | 'count' | 'counts' | 'vehicles';

/** Who may raise a requirement from a low item (enhancement 4): the Director and T.D, who raise Transport Dept's own. */
const mayRaiseRequirement = (u: UserProfile) => u.role === 'director' || isTransportAccount(u);

const button =
  'h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50';
const field = 'mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal';
const panelBox = 'p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2';
const qtyClass = (n: number) => `font-mono font-bold ${n < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`;
const badge = 'inline-block ml-1 px-1.5 py-px rounded text-[10px] font-bold align-middle';
const fileDay = () => todayDateKey();
const fileSafe = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
const FILTERS: StockFilter[] = ['all', 'inHand', 'nil', 'low', 'belowZero', 'noRate'];
/** Quick filters shown even when empty; the others appear once they hold an item. */
const ALWAYS_SHOWN = new Set<StockFilter>(['all', 'inHand', 'nil']);

/** The opening stock row of an item, merges counted. */
const openingRowOf = (rows: readonly StockLedgerEntry[], item: Pick<HeadOfficeItem, 'key'>, aliases: Record<string, string>) =>
  rows.find((r) => storeItemKey(mergedItemKey(r.item_name, aliases), storeOfRow(r)) === item.key);

/**
 * The Stock page (client 11 Dec, item 2.5): "Where do I see the stock?" The current stock at Head Office, one row
 * per item with its last movement, A to Z, with a search and PDF or .xlsx exports. A tap opens the item's trail for a
 * date range, this month by default, from the balance brought forward. The Director, Purchase Heads and T.D see it;
 * merging, separating, opening stock and its corrections sit under "Manage" (opening stock also for whoever the
 * Director allows). Each item has the rate it was last bought at, and what is in hand is worth (Karan, 28 Dec).
 *
 * Built for thousands of items (T.D's 6,844 spare parts): the stock is worked out once per change, the list shows 50
 * rows at a time, and the search matches every word typed. T.D's spare parts have their own list (they are still
 * Head Office stock, decision A), quick filters pick out what is low, nil, went below 0 or has no rate, and the
 * exports follow what is shown.
 */
export function StockPage() {
  const { currentUser } = useAuth();
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query);
  const [store, setStore] = useState<StockStore | null>(null);
  const [filter, setFilter] = useState<StockFilter>('all');
  const [paging, setPaging] = useState({ view: '', count: STOCK_PAGE_SIZE });
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [from, setFrom] = useState(() => monthStart(todayDateKey()));
  const [to, setTo] = useState(() => todayDateKey());
  const [manageOpen, setManageOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [saved, setSaved] = useState('');
  const [tick, setTick] = useState(0);
  // A movement synced from another phone shows here without a reload
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);

  // Worked out once per change in the records, not on every letter typed
  const data = useMemo(
    () => ({
      items: dbStore.getHeadOfficeStock(),
      aliases: dbStore.stockAliases(),
      levels: dbStore.stockMinLevels(),
      openingRows: dbStore.getOpeningStock(),
      countRows: dbStore.getStockCounts(),
      countOn: dbStore.isStockCountOn(),
      rates: dbStore.stockRates(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tick]
  );
  const account = currentUser ? (dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser) : undefined;
  // Each store sees its own stock; the Director and a view-only account see them all (Sunny, 23 Dec)
  const own = storeOfAccount(account);
  const { aliases, levels, countOn } = data;
  const items = useMemo(() => visibleStock(data.items, account), [data.items, own]); // eslint-disable-line react-hooks/exhaustive-deps
  const openingRows = useMemo(() => visibleRows(data.openingRows, account), [data.openingRows, own]); // eslint-disable-line react-hooks/exhaustive-deps
  const countRows = data.countRows;
  const lists: StockStore[] = own ? [] : ['all', ...LIST_ORDER.filter((l) => items.some((i) => LIST_OF_STORE[i.store] === l))];
  const severalStores = lists.length > 2;
  const activeStore: StockStore = own ? LIST_OF_STORE[own] : severalStores ? (store ?? 'all') : 'all';
  const storeItems = useMemo(() => items.filter((i) => inStore(i, activeStore)), [items, activeStore]);
  const counts = useMemo(() => filterCounts(storeItems, levels), [storeItems, levels]);
  const rows = useMemo(
    () => currentStockRows(storeItems.filter((i) => passesFilter(i, filter, levels)), search),
    [storeItems, filter, levels, search]
  );
  const rateOf = useMemo(() => {
    const today = todayDateKey();
    return (i: HeadOfficeItem) => data.rates(i.item, i.unit, today, i.store)?.rate;
  }, [data]);
  const worth = useMemo(() => stockWorth(storeItems, rateOf), [storeItems, rateOf]);
  // A new search, filter or list starts again at the top
  const view = `${activeStore}|${filter}|${search}`;
  const shownCount = paging.view === view ? paging.count : STOCK_PAGE_SIZE;

  if (!currentUser || !seesStockCard(account)) return null;
  const isDirector = currentUser.role === 'director';
  const mayRaise = mayRaiseRequirement(currentUser);
  const entersOpening = mayEnterOpeningStock(account);
  const shown = shownKey ? items.find((i) => i.key === shownKey) : undefined;
  const inHandCount = itemsInHand(storeItems);

  const countsAllowed = countOn && mayCountStock(account);
  const choices: { id: Panel; label: string }[] = [
    // The fleet list and what each vehicle got (client 15 Dec, item 3)
    { id: 'vehicles' as const, label: 'Vehicles (fleet list)' },
    ...(countsAllowed ? [{ id: 'count' as const, label: 'Update stock count' }] : []),
    ...(isDirector && countRows.length > 0 ? [{ id: 'counts' as const, label: 'Stock count adjustments' }] : []),
    ...(entersOpening
      ? [
          { id: 'opening' as const, label: 'Add opening stock' },
          { id: 'import' as const, label: 'Import opening stock' },
        ]
      : []),
    ...(isDirector && openingRows.length > 0 ? [{ id: 'correct' as const, label: 'Correct opening stock' }] : []),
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
  const openItem = (key: string) => {
    // The correction form of another item does not stay above this one's trail
    if (panel === 'correct') setPanel(null);
    setShownKey(key);
  };
  const showFilter = (f: StockFilter) => {
    setFilter(f);
    setShownKey(null);
  };

  const filtersText = [
    ...(activeStore !== 'all' ? [`List: ${STORE_LABEL[activeStore]}`] : []),
    ...(filter !== 'all' ? [`Showing: ${FILTER_LABEL[filter]}`] : []),
    ...(query.trim() ? [`Search: "${query.trim()}"`] : []),
  ];
  const fileName = `AmarInfra_${activeStore === 'td' ? 'TD_Spare_Parts' : activeStore === 'mess' ? 'Mess_Store' : activeStore === 'ho' ? 'Main_Store' : 'Head_Office'}_Stock${
    filter !== 'all' ? `_${fileSafe(FILTER_LABEL[filter])}` : ''
  }_${fileDay()}`;
  const exportListPdf = () => {
    try {
      stockListPdf(rows, { filters: filtersText, levels, store: activeStore, rateOf }).save(`${fileName}.pdf`);
    } catch (err) {
      console.error('Head Office stock PDF error:', err);
    }
  };
  const exportListXlsx = () => downloadXlsx(`${fileName}.xlsx`, [stockListSheet(rows, { levels, rateOf })]);

  return (
    <div className="space-y-4" data-testid="stock-page">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Warehouse className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
            {activeStore === 'all' ? 'Head Office stock' : STORE_LABEL[activeStore]}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400" data-testid="stock-count">
            {inHandCount === 1 ? '1 item' : `${inHandCount} items`} in hand
            {storeItems.length > inHandCount ? `, ${storeItems.length - inHandCount} at nil` : ''}
          </p>
          {worth.total > 0 && (
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200" data-testid="stock-worth">
              {stockWorthText(worth)}
            </p>
          )}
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

      {severalStores && (
        <div role="tablist" aria-label="Which list" className="grid grid-cols-2 sm:inline-flex rounded-xl border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950" data-testid="stock-store">
          {lists.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={activeStore === s}
              onClick={() => {
                setStore(s);
                setShownKey(null);
              }}
              data-testid={`stock-store-${s}`}
              className={`min-h-10 px-3 rounded-lg text-xs font-bold ${
                activeStore === s ? 'bg-white dark:bg-slate-800 shadow-sm text-teal-700 dark:text-teal-300' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {STORE_LABEL[s]}
            </button>
          ))}
        </div>
      )}

      {saved && (
        <p role="status" className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          {saved}
        </p>
      )}

      {(counts.belowZero > 0 || (isDirector && counts.noRate > 0)) && !shown && (
        <div className="space-y-1.5" data-testid="stock-checks">
          {counts.belowZero > 0 && (
            <p className="flex items-start gap-2 text-xs font-semibold text-rose-700 dark:text-rose-400" data-testid="stock-check-below-zero">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
              {counts.belowZero === 1 ? '1 item went' : `${counts.belowZero} items went`} below 0 in its trail: more was sent out than was in hand at that moment.
              {filter !== 'belowZero' && (
                <>
                  {' '}
                  <button type="button" onClick={() => showFilter('belowZero')} className="underline">
                    Show {counts.belowZero === 1 ? 'it' : 'them'}
                  </button>
                </>
              )}
              </span>
            </p>
          )}
          {isDirector && counts.noRate > 0 && (
            <p className="flex items-start gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400" data-testid="stock-check-no-rate">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
              {counts.noRate === 1 ? '1 item has' : `${counts.noRate} items have`} opening stock without a rate, so {counts.noRate === 1 ? 'it counts' : 'they count'} as Rs. 0.
              {filter !== 'noRate' && (
                <>
                  {' '}
                  <button type="button" onClick={() => showFilter('noRate')} className="underline">
                    Show {counts.noRate === 1 ? 'it' : 'them'}
                  </button>
                </>
              )}
              </span>
            </p>
          )}
        </div>
      )}

      {panel === 'opening' && <OpeningStockForm actor={currentUser} units={unitsFrom([...items.map((i) => i.unit), ...COMMON_UNITS])} onCancel={() => setPanel(null)} onDone={done} />}
      {panel === 'count' && (
        <StockCountForm key={shownKey ?? 'all'} items={items} preselect={shown} actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />
      )}
      {panel === 'vehicles' && <FleetPanel actor={currentUser} onClose={() => setPanel(null)} />}
      {panel === 'counts' && <StockCountList rows={countRows} actor={currentUser} onClose={() => setPanel(null)} />}
      {panel === 'import' && <OpeningStockImport actor={currentUser} onClose={() => setPanel(null)} onDone={done} />}
      {panel === 'correct' && (
        <CorrectOpening rows={openingRows} actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />
      )}
      {panel === 'merge' && <MergeItems items={currentStockRows(items, '')} actor={currentUser} onCancel={() => setPanel(null)} onDone={done} />}
      {panel === 'merged' && <MergedNames aliases={aliases} items={items} actor={currentUser} onDone={done} />}

      {shown ? (
        <ItemTrail
          key={shown.key}
          item={shown}
          from={from}
          to={to}
          setFrom={setFrom}
          setTo={setTo}
          onBack={() => setShownKey(null)}
          minLevel={minLevelOf(shown, levels)}
          actor={currentUser}
          openingRow={isDirector ? openingRowOf(openingRows, shown, aliases) : undefined}
          onSaved={done}
        />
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
              placeholder="Search items, part numbers"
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
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show" data-testid="stock-filters">
            {FILTERS.filter((f) => ALWAYS_SHOWN.has(f) || counts[f] > 0 || filter === f).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => showFilter(f)}
                data-testid={`stock-filter-${f}`}
                className={`h-7 px-2.5 rounded-full border text-xs font-bold ${
                  filter === f
                    ? 'bg-teal-600 border-teal-600 text-white'
                    : f === 'belowZero' || f === 'low'
                      ? 'border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {FILTER_LABEL[f]} {counts[f]}
              </button>
            ))}
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-sm" data-testid="stock-list">
              <thead className="text-left text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950">
                <tr>
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-2 py-2 font-semibold hidden sm:table-cell">Unit</th>
                  <th className="px-3 py-2 font-semibold text-right">In hand</th>
                  <th className="px-3 py-2 font-semibold text-right hidden sm:table-cell">Rate before GST</th>
                  <th className="px-3 py-2 font-semibold text-right hidden sm:table-cell">Value</th>
                  <th className="px-3 py-2 font-semibold hidden sm:table-cell">Last movement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.slice(0, shownCount).map((i) => {
                  const last = lastMovement(i)?.text ?? '';
                  const dipped = belowZeroAt(i);
                  const rate = rateOf(i);
                  const value = stockValue(i, rate);
                  return (
                    <tr key={i.key} onClick={() => openItem(i.key)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" data-testid={`stock-row-${i.key}`}>
                      <td className="px-3 py-2.5">
                        <button type="button" className="text-left font-semibold text-teal-700 dark:text-teal-300 hover:underline" aria-label={`${i.item}: open its trail`}>
                          {i.item}
                        </button>
                        {activeStore === 'all' && severalStores && ' '}
                        {activeStore === 'all' && severalStores && (
                          <span className={`${badge} bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300`}>{i.store}</span>
                        )}
                        {isLow(i, levels) && ' '}
                        {isLow(i, levels) && <span className={`${badge} bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300`}>Low</span>}
                        {isLow(i, levels) && mayRaise && ' '}
                        {isLow(i, levels) && mayRaise && (
                          <button
                            type="button"
                            data-testid={`stock-raise-${i.key}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              raiseRequirementFor(restockPrefill(i, minLevelOf(i, levels)));
                            }}
                            className={`${badge} bg-teal-600 text-white hover:bg-teal-500`}
                          >
                            Raise requirement
                          </button>
                        )}
                        {dipped && ' '}
                        {dipped && (
                          <span className={`${badge} bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300`} title={`Lowest ${formatQty(dipped.lowest)}`}>
                            Below 0 on {formatDate(dipped.date)}
                          </span>
                        )}
                        {isDirector && missingRate(i) && ' '}
                        {isDirector && missingRate(i) && <span className={`${badge} bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300`}>No rate</span>}
                        {last && <span className="block sm:hidden text-xs text-slate-500 dark:text-slate-400">{last}</span>}
                        {rate !== undefined && (
                          <span className="block sm:hidden text-xs text-slate-700 dark:text-slate-200 tabular-nums">
                            {formatRate(rate)}{i.unit ? ` per ${i.unit}` : ''}{value ? `, value ${formatINR(value)}` : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 hidden sm:table-cell">{i.unit}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <span className={qtyClass(i.inHand)}>{formatQty(i.inHand)}</span>
                        <span className="sm:hidden text-xs text-slate-500 dark:text-slate-400"> {i.unit}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{rate === undefined ? '—' : formatRate(rate)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums hidden sm:table-cell">{value === undefined ? '—' : formatINR(value)}</td>
                      <td className="px-3 py-2.5 hidden sm:table-cell text-slate-600 dark:text-slate-300">{last}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="px-3 py-3 text-sm text-slate-500 dark:text-slate-400">
                {query.trim() ? `No item matches “${query.trim()}”` : 'No item here'}
                {filter !== 'all' ? ` under ${FILTER_LABEL[filter]}` : ''}.
              </p>
            )}
            {rows.length > shownCount && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400" data-testid="stock-more">
                <span>
                  Showing {shownCount} of {rows.length}
                </span>
                <button type="button" onClick={() => setPaging({ view, count: shownCount + STOCK_PAGE_SIZE })} className={button} data-testid="stock-show-more">
                  Show {Math.min(STOCK_PAGE_SIZE, rows.length - shownCount)} more
                </button>
              </div>
            )}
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
  minLevel,
  actor,
  openingRow,
  onSaved,
}: {
  item: HeadOfficeItem;
  from: string;
  to: string;
  setFrom: (day: string) => void;
  setTo: (day: string) => void;
  onBack: () => void;
  minLevel: number;
  actor: UserProfile;
  /** Its opening stock entry, for the Director to correct here. */
  openingRow?: StockLedgerEntry;
  onSaved: (message: string) => void;
}) {
  // Opens in the item's own page, so it can never be another item's form (Karan, 26 Dec evening)
  const [correcting, setCorrecting] = useState(false);
  const today = todayDateKey();
  const trail = stockTrail(item, from, to);
  const dipped = belowZeroAt(item);
  const isDirector = actor.role === 'director';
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
            {minLevel > 0 && (
              <>
                {' '}
                · minimum {formatQty(minLevel)}
                {item.inHand <= minLevel + 1e-9 && <span className={`${badge} bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300`}>Low</span>}
                {item.inHand <= minLevel + 1e-9 && mayRaiseRequirement(actor) && (
                  <button
                    type="button"
                    data-testid="stock-trail-raise"
                    onClick={() => raiseRequirementFor(restockPrefill(item, minLevel))}
                    className={`${badge} bg-teal-600 text-white hover:bg-teal-500`}
                  >
                    Raise requirement
                  </button>
                )}
              </>
            )}
            <span className={`${badge} bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300`}>{STORE_NAME[item.store]}</span>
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
      {dipped && (
        <p role="alert" className="flex items-start gap-2 text-xs font-semibold text-rose-700 dark:text-rose-400" data-testid="stock-trail-below-zero">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            The balance fell below 0 on {formatDate(dipped.date)} (lowest {formatQty(dipped.lowest)}): something was sent out before the stock it came from was
            recorded. Check the opening stock and the receipts around that day.
          </span>
        </p>
      )}
      {isDirector && (
        <div className="flex flex-wrap items-end gap-2">
          {isDirector && <MinLevelForm key={item.key} item={item} level={minLevel} actor={actor} />}
          {isDirector && item.inHand > 0 && <MoveStockForm key={`move-${item.key}-${item.inHand}`} item={item} actor={actor} />}
          {openingRow && !correcting && (
            <button type="button" onClick={() => setCorrecting(true)} className={button} data-testid="stock-trail-correct">
              Correct opening stock
            </button>
          )}
        </div>
      )}
      {openingRow && correcting && (
        <OpeningStockCorrect
          row={openingRow}
          inHand={item.inHand}
          actor={actor}
          onCancel={() => setCorrecting(false)}
          onDone={(message) => {
            setCorrecting(false);
            onSaved(message);
          }}
        />
      )}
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

/** The Director's minimum level for an item: at or below it the item shows as low, and an issue taking it there is told. */
function MinLevelForm({ item, level, actor }: { item: HeadOfficeItem; level: number; actor: UserProfile }) {
  const [value, setValue] = useState(level);
  const [message, setMessage] = useState('');
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      dbStore.setStockMinLevel(item.item, value, actor, item.store);
      setMessage(value > 0 ? 'Saved.' : 'Minimum taken off.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save the minimum.');
    }
  };
  return (
    <form onSubmit={save} className="flex items-end gap-2" data-testid="stock-min-form">
      <label className="text-xs font-bold w-28">
        Minimum level
        <NumberField value={value} onValueChange={(v) => setValue(v ?? 0)} decimals={3} aria-label="Minimum level" className={field} data-testid="stock-min-input" />
      </label>
      <button type="submit" disabled={value === level} className={button} data-testid="stock-min-save">
        Save
      </button>
      {message && (
        <span role="status" className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 self-center">
          {message}
        </span>
      )}
    </form>
  );
}

/** The Director moves an item, or part of it, to another store (Sunny, 23 Dec: each store has its own stock). */
function MoveStockForm({ item, actor }: { item: HeadOfficeItem; actor: UserProfile }) {
  const others = STORES.filter((st) => st !== item.store);
  const [to, setTo] = useState<StoreId>(others[0]);
  const [qty, setQty] = useState(item.inHand);
  const [error, setError] = useState('');
  const move = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      dbStore.moveStock(item.key, to, qty, actor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not move the stock.');
    }
  };
  return (
    <form onSubmit={move} className="flex flex-wrap items-end gap-2" data-testid="stock-move-form">
      <label className="text-xs font-bold w-28">
        Move to store
        <select value={to} onChange={(e) => setTo(e.target.value as StoreId)} className={field} data-testid="stock-move-to">
          {others.map((st) => (
            <option key={st} value={st}>
              {STORE_NAME[st]}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-bold w-24">
        Quantity
        <NumberField value={qty} onValueChange={(v) => setQty(v ?? 0)} decimals={3} aria-label="Quantity to move" className={field} data-testid="stock-move-qty" />
      </label>
      <button type="submit" className={button} data-testid="stock-move-save">
        Move
      </button>
      {error && (
        <span role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400 self-center">
          {error}
        </span>
      )}
    </form>
  );
}

/** Opening stock, one item at a time: what Head Office held before the app (the Director, or whom he allows). */
function OpeningStockForm({
  actor,
  units,
  onCancel,
  onDone,
}: {
  actor: UserProfile;
  units: string[];
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const own = storeOfAccount(actor);
  const [group, setGroup] = useState<string>(() => (own && own !== 'Main' ? own : ''));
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
      const row = dbStore.addOpeningStock({ itemName, unit, qty, date: asOf, rate: rate || undefined, group }, actor);
      onDone(`Opening stock saved: ${row.item_name} ${formatQty(row.opening_stock)} ${row.unit}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the opening stock.');
    }
  };
  return (
    <form onSubmit={save} className={`${panelBox} grid grid-cols-2 sm:grid-cols-[1fr_6rem_6rem_6rem_9rem_8rem_auto] gap-2 items-end space-y-0`} data-testid="opening-stock-form">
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
        <input value={unit} onChange={(e) => setUnit(e.target.value)} required placeholder="Nos, Kg…" list="opening-units" className={field} />
        <datalist id="opening-units">
          {units.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
      </label>
      <label className="font-bold">
        Rate (optional)
        <NumberField value={rate} onValueChange={(v) => setRate(v ?? 0)} decimals={2} aria-label="Opening rate" className={field} />
      </label>
      <label className="font-bold">
        As of
        <DateField value={asOf} max={todayDateKey()} onChange={setAsOf} aria-label="Opening stock as of" className={`${field} pr-9`} />
      </label>
      <label className="font-bold">
        Store
        <select value={group} onChange={(e) => setGroup(e.target.value)} className={field} data-testid="opening-group">
          {STORES.filter((st) => !own || own === st).map((st) => (
            <option key={st} value={st === 'Main' ? '' : st}>
              {STORE_NAME[st]}
            </option>
          ))}
        </select>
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

/** The Director corrects an opening stock entry: he finds the item by typing, then the existing correction form opens. */
function CorrectOpening({
  rows,
  actor,
  onCancel,
  onDone,
}: {
  rows: StockLedgerEntry[];
  actor: UserProfile;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [id, setId] = useState('');
  const row = rows.find((r) => r.id === id);
  const options = useMemo(
    () =>
      [...rows]
        .sort((a, b) => a.item_name.localeCompare(b.item_name, 'en', { sensitivity: 'base', numeric: true }))
        .map((r) => ({
          key: r.id,
          name: r.item_name,
          label: `${r.item_name}: ${formatQty(r.opening_stock)} ${r.unit}${r.opening_rate ? '' : ', no rate'}`,
        })),
    [rows]
  );
  return (
    <div className={panelBox} data-testid="opening-correct-panel">
      <p className="font-bold">Correct opening stock</p>
      <div className="flex flex-wrap gap-2 items-start">
        <div className="min-w-0 flex-1">
          <ItemPicker label="Which item?" options={options} value={id} onChange={setId} testId="opening-correct-item" />
        </div>
        <button type="button" onClick={onCancel} className={`${button} mt-5`}>
          Cancel
        </button>
      </div>
      {row && <OpeningStockCorrect key={row.id} row={row} actor={actor} onDone={onDone} onCancel={onCancel} />}
    </div>
  );
}

/**
 * Picks one of thousands of items by typing (a dropdown of 7,000 names cannot be used on a phone): every word typed
 * matches, as in the stock search, and the first matches are offered to tap.
 */
function ItemPicker({
  label,
  options,
  value,
  onChange,
  testId,
}: {
  label: string;
  options: { key: string; name: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
  testId: string;
}) {
  const [typed, setTyped] = useState('');
  const chosen = options.find((o) => o.key === value);
  const matches = useMemo(
    () => (typed.trim() ? options.filter((o) => matchesSearch({ item: o.name }, typed)).slice(0, 8) : []),
    [options, typed]
  );
  // Down and Up move through the matches, Enter picks the highlighted one, Escape clears (client 15 Dec, item 6)
  const keys = useListKeys(matches.length, (i) => onChange(matches[i].key), () => setTyped(''));
  if (chosen) {
    return (
      <div className="font-bold">
        {label}
        <div className="mt-1 flex items-center gap-2 min-h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-normal" data-testid={`${testId}-chosen`}>
          <span className="flex-1 min-w-0">{chosen.label}</span>
          <button
            type="button"
            onClick={() => {
              onChange('');
              setTyped('');
            }}
            className="text-teal-700 dark:text-teal-300 font-bold"
          >
            Change
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="font-bold">
      <label>
        {label}
        <input
          type="search"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            keys.setActive(-1);
          }}
          onKeyDown={keys.onKeyDown}
          placeholder="Type part of the name"
          className={field}
          data-testid={testId}
        />
      </label>
      {matches.length > 0 && (
        <ul className="mt-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 font-normal" data-testid={`${testId}-matches`}>
          {matches.map((o, n) => (
            <li key={o.key}>
              <button
                type="button"
                aria-current={n === keys.active || undefined}
                onClick={() => onChange(o.key)}
                className={`w-full text-left px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 ${n === keys.active ? 'bg-teal-500/15' : ''}`}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {typed.trim() && matches.length === 0 && <p className="mt-1 font-normal text-slate-500 dark:text-slate-400">No item matches.</p>}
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
  const options = useMemo(() => items.map((i) => ({ key: i.key, name: i.item, label: `${itemLabel(i)}${i.store === 'Main' ? '' : `, ${STORE_NAME[i.store]}`}` })), [items]);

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
        <ItemPicker label="First item" options={options} value={firstKey} onChange={(k) => pick(k, setFirstKey)} testId="stock-merge-first" />
        <ItemPicker
          label="Second item"
          options={options.filter((o) => !first || items.some((i) => i.key === o.key && i.store === first.store && i.key !== firstKey))}
          value={secondKey}
          onChange={(k) => pick(k, setSecondKey)}
          testId="stock-merge-second"
        />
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
  const nameOf = (key: string) => items.find((i) => i.nameKey === mergedItemKey(key, aliases))?.item ?? key;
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
