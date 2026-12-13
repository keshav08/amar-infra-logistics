'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { todayDateKey, toLocalDateKey } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';
import type { StockLedgerEntry, UserProfile } from '@/types';

/** The Director corrects an opening stock entry (T.D note, decision G): the new figures and, always, why. */
export function OpeningStockCorrect({ row, actor, onDone }: { row: StockLedgerEntry; actor: UserProfile; onDone: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState(row.opening_stock);
  const [unit, setUnit] = useState(row.unit);
  const [date, setDate] = useState(row.opening_date ? row.opening_date.slice(0, 10) : toLocalDateKey(row.updated_at));
  const [rate, setRate] = useState(row.opening_rate ?? 0);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 font-bold" data-testid="opening-correct">
        Correct opening stock{row.item_name ? ` of ${row.item_name}` : ''}
      </button>
    );
  }
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      dbStore.correctOpeningStock(row.id, { qty, unit, date, rate: rate || undefined, reason }, actor);
      setOpen(false);
      setReason('');
      onDone(`Opening stock of ${row.item_name} corrected.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not correct the opening stock.');
    }
  };
  const field = 'mt-1 w-full h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-normal';
  return (
    <form onSubmit={save} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" data-testid="opening-correct-form">
      <p className="col-span-full font-bold">Correct the opening stock of {row.item_name}</p>
      <label className="font-bold">
        In hand
        <NumberField value={qty} onValueChange={(v) => setQty(v ?? 0)} decimals={3} aria-label="Corrected quantity" className={field} />
      </label>
      <label className="font-bold">
        Unit
        <input value={unit} onChange={(e) => setUnit(e.target.value)} required className={field} />
      </label>
      <label className="font-bold">
        As of
        <input type="date" value={date} max={todayDateKey()} onChange={(e) => setDate(e.target.value)} className={field} />
      </label>
      <label className="font-bold">
        Rate (optional)
        <NumberField value={rate} onValueChange={(v) => setRate(v ?? 0)} decimals={2} aria-label="Corrected rate" className={field} />
      </label>
      <label className="col-span-full font-bold">
        Why it is corrected
        <input value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="Recounted on 9 Dec" className={field} />
      </label>
      {error && (
        <p role="alert" className="col-span-full font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="col-span-full flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold">
          Cancel
        </button>
        <button type="submit" className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-bold">
          Save correction
        </button>
      </div>
    </form>
  );
}
