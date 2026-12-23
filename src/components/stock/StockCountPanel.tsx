'use client';

import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { STORE_NAME } from '@/lib/head-office-stock';
import { dbStore } from '@/lib/db-store';
import { formatQty, subtractQty } from '@/lib/amounts';
import { formatDate } from '@/lib/utils';
import { STOCK_COUNT_REASONS, stockCountDetail, type HeadOfficeItem } from '@/lib/head-office-stock';
import { matchesSearch } from '@/lib/stock-view';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { NumberField } from '@/components/common/NumberField';
import { SuggestBox } from '@/components/common/SuggestBox';
import type { StockLedgerEntry, UserProfile } from '@/types';

/**
 * Stock count update (client 15 Dec, item 4): "it was 100, we counted 90". While the Director's switch is on, the
 * Director or T.D with stock rights type what they counted; each item that differs adds an adjustment (counted −
 * book) with the reason. Past movements are never edited.
 */

const button =
  'h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50';
const field = 'mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-normal';
const panelBox = 'p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2';
const SUGGEST_STYLES = {
  input: `${field} mt-0`,
  list: 'mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 shadow-lg',
  option: 'px-3 py-2 text-xs cursor-pointer font-semibold',
  optionActive: 'bg-teal-500/15',
  optionIdle: 'hover:bg-slate-50 dark:hover:bg-slate-800',
};

interface CountRow {
  id: string;
  query: string;
  itemKey?: string;
  counted?: number;
}

const signedText = (n: number) => `${n > 0 ? '+' : ''}${formatQty(n)}`;

export function StockCountForm({
  items,
  actor,
  preselect,
  onCancel,
  onDone,
}: {
  items: HeadOfficeItem[];
  actor: UserProfile;
  preselect?: HeadOfficeItem;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [rows, setRows] = useState<CountRow[]>(() => [
    preselect ? { id: 'c-1', query: preselect.item, itemKey: preselect.key } : { id: 'c-1', query: '' },
  ]);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  // The Director counts any store: each item says which
  const severalStores = new Set(items.map((i) => i.store)).size > 1;
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const taken = new Set(rows.map((r) => r.itemKey).filter(Boolean));

  const optionsFor = (query: string) =>
    query.trim()
      ? items
          .filter((i) => !taken.has(i.key) && matchesSearch(i, query))
          .slice(0, 60)
          .map((i) => ({ key: i.key, label: severalStores ? `${i.item}, ${STORE_NAME[i.store]}` : i.item, hint: `book ${formatQty(i.inHand)} ${i.unit}` }))
      : [];
  const change = (id: string, patch: Partial<CountRow>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () => setRows((prev) => [...prev, { id: `c-${Date.now()}`, query: '' }]);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const counts = rows.filter((r) => r.itemKey && r.counted !== undefined).map((r) => ({ itemKey: r.itemKey!, counted: r.counted! }));
    try {
      const saved = dbStore.recordStockCount(counts, { reason, note }, actor);
      onDone(
        saved.length === 0
          ? 'The count matched the book: nothing to adjust.'
          : `Stock count saved: ${saved.map((r) => `${r.item_name} ${signedText(r.adjustment_qty ?? 0)} ${r.unit}`).join(', ')}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the count.');
    }
  };

  return (
    <form onSubmit={save} className={panelBox} data-testid="stock-count-form">
      <p className="font-bold">Update stock count</p>
      <p className="text-slate-500 dark:text-slate-400">
        Type what you counted. Each item that differs from the book gets an adjustment with your reason. Nothing already entered is changed.
      </p>
      <ul className="space-y-2">
        {rows.map((r, n) => {
          const item = r.itemKey ? byKey.get(r.itemKey) : undefined;
          const diff = item && r.counted !== undefined ? subtractQty(r.counted, item.inHand) : undefined;
          return (
            <li key={r.id} className="grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_7rem_7rem_7rem_auto] gap-2 items-end" data-testid="stock-count-row">
              <div className="col-span-2 sm:col-span-1 font-bold">
                Item {n + 1}
                {item ? (
                  <p className="mt-1 h-9 flex items-center px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-semibold">
                    {item.item}
                    {severalStores && <span className="font-normal text-slate-500">{STORE_NAME[item.store]}</span>}
                    <button type="button" onClick={() => change(r.id, { itemKey: undefined, query: '' })} className="ml-auto text-teal-700 dark:text-teal-300">
                      Change
                    </button>
                  </p>
                ) : (
                  <SuggestBox
                    value={r.query}
                    onType={(q) => change(r.id, { query: q })}
                    options={optionsFor(r.query)}
                    onPick={(o) => change(r.id, { itemKey: o.key, query: o.label })}
                    ariaLabel={`Item ${n + 1} counted: type to find it`}
                    listLabel="Items in stock"
                    placeholder="Type item: tyre, bolt…"
                    listTestId="stock-count-suggestions"
                    autoFocus={n > 0}
                    styles={SUGGEST_STYLES}
                  />
                )}
              </div>
              <p className="font-bold">
                Book
                <span className="mt-1 h-9 flex items-center font-mono" data-testid="stock-count-book">
                  {item ? `${formatQty(item.inHand)} ${item.unit}` : '—'}
                </span>
              </p>
              <label className="font-bold">
                Counted
                <NumberField
                  value={r.counted ?? 0}
                  onValueChange={(v) => change(r.id, { counted: v ?? undefined })}
                  decimals={3}
                  aria-label={`${item?.item ?? `Item ${n + 1}`} counted`}
                  className={field}
                  data-testid="stock-count-qty"
                />
              </label>
              <p className="font-bold">
                Adjustment
                <span
                  className={`mt-1 h-9 flex items-center font-mono font-bold ${diff && diff < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}
                  data-testid="stock-count-diff"
                >
                  {diff === undefined ? '' : diff === 0 ? 'none' : signedText(diff)}
                </span>
              </p>
              <button
                type="button"
                onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((x) => x.id !== r.id) : prev))}
                aria-label={`Remove item row ${n + 1}`}
                className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Trash2 className="w-4 h-4 text-slate-500" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={addRow} className={button} data-testid="stock-count-add">
        + Add item
      </button>
      <div className="grid sm:grid-cols-[14rem_1fr] gap-2">
        <label className="font-bold">
          Why it differs *
          <select value={reason} onChange={(e) => setReason(e.target.value)} className={field} data-testid="stock-count-reason">
            <option value="">Pick a reason</option>
            {STOCK_COUNT_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="font-bold">
          Note{reason === 'Other' ? ' *' : ' (optional)'}
          <input value={note} onChange={(e) => setNote(e.target.value)} className={field} data-testid="stock-count-note" />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold" data-testid="stock-count-save">
          Save count
        </button>
        <button type="button" onClick={onCancel} className={button}>
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400" data-testid="stock-count-error">
          {error}
        </p>
      )}
    </form>
  );
}

/** The Director's review of every count adjustment, newest first, with its export; a wrong one is deleted with deleting on. */
export function StockCountList({ rows, actor, onClose }: { rows: StockLedgerEntry[]; actor: UserProfile; onClose: () => void }) {
  const [deleting, setDeleting] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [error, setError] = useState('');
  const mayDelete = actor.role === 'director' && dbStore.isDeletingOn();
  const exportXlsx = () =>
    downloadXlsx('AmarInfra_Stock_Count_Adjustments.xlsx', [
      {
        name: 'Count adjustments',
        boldRows: [0],
        rows: [
          ['Date', 'Item', 'Unit', 'Book', 'Counted', 'Adjustment', 'Reason', 'Note', 'By'],
          ...rows.map((r) => [
          formatDate(r.counted_at ?? r.updated_at),
          r.item_name,
          r.unit,
          r.book_qty ?? 0,
          r.counted_qty ?? 0,
          r.adjustment_qty ?? 0,
          r.count_reason ?? '',
          r.count_note ?? '',
          r.counted_by_name ?? '',
          ]),
        ],
      },
    ]);
  const remove = (id: string) => {
    setError('');
    try {
      dbStore.deleteStockCount(id, remark, actor);
      setDeleting(null);
      setRemark('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the count.');
    }
  };
  return (
    <section className={panelBox} aria-label="Stock count adjustments" data-testid="stock-count-list">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold">Stock count adjustments ({rows.length})</p>
        <div className="flex gap-2">
          <button type="button" onClick={exportXlsx} disabled={rows.length === 0} className={button}>
            .xlsx
          </button>
          <button type="button" onClick={onClose} className={button}>
            Close
          </button>
        </div>
      </div>
      {rows.length === 0 && <p className="text-slate-500 dark:text-slate-400">No count has been entered yet.</p>}
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {rows.map((r) => (
          <li key={r.id} className="py-2 flex flex-wrap items-start gap-2" data-testid="stock-count-entry">
            <span className="w-20 shrink-0">{formatDate(r.counted_at ?? r.updated_at)}</span>
            <span className="flex-1 min-w-[12rem]">
              <span className="font-semibold">{r.item_name}</span>{' '}
              <span className={`font-mono font-bold ${(r.adjustment_qty ?? 0) < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                {signedText(r.adjustment_qty ?? 0)} {r.unit}
              </span>
              <span className="block text-slate-500 dark:text-slate-400">{stockCountDetail(r, formatQty)}</span>
            </span>
            {mayDelete &&
              (deleting === r.id ? (
                <span className="flex flex-wrap gap-1 items-center">
                  <input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="Why delete it?" aria-label="Why delete this count" className={`${field} mt-0 w-48`} />
                  <button type="button" onClick={() => remove(r.id)} className={`${button} text-rose-700`}>
                    Delete
                  </button>
                  <button type="button" onClick={() => setDeleting(null)} className={button}>
                    Back
                  </button>
                </span>
              ) : (
                <button type="button" onClick={() => setDeleting(r.id)} className={button} aria-label={`Delete the count of ${r.item_name}`}>
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ))}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </section>
  );
}
