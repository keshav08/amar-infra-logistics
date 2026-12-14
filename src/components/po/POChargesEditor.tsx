'use client';

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { POCharge } from '@/types';
import { chargeTotal, type POTotals } from '@/lib/amounts';
import { CHARGE_GST_OPTIONS, otherChargeRow } from '@/lib/po-charges';
import { formatINR } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';

/** The PO form's dark cart, or the themed edit form. */
type Variant = 'cart' | 'form';

const STYLES: Record<Variant, { box: string; label: string; input: string; total: string; add: string; muted: string }> = {
  cart: {
    box: 'p-3 rounded-xl bg-slate-900 border border-slate-800',
    label: 'text-xs text-slate-500 block',
    input: 'w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100',
    total: 'text-slate-100',
    add: 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30',
    muted: 'text-slate-400',
  },
  form: {
    box: 'p-3 rounded-xl bg-surface-muted border border-line',
    label: 'block text-xs text-slate-500 dark:text-slate-400',
    input: 'w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900',
    total: 'text-slate-900 dark:text-slate-100',
    add: 'bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30',
    muted: 'text-slate-500 dark:text-slate-400',
  },
};

interface POChargesEditorProps {
  rows: POCharge[];
  onChange: (rows: POCharge[]) => void;
  /** The rows whose GST has been picked; the others show "Select GST" (client 11 Dec, item 6). */
  gstPicked: ReadonlySet<string>;
  onGstPicked: (id: string) => void;
  variant?: Variant;
}

/**
 * Freight and other charges under a PO's lines (Changes.pdf 2.6): one Freight row and any number of Other charges,
 * each with its amount, its GST and the total with GST. The other charge's name is typed, as "Packing".
 */
export function POChargesEditor({ rows, onChange, gstPicked, onGstPicked, variant = 'form' }: POChargesEditorProps) {
  const s = STYLES[variant];
  const update = (id: string, change: Partial<POCharge>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)));
  let otherNumber = 0;

  return (
    <div className="space-y-2" data-testid="po-charges">
      {rows.map((row) => {
        const isFreight = row.kind === 'freight';
        const label = isFreight ? 'Freight' : `Other charge ${++otherNumber}`;
        return (
          <div key={row.id} className={`${s.box} grid grid-cols-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_5.5rem_minmax(0,1fr)_auto] gap-2 items-end text-xs`}>
            <div className="col-span-2 sm:col-span-1">
              {isFreight ? (
                <>
                  <span className={s.label}>Charge</span>
                  <span className={`h-8 flex items-center font-bold ${s.total}`}>(+) Freight</span>
                </>
              ) : (
                <>
                  <label htmlFor={`charge-name-${row.id}`} className={s.label}>
                    {label}
                  </label>
                  <input
                    id={`charge-name-${row.id}`}
                    type="text"
                    value={row.name}
                    onChange={(e) => update(row.id, { name: e.target.value })}
                    placeholder="e.g. Packing"
                    className={`${s.input} font-semibold`}
                  />
                </>
              )}
            </div>
            <div>
              <label htmlFor={`charge-amount-${row.id}`} className={s.label}>
                Amount (₹)
              </label>
              <NumberField
                id={`charge-amount-${row.id}`}
                decimals={2}
                value={row.amount}
                onValueChange={(v) => update(row.id, { amount: v ?? 0 })}
                className={`${s.input} font-bold`}
              />
            </div>
            <div>
              <label htmlFor={`charge-gst-${row.id}`} className={s.label}>
                GST %
              </label>
              <select
                id={`charge-gst-${row.id}`}
                value={gstPicked.has(row.id) ? String(row.gst_percent) : ''}
                onChange={(e) => {
                  update(row.id, { gst_percent: parseFloat(e.target.value) || 0 });
                  onGstPicked(row.id);
                }}
                className={`${s.input} ${gstPicked.has(row.id) ? '' : 'text-slate-500'}`}
              >
                <option value="" disabled>
                  Select GST
                </option>
                {CHARGE_GST_OPTIONS.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}%
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className={s.label}>Total</span>
              <output htmlFor={`charge-amount-${row.id} charge-gst-${row.id}`} className={`h-8 flex items-center font-mono font-bold tabular-nums ${s.total}`} data-testid={`charge-total-${row.id}`}>
                {formatINR(chargeTotal(row))}
              </output>
            </div>
            <div className="flex items-end justify-end h-full">
              {!isFreight && (
                <button
                  type="button"
                  onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
                  aria-label={`Remove ${row.name.trim() || label.toLowerCase()}`}
                  className="h-8 w-8 flex items-center justify-center rounded text-slate-500 hover:text-rose-500"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => onChange([...rows, otherChargeRow(`charge-${Date.now()}`)])}
        className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 ${s.add}`}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Add other charge</span>
      </button>
    </div>
  );
}

/** The totals under the charges, in the order the PO prints them, the grand total last. */
export function POTotalsRows({
  totals,
  variant = 'form',
  grandTotalLabel = 'Grand Total',
  incomplete = false,
}: {
  totals: POTotals;
  variant?: Variant;
  grandTotalLabel?: string;
  /** A line still has no quantity or rate: the total is not worked out yet, not ₹0 (QA 1313). */
  incomplete?: boolean;
}) {
  const s = STYLES[variant];
  const rows: [string, number][] = [
    ['Items value', totals.base],
    ['GST on items', totals.tax],
    ['Freight', totals.freight],
    ['Other charges', totals.otherCharges],
    ['GST on charges', totals.chargesTax],
  ];
  return (
    <dl className="space-y-1.5 text-xs tabular-nums" data-testid="po-totals">
      {rows.map(([label, value]) => (
        <div key={label} className={`flex justify-between ${s.muted}`}>
          <dt>{label}</dt>
          <dd>{formatINR(value)}</dd>
        </div>
      ))}
      <div className={`flex justify-between font-extrabold text-sm pt-1 border-t ${variant === 'cart' ? 'border-slate-800 text-slate-100' : 'border-line text-slate-900 dark:text-slate-100'}`}>
        <dt>{grandTotalLabel}</dt>
        <dd className={variant === 'cart' ? 'text-amber-400' : 'text-teal-600 dark:text-teal-400'} data-testid="po-grand-total">
          {incomplete ? 'Not worked out yet' : formatINR(totals.grandTotal)}
        </dd>
      </div>
    </dl>
  );
}
