'use client';

import React, { useState } from 'react';
import { Plus, Trash2, Warehouse } from 'lucide-react';
import { SuggestBox } from '@/components/common/SuggestBox';
import { NumberField } from '@/components/common/NumberField';
import { formatQty, roundMoney, subtractQty, sumMoney } from '@/lib/amounts';
import { STORE_NAME, type HeadOfficeItem, type StoreId } from '@/lib/head-office-stock';
import { stockPickList } from '@/lib/stock-issue';
import { dbStore } from '@/lib/db-store';
import { formatINR, todayDateKey } from '@/lib/utils';
import { StockAmountCell, StockRateCell } from '@/components/stock/StockRateCells';

/** One item our own store sends on the challan. */
export interface StoreLine {
  key: string;
  itemName: string;
  unit: string;
  qty: number;
  /** What the site asked for, printed on the challan as on the PO's items (Karan, 26 Dec evening). */
  requirement?: number;
  store?: StoreId;
}

const INPUT = 'w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs';

/**
 * "Issue from store" inside New challan (Karan, 24 Dec evening): items out of our own stock on the PO's challan. A
 * store item has only what is in hand and what is sent: nothing comes from a shop and nothing is outstanding.
 */
export function StoreItemsSection({
  stock,
  lines,
  onChange,
}: {
  /** The items this account may issue. */
  stock: readonly HeadOfficeItem[];
  lines: StoreLine[];
  onChange: (lines: StoreLine[]) => void;
}) {
  // The box to find an item in, and what is typed in it; undefined while it is closed
  const [query, setQuery] = useState<string | undefined>(undefined);
  const [rates] = useState(() => dbStore.stockRates());
  const rateOf = (l: StoreLine) => rates(l.itemName, l.unit, todayDateKey(), l.store);
  const worth = sumMoney(lines.map((l) => roundMoney(l.qty * (rateOf(l)?.rate ?? 0))));
  const severalStores = new Set(stock.map((i) => i.store)).size > 1;
  const inHand = (key: string) => stock.find((i) => i.key === key)?.inHand ?? 0;
  const options = stockPickList(stock, lines.map((l) => l.key), query ?? '')
    .slice(0, 60)
    .map((i) => ({ key: i.key, label: i.item, hint: `${formatQty(i.inHand)} ${i.unit}`.trim() + (severalStores ? `, ${STORE_NAME[i.store]}` : '') }));
  const pick = (key: string) => {
    const item = stock.find((i) => i.key === key);
    if (!item) return;
    onChange([...lines, { key: item.key, itemName: item.item, unit: item.unit, qty: 0, store: item.store }]);
    setQuery(undefined);
    // The cursor goes to the new line's quantity
    setTimeout(() => document.querySelector<HTMLInputElement>(`input[aria-label="${CSS.escape(item.item)} sent from store"]`)?.focus(), 0);
  };
  const nothingInHand = !stock.some((i) => i.inHand > 0);

  return (
    <section aria-label="Issue from store" data-testid="challan-store-items" className="p-3.5 rounded-xl bg-surface-muted border border-line space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-slate-700 dark:text-slate-300">3. Issue from store (Optional)</span>
        {lines.length > 0 && <span className="text-slate-500 dark:text-slate-400">Goes on this same challan. Store stock falls when it is saved.</span>}
      </div>
      {lines.length > 0 && (
        <ul className="space-y-2">
          {lines.map((l, n) => {
            // A table on a wider screen: the headings stand over the first line only
            const heading = n > 0 ? 'sm:sr-only' : '';
            const held = inHand(l.key);
            const left = subtractQty(held, l.qty);
            return (
              <li key={l.key} data-testid="challan-store-line" className="grid grid-cols-3 sm:grid-cols-[minmax(0,1fr)_5rem_5.5rem_5.5rem_6.5rem_6rem_4.5rem_2.25rem] gap-2 items-end p-2 rounded-lg border border-line bg-surface">
                <span className="col-span-3 sm:col-span-1 sm:self-end sm:min-h-9 sm:flex sm:items-center font-semibold break-words text-slate-900 dark:text-slate-100">
                  {l.itemName}
                </span>
                <span>
                  <span className={`block font-bold text-slate-500 dark:text-slate-400 mb-1 ${heading}`}>In hand</span>
                  <span className="block h-9 leading-9 font-mono">{formatQty(held)} {l.unit}</span>
                </span>
                <label className="font-bold text-slate-500 dark:text-slate-400">
                  <span className={`block mb-1 ${heading}`}>Requirement</span>
                  <NumberField
                    value={l.requirement ?? null}
                    decimals={3}
                    onValueChange={(v) => onChange(lines.map((x) => (x.key === l.key ? { ...x, requirement: v ?? undefined } : x)))}
                    placeholder="Optional"
                    aria-label={`${l.itemName} requirement, from store`}
                    data-testid="challan-store-requirement"
                    className={`${INPUT} font-bold text-amber-700 dark:text-amber-300`}
                  />
                </label>
                <label className="font-bold text-slate-500 dark:text-slate-400">
                  <span className={`block mb-1 ${heading}`}>Sent to Site</span>
                  <NumberField
                    value={l.qty}
                    decimals={3}
                    max={held}
                    refuseAboveMax
                    onValueChange={(v) => onChange(lines.map((x) => (x.key === l.key ? { ...x, qty: v ?? 0 } : x)))}
                    placeholder="Enter qty"
                    aria-label={`${l.itemName} sent from store`}
                    className={`${INPUT} font-bold text-blue-600 dark:text-blue-400`}
                  />
                </label>
                <span className="sm:text-right">
                  <span className={`block font-bold text-slate-500 dark:text-slate-400 mb-1 ${heading}`}>Rate before GST</span>
                  <span className="min-h-9 flex flex-col justify-center"><StockRateCell rate={rateOf(l)} unit={l.unit} /></span>
                </span>
                <span className="sm:text-right">
                  <span className={`block font-bold text-slate-500 dark:text-slate-400 mb-1 ${heading}`}>Amount</span>
                  <span className="block h-9 leading-9"><StockAmountCell rate={rateOf(l)} qty={l.qty} /></span>
                </span>
                <span>
                  <span className={`block font-bold text-slate-500 dark:text-slate-400 mb-1 ${heading}`}>Left in store</span>
                  <span className="block h-9 leading-9 font-mono" data-testid="challan-store-left">{formatQty(left)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onChange(lines.filter((x) => x.key !== l.key))}
                  aria-label={`Take ${l.itemName} off`}
                  className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 max-sm:col-start-3 max-sm:justify-self-end"
                >
                  <Trash2 className="w-4 h-4 text-slate-500" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {worth > 0 && (
        <p className="text-right font-bold text-slate-700 dark:text-slate-300" data-testid="challan-store-worth">
          Store items in all: {formatINR(worth)} before GST
        </p>
      )}
      {query !== undefined && (
        <div className="flex items-start gap-2">
          <SuggestBox
            value={query}
            onType={setQuery}
            options={options}
            onPick={(o) => pick(o.key)}
            ariaLabel="Item from store: type to find it in stock"
            listLabel="Items in hand"
            placeholder="Type item: cone, tyre, bolt…"
            listTestId="challan-store-suggestions"
            autoFocus
            styles={{
              input: INPUT,
              list: 'mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 shadow-lg',
              option: 'px-3 py-2 text-xs cursor-pointer font-semibold',
              optionActive: 'bg-teal-500/15',
              optionIdle: 'hover:bg-slate-50 dark:hover:bg-slate-800',
            }}
          />
          <button type="button" onClick={() => setQuery(undefined)} className="h-9 px-2 font-bold text-slate-500">
            Close
          </button>
        </div>
      )}
      {nothingInHand ? (
        <p className="text-slate-500 dark:text-slate-400">Nothing is in hand in the store.</p>
      ) : (
        query === undefined && (
          <button
            type="button"
            onClick={() => setQuery('')}
            data-testid="challan-store-add"
            className="h-9 px-3 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30 font-bold flex items-center gap-1"
          >
            {lines.length > 0 ? <Plus className="w-3.5 h-3.5" aria-hidden="true" /> : <Warehouse className="w-3.5 h-3.5" aria-hidden="true" />}
            {lines.length > 0 ? 'Add another store item' : 'Issue from store'}
          </button>
        )
      )}
    </section>
  );
}
