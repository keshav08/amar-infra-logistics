'use client';

import { xlsxToCsv } from '@/lib/xlsx-reader';
import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { formatQty } from '@/lib/amounts';
import { formatDate, todayDateKey } from '@/lib/utils';
import { STORES, STORE_NAME, mergedItemKey, storeOfRow } from '@/lib/head-office-stock';
import { storeOfAccount } from '@/lib/transport-dept';
import type { OpeningImportPreview } from '@/lib/opening-stock-import';
import type { UserProfile } from '@/types';

/** How many lines of each list the preview shows: a file of thousands of rows is counted, not drawn in full. */
const SHOWN = 20;

/**
 * Opening stock from a file (T.D note, decision G): pick a CSV, see what will be added, what is already entered and
 * what cannot be read, then add. Nothing is saved before "Add". The file is read once, and the lists show their first
 * lines with a count, so a file of thousands of rows (T.D's 6,844 spare parts) loads in one go.
 */
export function OpeningStockImport({ actor, onClose, onDone }: { actor: UserProfile; onClose: () => void; onDone: (message: string) => void }) {
  const [asOf, setAsOf] = useState(todayDateKey());
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [group, setGroup] = useState<string>(() => { const own = storeOfAccount(actor); return own && own !== 'Main' ? own : ''; });
  const preview: OpeningImportPreview | undefined = useMemo(() => (text ? dbStore.previewOpeningImport(text, asOf, group) : undefined), [text, asOf, group]);
  const isDirector = actor.role === 'director';
  const entered = useMemo(() => {
    // Rows of the file whose item another store has opening stock of: the Director may move those here instead of
    // entering them a second time
    if (!preview || !isDirector) return [];
    const aliases = dbStore.stockAliases();
    const names = new Set(preview.added.map((r) => mergedItemKey(r.itemName, aliases)));
    return dbStore.getOpeningStock().filter((r) => names.has(mergedItemKey(r.item_name, aliases))).map((r) => r.id);
  }, [preview, isDirector, group]);

  const readFile = async (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (/\.xlsx$/i.test(file.name)) {
      // An Excel file straight from Excel (enhancement 10): its first sheet, read as CSV
      try {
        const csv = await xlsxToCsv(new Uint8Array(await file.arrayBuffer()));
        setFileName(file.name);
        setText(csv);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The Excel file could not be read. Save it as CSV and choose that.');
      }
      return;
    }
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) {
      setError('Choose an Excel (.xlsx) or CSV file. An older .xls: in Excel, File > Save As > Excel Workbook.');
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  };

  const add = () => {
    if (!preview || preview.added.length === 0 || busy) return;
    setBusy(true);
    // Let "Adding…" show before the work starts
    setTimeout(() => {
      try {
        const { saved, refused } = dbStore.importOpeningStock(preview.added, actor, { group, fileName });
        if (refused.length > 0) {
          const listed = refused.slice(0, SHOWN).map((r) => `${r.row.itemName} (${r.reason})`);
          setError(`${saved.length} added. Not added (${refused.length}): ${listed.join('; ')}${refused.length > SHOWN ? `; and ${refused.length - SHOWN} more` : ''}`);
          setText('');
          return;
        }
        onDone(`Opening stock added for ${saved.length} ${saved.length === 1 ? 'item' : 'items'} from ${fileName}${group ? `, in the ${STORE_NAME[storeOfRow({ stock_group: group })]}` : ''}.`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not add the opening stock.');
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  const markEntered = () => {
    setError('');
    try {
      const changed = dbStore.setOpeningGroup(entered, group, actor);
      onDone(`${changed} ${changed === 1 ? 'item' : 'items'} already entered ${changed === 1 ? 'is' : 'are'} now in the ${STORE_NAME[storeOfRow({ stock_group: group })]}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the list.');
    }
  };

  const more = (n: number) => (n > SHOWN ? <li className="text-slate-500 dark:text-slate-400">and {n - SHOWN} more</li> : null);
  const box = 'rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-1';
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60">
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
          An Excel (.xlsx) or CSV file whose first row names the columns Item, Unit and Quantity, with Date and Rate if you have them. Each item is entered once; nothing is saved until you press Add.
        </p>
        <div className="grid grid-cols-[1fr_9rem] gap-2 items-end">
          <label className="font-bold">
            File
            <input
              type="file"
              accept=".xlsx,.csv,.txt,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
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
        <fieldset className="flex flex-wrap items-center gap-3">
          <legend className="font-bold mb-1">Which store are these in?</legend>
          {STORES.filter((st) => isDirector || (storeOfAccount(actor) ?? st) === st).map((st) => (
            <label key={st} className="inline-flex items-center gap-1.5">
              <input
                type="radio"
                name="opening-group"
                checked={storeOfRow({ stock_group: group }) === st}
                onChange={() => setGroup(st === 'Main' ? '' : st)}
                data-testid={`opening-import-group-${st === 'Main' ? 'ho' : st === 'T.D' ? 'td' : 'mess'}`}
              />{' '}
              {STORE_NAME[st]}
            </label>
          ))}
        </fieldset>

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
                {preview.added.slice(0, SHOWN).map((r) => (
                  <li key={r.line}>
                    {r.itemName}: {formatQty(r.qty)} {r.unit}, as of {formatDate(r.date)}
                    {r.rate ? `, Rs. ${r.rate}` : ''}
                  </li>
                ))}
                {more(preview.added.length)}
              </ul>
            </section>
            {entered.length > 0 && (
              <section className={box}>
                <h3 className="font-bold text-amber-700 dark:text-amber-400">
                  Another store already has opening stock of {entered.length === 1 ? '1 of these items' : `${entered.length} of these items`}
                </h3>
                <p>If it is the same stock, move it here. If this store has its own as well, press Add and it is entered separately.</p>
                <button
                  type="button"
                  onClick={markEntered}
                  data-testid="opening-import-mark"
                  className="mt-1 h-8 px-2.5 rounded-lg border border-amber-400 dark:border-amber-700 font-bold hover:bg-amber-50 dark:hover:bg-amber-950/40"
                >
                  Move the {entered.length} already entered to the {STORE_NAME[storeOfRow({ stock_group: group })]}
                </button>
              </section>
            )}
            {preview.matches.length > 0 && (
              <section className={box}>
                <h3 className="font-bold text-amber-700 dark:text-amber-400">Matches an item already entered: {preview.matches.length} (not added)</h3>
                <ul className="space-y-0.5">
                  {preview.matches.slice(0, SHOWN).map((m) => (
                    <li key={m.row.line}>
                      Line {m.row.line}, {m.row.itemName}: {m.existing}
                    </li>
                  ))}
                  {more(preview.matches.length)}
                </ul>
              </section>
            )}
            {preview.unreadable.length > 0 && (
              <section className={box}>
                <h3 className="font-bold text-rose-700 dark:text-rose-400">Could not read: {preview.unreadable.length} (not added)</h3>
                <ul className="space-y-0.5">
                  {preview.unreadable.slice(0, SHOWN).map((u) => (
                    <li key={u.line}>
                      Line {u.line}: {u.problem} <span className="text-slate-500 dark:text-slate-400">({u.text})</span>
                    </li>
                  ))}
                  {more(preview.unreadable.length)}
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
            disabled={busy || !preview || Boolean(preview.problem) || preview.added.length === 0}
            data-testid="opening-import-save"
            className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold disabled:opacity-50"
          >
            {busy ? 'Adding…' : `Add ${preview && !preview.problem ? preview.added.length : 0} ${preview?.added.length === 1 ? 'item' : 'items'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
