'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { formatQty } from '@/lib/amounts';
import { formatDate, todayDateKey } from '@/lib/utils';
import type { OpeningImportPreview } from '@/lib/opening-stock-import';
import type { UserProfile } from '@/types';

/**
 * Opening stock from a file (T.D note, decision G): pick a CSV, see what will be added, what is already entered and
 * what cannot be read, then add. Nothing is saved before "Add".
 */
export function OpeningStockImport({ actor, onClose, onDone }: { actor: UserProfile; onClose: () => void; onDone: (message: string) => void }) {
  const [asOf, setAsOf] = useState(todayDateKey());
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const preview: OpeningImportPreview | undefined = text ? dbStore.previewOpeningImport(text, asOf) : undefined;

  const readFile = async (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) {
      setError('Choose a CSV file: in Excel, File > Save As > CSV.');
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  };

  const add = () => {
    if (!preview || preview.added.length === 0) return;
    const { saved, refused } = dbStore.importOpeningStock(preview.added, actor);
    if (refused.length > 0) {
      setError(`${saved.length} added. Not added: ${refused.map((r) => `${r.row.itemName} (${r.reason})`).join('; ')}`);
      setText('');
      return;
    }
    onDone(`Opening stock added for ${saved.length} ${saved.length === 1 ? 'item' : 'items'} from ${fileName}.`);
  };

  const box = 'rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-1';
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import opening stock"
        data-testid="opening-import"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-xs text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Import opening stock</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-slate-600 dark:text-slate-300">
          A CSV whose first row names the columns Item, Unit and Quantity, with Date and Rate if you have them. Each item is entered once; nothing is saved until you press Add.
        </p>
        <div className="grid grid-cols-[1fr_9rem] gap-2 items-end">
          <label className="font-bold">
            File
            <input
              type="file"
              accept=".csv,.txt,.tsv,text/csv"
              onChange={(e) => void readFile(e.target.files?.[0])}
              data-testid="opening-import-file"
              className="mt-1 block w-full text-xs font-normal"
            />
          </label>
          <label className="font-bold">
            Rows without a date
            <input
              type="date"
              value={asOf}
              max={todayDateKey()}
              onChange={(e) => setAsOf(e.target.value)}
              className="mt-1 w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-normal"
            />
          </label>
        </div>

        {preview?.problem && (
          <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
            {preview.problem}
          </p>
        )}
        {preview && !preview.problem && (
          <div className="space-y-2" data-testid="opening-import-preview">
            <section className={box}>
              <h3 className="font-bold text-emerald-700 dark:text-emerald-400">To add: {preview.added.length}</h3>
              <ul className="space-y-0.5">
                {preview.added.map((r) => (
                  <li key={r.line}>
                    {r.itemName}: {formatQty(r.qty)} {r.unit}, as of {formatDate(r.date)}
                    {r.rate ? `, Rs. ${r.rate}` : ''}
                  </li>
                ))}
              </ul>
            </section>
            {preview.matches.length > 0 && (
              <section className={box}>
                <h3 className="font-bold text-amber-700 dark:text-amber-400">Matches an item already entered: {preview.matches.length} (not added)</h3>
                <ul className="space-y-0.5">
                  {preview.matches.map((m) => (
                    <li key={m.row.line}>
                      Line {m.row.line}, {m.row.itemName}: {m.existing}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {preview.unreadable.length > 0 && (
              <section className={box}>
                <h3 className="font-bold text-rose-700 dark:text-rose-400">Could not read: {preview.unreadable.length} (not added)</h3>
                <ul className="space-y-0.5">
                  {preview.unreadable.map((u) => (
                    <li key={u.line}>
                      Line {u.line}: {u.problem} <span className="text-slate-500 dark:text-slate-400">({u.text})</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
            Cancel
          </button>
          <button
            type="button"
            onClick={add}
            disabled={!preview || Boolean(preview.problem) || preview.added.length === 0}
            data-testid="opening-import-save"
            className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold disabled:opacity-50"
          >
            Add {preview && !preview.problem ? preview.added.length : 0} {preview?.added.length === 1 ? 'item' : 'items'}
          </button>
        </div>
      </div>
    </div>
  );
}
