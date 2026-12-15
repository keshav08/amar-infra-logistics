'use client';

import React from 'react';
import { Plus, Scale, Trash2 } from 'lucide-react';
import { formatINR } from '@/lib/utils';
import { QUOTES_NEEDED, chosenNotLowest, cleanQuotes, poQuoteRows, quoteRows } from '@/lib/po-quotes';
import type { POQuote, PurchaseOrder } from '@/types';

/**
 * Quotes from other parties on a new PO (enhancement 6): party, total quoted (with GST and freight, like the PO's
 * grand total) and a note. Shows them beside this PO's own party, cheapest first, and asks why when the cheapest was
 * not taken.
 */
export function POQuotesEditor({
  quotes,
  reason,
  onChange,
  chosenName,
  grandTotal,
  needed,
  threshold,
}: {
  quotes: POQuote[];
  reason: string;
  onChange: (patch: { quotes?: POQuote[]; quoteReason?: string }) => void;
  chosenName: string;
  grandTotal: number;
  needed: boolean;
  threshold?: number;
}) {
  const update = (id: string, patch: Partial<POQuote>) => onChange({ quotes: quotes.map((q) => (q.id === id ? { ...q, ...patch } : q)) });
  const add = () => onChange({ quotes: [...quotes, { id: `quote-${Date.now()}-${quotes.length}`, vendor_name: '', amount: 0 }] });
  const remove = (id: string) => onChange({ quotes: quotes.filter((q) => q.id !== id) });
  const typed = cleanQuotes(quotes).filter((q) => q.vendor_name && q.amount > 0);
  const rows = chosenName && grandTotal > 0 && typed.length ? quoteRows(chosenName, grandTotal, typed) : [];
  const askReason = chosenName && chosenNotLowest(chosenName, grandTotal, typed);
  const input = 'h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-slate-100 text-xs';

  return (
    <section className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-2 text-xs" data-testid="po-quotes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-bold text-slate-100">
          <Scale className="w-4 h-4 text-amber-400" aria-hidden />
          Quotes from other parties{needed ? ' *' : ' (optional)'}
        </h3>
        <button type="button" onClick={add} className="h-8 px-2.5 rounded-lg bg-slate-800 text-slate-100 font-bold flex items-center gap-1 hover:bg-slate-700" data-testid="po-quote-add">
          <Plus className="w-3.5 h-3.5" aria-hidden /> Add quote
        </button>
      </div>
      <p className="text-slate-400">
        {needed
          ? `POs of ${formatINR(threshold ?? 0)} or more need quotes from ${QUOTES_NEEDED} parties, this PO's party included.`
          : 'Type what other parties quoted for the same goods, with GST and freight, so the Director can compare.'}
      </p>
      {quotes.map((q, i) => (
        <div key={q.id} className="grid grid-cols-[1fr_7rem_auto] sm:grid-cols-[1fr_8rem_1fr_auto] gap-1.5 items-center" data-testid={`po-quote-row-${i}`}>
          <input
            aria-label={`Quote ${i + 1}: party`}
            value={q.vendor_name}
            onChange={(e) => update(q.id, { vendor_name: e.target.value })}
            placeholder="Party"
            className={input}
          />
          <input
            aria-label={`Quote ${i + 1}: total quoted`}
            type="number"
            inputMode="decimal"
            min={0}
            value={q.amount || ''}
            onChange={(e) => update(q.id, { amount: Number(e.target.value) || 0 })}
            placeholder="Total ₹"
            className={`${input} font-mono`}
          />
          <input
            aria-label={`Quote ${i + 1}: note`}
            value={q.note ?? ''}
            onChange={(e) => update(q.id, { note: e.target.value })}
            placeholder="Note (delivery days, terms)"
            className={`${input} hidden sm:block`}
          />
          <button type="button" onClick={() => remove(q.id)} aria-label={`Remove quote ${i + 1}`} className="h-9 w-9 grid place-items-center rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800">
            <Trash2 className="w-4 h-4" aria-hidden />
          </button>
        </div>
      ))}
      {rows.length > 0 && <QuoteTable rows={rows} dark />}
      {askReason && (
        <label className="block">
          <span className="block font-semibold text-amber-300 mb-1">A cheaper quote was not taken. Why this party? *</span>
          <input
            value={reason}
            onChange={(e) => onChange({ quoteReason: e.target.value })}
            placeholder="e.g. faster delivery, better quality, credit terms"
            className={`${input} w-full`}
            data-testid="po-quote-reason"
          />
        </label>
      )}
    </section>
  );
}

/** The quotes side by side, cheapest first: this PO's party marked, the difference from the cheapest shown. */
export function QuoteTable({ rows, dark = false }: { rows: ReturnType<typeof quoteRows>; dark?: boolean }) {
  return (
    <table className={`w-full text-xs ${dark ? 'text-slate-200' : 'text-slate-700 dark:text-slate-200'}`} data-testid="po-quote-table">
      <thead>
        <tr className={dark ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'}>
          <th className="text-left font-semibold py-1">Party</th>
          <th className="text-right font-semibold py-1">Quoted</th>
          <th className="text-right font-semibold py-1">Over cheapest</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.vendorName}-${r.amount}`} className={r.chosen ? 'font-bold' : ''}>
            <td className="py-1">
              {r.vendorName}
              {r.chosen && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-teal-600 text-white text-[10px] font-bold">This PO</span>}
              {r.lowest && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">Cheapest</span>}
              {r.note && <span className={`block font-normal ${dark ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'}`}>{r.note}</span>}
            </td>
            <td className="py-1 text-right font-mono">{formatINR(r.amount)}</td>
            <td className={`py-1 text-right font-mono ${r.overLowest > 0 ? 'text-rose-500' : ''}`}>{r.overLowest > 0 ? `+${formatINR(r.overLowest)}` : '-'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The quotes saved with a PO, side by side, with the reason when the cheapest was not taken (enhancement 6). */
export function POQuotesView({ po }: { po: Pick<PurchaseOrder, 'vendor_name' | 'grand_total' | 'quotes' | 'quote_choice_reason'> }) {
  const rows = poQuoteRows(po);
  if (rows.length === 0) return null;
  return (
    <div data-testid="po-quotes-view">
      <span className="text-slate-400 block text-xs font-bold mb-1">Quotes compared ({rows.length} parties)</span>
      <QuoteTable rows={rows} />
      {po.quote_choice_reason && (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          <span className="font-bold">Why this party: </span>
          {po.quote_choice_reason}
        </p>
      )}
    </div>
  );
}
