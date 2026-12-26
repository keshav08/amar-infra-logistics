'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { formatDate, todayDateKey, toLocalDateKey } from '@/lib/utils';
import { formatQty, subtractQty, sumQty } from '@/lib/amounts';
import { DateField } from '@/components/common/DateField';
import { NumberField } from '@/components/common/NumberField';
import type { StockLedgerEntry, UserProfile } from '@/types';

/** The usual reasons, to tap; "Something else" opens a box. */
const REASONS = ['Counted again', 'Typed wrong earlier'];
const OTHER = 'Something else';

/**
 * The Director corrects an opening stock entry (T.D note, decision G). Made simpler on Karan's word (26 Dec evening: he
 * did not follow "In hand" and "Why it is corrected"): what it says now, the right quantity, a reason to tap, and what
 * will be in hand. The unit, the date and the rate wait under one button.
 */
export function OpeningStockCorrect({ row, inHand, actor, onDone, onCancel }: { row: StockLedgerEntry; /** What is in hand now, to show what it becomes. */ inHand?: number; actor: UserProfile; onDone: (message: string) => void; onCancel: () => void }) {
  const [qty, setQty] = useState<number | undefined>(row.opening_stock);
  const [unit, setUnit] = useState(row.unit);
  const savedDate = row.opening_date ? row.opening_date.slice(0, 10) : toLocalDateKey(row.updated_at);
  const [date, setDate] = useState(savedDate);
  const [rate, setRate] = useState(row.opening_rate ?? 0);
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const why = reason === OTHER ? other.trim() : reason;
    if (!why) {
      setError(reason === OTHER ? 'Write the reason in a few words.' : 'Tap a reason.');
      return;
    }
    if (qty === undefined) {
      setError('Enter the right quantity.');
      return;
    }
    try {
      dbStore.correctOpeningStock(row.id, { qty, unit, date, rate: rate || undefined, reason: why }, actor);
      onDone(`Opening stock of ${row.item_name} is now ${formatQty(qty)} ${unit}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not correct the opening stock.');
    }
  };
  const field = 'mt-1 w-full h-11 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-normal';
  const change = subtractQty(qty ?? 0, row.opening_stock);
  return (
    <form onSubmit={save} className="space-y-3 p-3 sm:p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm" data-testid="opening-correct-form">
      <div>
        <h3 className="font-bold">{row.item_name}: correct the opening stock</h3>
        <p className="text-slate-600 dark:text-slate-300">
          It says <strong>{formatQty(row.opening_stock)} {row.unit}</strong> on {formatDate(savedDate)}.
        </p>
      </div>
      <label className="block font-bold max-w-xs">
        Right quantity ({unit})
        <NumberField value={qty} onValueChange={setQty} decimals={3} aria-label="Right quantity" className={`${field} font-bold`} data-testid="opening-correct-qty" />
      </label>
      {inHand !== undefined && change !== 0 && qty !== undefined && (
        <p data-testid="opening-correct-becomes">
          In hand now {formatQty(inHand)}. After this: <strong>{formatQty(sumQty([inHand, change]))} {unit}</strong>
        </p>
      )}
      <div role="group" aria-label="Reason">
        <span className="block font-bold mb-1">Reason</span>
        <div className="flex flex-wrap gap-2">
          {[...REASONS, OTHER].map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
              className={`min-h-11 px-3 rounded-lg border font-bold ${reason === r ? 'border-teal-600 bg-teal-500/10 text-teal-800 dark:text-teal-200' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'}`}
            >
              {r}
            </button>
          ))}
        </div>
        {reason === OTHER && <input value={other} onChange={(e) => setOther(e.target.value)} autoFocus aria-label="The reason" placeholder="In a few words" className={field} />}
      </div>
      {more ? (
        <div className="grid sm:grid-cols-3 gap-2">
          <label className="font-bold">
            Unit
            <input value={unit} onChange={(e) => setUnit(e.target.value)} required className={field} />
          </label>
          <label className="font-bold">
            Date of this stock
            <DateField value={date} max={todayDateKey()} onChange={setDate} aria-label="Date of this stock" className={field} />
          </label>
          <label className="font-bold">
            Rate (optional)
            <NumberField value={rate} onValueChange={(v) => setRate(v ?? 0)} decimals={2} aria-label="Corrected rate" className={field} />
          </label>
        </div>
      ) : (
        <button type="button" onClick={() => setMore(true)} className="min-h-9 font-bold text-teal-700 dark:text-teal-300 underline" data-testid="opening-correct-more">
          Change the unit, date or rate too
        </button>
      )}
      {error && (
        <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="min-h-11 px-5 rounded-lg bg-teal-600 text-white font-bold" data-testid="opening-correct-save">
          Save
        </button>
        <button type="button" onClick={onCancel} className="min-h-11 px-4 rounded-lg bg-slate-200 dark:bg-slate-800 font-bold">
          Cancel
        </button>
      </div>
    </form>
  );
}
