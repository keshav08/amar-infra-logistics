'use client';

import React, { useState } from 'react';
import { SuggestBox } from '@/components/common/SuggestBox';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import type { ItemMaster, POLineItem, PurchaseOrder } from '@/types';
import { ADD_OPTION_VALUE } from '@/lib/party-add';
import { itemSuggestionsFor, tidyUnit } from '@/lib/po-units';
import { RATE_DECIMALS, lineAmount, lineTax, sumMoney } from '@/lib/amounts';
import { rateIncludesGst, typedRate } from '@/lib/po-lines';
import { pastRateFor } from '@/lib/past-rate';
import type { LineField } from '@/lib/po-drafts';
import { calculateRateVariance, formatDate, formatINR, formatRate } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';

/** The GST rates a line can carry. */
export const GST_OPTIONS = [0, 5, 12, 18, 28];

/** A box that is missing, after a refused submit (client 15 Dec, item 8). */
const INVALID = '!border-rose-500 ring-2 ring-rose-500/60';
const LINE_FIELD_LABEL: Record<LineField, string> = { name: 'item name', qty: 'quantity', unit: 'unit', rate: 'rate', gst: 'GST' };

/** The PO form's dark cart, or the themed Edit PO form (client 11 Dec, item 12b): the same boxes, styled for each. */
type Variant = 'cart' | 'form';

interface LineStyles {
  box: string;
  name: string;
  list: string;
  option: string;
  optionActive: string;
  optionIdle: string;
  remove: string;
  label: string;
  input: string;
  value: string;
  empty: string;
  rate: string;
  choice: string;
  newUnit: string;
  newUnitAdd: string;
  hint: string;
  gstMode: string;
  gstModeOn: string;
  gstModeOff: string;
  variance: string;
  varianceIcon: string;
  add: string;
}

const STYLES: Record<Variant, LineStyles> = {
  cart: {
    box: 'p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2',
    name: 'w-full h-8 bg-transparent font-bold text-slate-100 border-b border-slate-700 focus:outline-none focus:border-amber-500 text-xs placeholder:text-slate-500',
    list: 'mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-slate-700 bg-slate-950 py-1 shadow-lg',
    option: 'px-2.5 py-2 text-xs cursor-pointer text-slate-100',
    optionActive: 'bg-amber-500/20',
    optionIdle: 'hover:bg-slate-800',
    remove: 'text-slate-500 hover:text-rose-400 p-1',
    label: 'text-xs text-slate-500 block',
    input: 'w-full h-8 rounded bg-slate-950 border border-slate-800 px-2',
    value: 'text-slate-100',
    empty: 'text-slate-500',
    rate: 'text-amber-400',
    choice: 'text-slate-100',
    newUnit: 'min-w-0 flex-1 h-7 rounded bg-slate-950 border border-amber-500/50 px-2 text-slate-100',
    newUnitAdd: 'px-2 h-7 rounded bg-amber-500 text-slate-950 font-bold',
    hint: 'mt-0.5 text-xs text-slate-400',
    gstMode: 'inline-flex p-0.5 rounded-lg bg-slate-950 border border-slate-800',
    gstModeOn: 'bg-amber-500 text-slate-950',
    gstModeOff: 'text-slate-400 hover:text-slate-100',
    variance: 'p-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-1.5 font-semibold',
    varianceIcon: 'w-3.5 h-3.5 text-amber-400 shrink-0',
    add: 'px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1',
  },
  form: {
    box: 'p-3 rounded-xl bg-surface-muted border border-line space-y-2',
    name: 'w-full h-8 bg-transparent font-bold text-slate-900 dark:text-slate-100 border-b border-slate-300 dark:border-slate-700 focus:outline-none focus:border-teal-500 text-xs',
    list: 'mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 shadow-lg',
    option: 'px-2.5 py-2 text-xs cursor-pointer text-slate-900 dark:text-slate-100',
    optionActive: 'bg-teal-500/15',
    optionIdle: 'hover:bg-slate-100 dark:hover:bg-slate-800',
    remove: 'text-slate-400 hover:text-rose-500 p-2 -m-1',
    label: 'block text-xs text-slate-500 dark:text-slate-400',
    input: 'w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900',
    value: 'text-slate-900 dark:text-slate-100',
    empty: 'text-slate-400',
    rate: 'text-slate-900 dark:text-slate-100',
    choice: '',
    newUnit: 'min-w-0 flex-1 h-7 rounded border border-teal-500/50 bg-white dark:bg-slate-900 px-2 text-slate-900 dark:text-slate-100',
    newUnitAdd: 'px-2 h-7 rounded bg-teal-600 hover:bg-teal-500 text-white font-bold',
    hint: 'mt-0.5 text-xs text-slate-500 dark:text-slate-400',
    gstMode: 'inline-flex p-0.5 rounded-lg bg-white dark:bg-slate-950 border border-line',
    gstModeOn: 'bg-teal-600 text-white',
    gstModeOff: 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100',
    variance: 'p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5 font-semibold',
    varianceIcon: 'w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0',
    add: 'px-2.5 py-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-xs font-bold flex items-center gap-1',
  },
};

/**
 * "Excl. GST / Incl. GST" under a line's rate: a shop often quotes the rate with GST in it, and the rate before GST is
 * worked back from it (Karan, 23 Dec). Used on new lines and on the lines already on a PO in Edit PO.
 */
export function GstInRateChoice({ line, label, variant, onChange }: { line: POLineItem; label: string; variant: Variant; onChange: (included: boolean) => void }) {
  const s = STYLES[variant];
  const included = rateIncludesGst(line);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div role="radiogroup" aria-label={`${label}: GST in the rate`} className={s.gstMode}>
        {([[false, 'Excl. GST'], [true, 'Incl. GST']] as const).map(([value, text]) => (
          <button
            key={text}
            type="button"
            role="radio"
            aria-checked={included === value}
            onClick={() => {
              if (included !== value) onChange(value);
            }}
            className={`px-2.5 h-7 rounded-md text-xs font-bold ${included === value ? s.gstModeOn : s.gstModeOff}`}
          >
            {text}
          </button>
        ))}
      </div>
      {included && (
        <p className={s.hint} data-testid="po-line-back-rate">
          {line.gst_percent > 0 && line.rate > 0
            ? `${formatRate(line.rate)} + ${line.gst_percent}% GST${
                line.quantity > 0
                  ? `. Line total ${formatINR(sumMoney([lineAmount(line.quantity, line.rate), lineTax(line.quantity, line.rate, line.gst_percent)]))}`
                  : ''
              }`
            : 'Select the GST % that is in the rate'}
        </p>
      )}
    </div>
  );
}

/**
 * The item-name box with its own suggestion list (client 11 Dec, item 6): the shared SuggestBox, which Issue from
 * stock's rows use too (15 Dec, item 7). Picking fills the name only, never the rate. The list stays shut until
 * something is typed: people type the name (Karan, 11 Dec), with help while typing (8 Dec).
 */
function ItemNameBox({
  index,
  value,
  names,
  onChange,
  styles,
  invalid = false,
}: {
  index: number;
  value: string;
  names: string[];
  onChange: (value: string) => void;
  styles: LineStyles;
  invalid?: boolean;
}) {
  return (
    <SuggestBox
      value={value}
      onType={onChange}
      options={value.trim() ? itemSuggestionsFor(value, names).map((name) => ({ key: name, label: name })) : []}
      openOnFocus={false}
      onPick={(option) => onChange(option.key)}
      ariaLabel={`Line ${index + 1} item name`}
      listLabel={`Items for line ${index + 1}`}
      placeholder="Type item name"
      listTestId="po-item-suggestions"
      invalid={invalid}
      styles={{ input: styles.name, list: styles.list, option: styles.option, optionActive: styles.optionActive, optionIdle: styles.optionIdle }}
      inputClassName={invalid ? INVALID : ''}
    />
  );
}

interface POLinesEditorProps {
  lines: POLineItem[];
  onChange: (index: number, field: keyof POLineItem, value: unknown) => void;
  /** Says whether the rate typed on a line has GST in it (Karan, 23 Dec). */
  onGstInRate: (index: number, included: boolean) => void;
  onRemove: (index: number) => void;
  units: string[];
  suggestions: string[];
  vendorId: string;
  allPOs: PurchaseOrder[];
  itemsMaster: ItemMaster[];
  /** The lines whose GST has been picked; the others show "Select GST" (client 11 Dec, item 6). */
  gstPicked: ReadonlySet<string>;
  addLineLabel: string;
  onAdd: () => void;
  rateLabel: string;
  gstLabel: string;
  variant?: Variant;
  /** The number of the first line shown, when these lines follow others (Edit PO's added lines). */
  firstLineNumber?: number;
  /** The fewest lines kept: a new PO keeps one, Edit PO's added lines can all be taken off. */
  minLines?: number;
  /** After a refused submit: the boxes missing on each line (by index), shown red (client 15 Dec, item 8). */
  lineProblems?: Map<number, LineField[]>;
}

/**
 * A PO's lines (Changes.pdf 2.4, 2.5). Every box starts empty, with grey hints only, and GST starts as "Select GST".
 * The name is typed freely and the chosen material's items are suggested under it as it is typed. The unit is picked
 * from the units already used, A to Z, with "+ Add unit" last. A line ends at GST: freight and other charges go under
 * the lines. An empty box is refused by the form with the line named, not by the browser.
 */
export function POLinesEditor({
  lines,
  onChange,
  onGstInRate,
  onRemove,
  units,
  suggestions,
  vendorId,
  allPOs,
  itemsMaster,
  gstPicked,
  addLineLabel,
  onAdd,
  rateLabel,
  gstLabel,
  variant = 'cart',
  firstLineNumber = 1,
  minLines = 1,
  lineProblems,
}: POLinesEditorProps) {
  const s = STYLES[variant];
  const lineNo = (idx: number) => firstLineNumber + idx;
  // The line whose "+ Add unit" box is open, and what is typed in it
  const [addingUnitFor, setAddingUnitFor] = useState<string | null>(null);
  const [newUnit, setNewUnit] = useState('');

  const saveUnit = (index: number) => {
    const unit = tidyUnit(newUnit, units);
    if (!unit) return;
    onChange(index, 'unit', unit);
    setAddingUnitFor(null);
    setNewUnit('');
  };

  return (
    <div className="space-y-2.5">
      {lines.map((item, idx) => {
        // What this vendor last charged for this item: a hint only, never filled in
        const pastRate = pastRateFor(allPOs, vendorId, item.item_name);
        const unitChoices = item.unit && !units.some((u) => u.toLowerCase() === item.unit.toLowerCase()) ? [item.unit, ...units] : units;
        const missing = lineProblems?.get(idx) ?? [];
        const bad = (f: LineField) => (missing.includes(f) ? INVALID : '');
        return (
          <div key={item.id} className={`${s.box} ${missing.length > 0 ? '!border-rose-500' : ''}`} data-testid="po-line" data-po-invalid={missing.length > 0 || undefined}>
            <div className="flex items-start justify-between gap-2">
              <ItemNameBox index={lineNo(idx) - 1} value={item.item_name} names={suggestions} onChange={(value) => onChange(idx, 'item_name', value)} styles={s} invalid={missing.includes('name')} />
              {lines.length > minLines && (
                <button type="button" onClick={() => onRemove(idx)} aria-label={`Remove line ${lineNo(idx)}`} className={s.remove}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* The vehicle a T.D requirement line is for, kept on the PO line (client 15 Dec, item 3) */}
            {item.for_vehicle_number && (
              <p className="text-xs font-semibold text-teal-600 dark:text-teal-400" data-testid="po-line-vehicle">
                For vehicle <span className="font-mono">{item.for_vehicle_number}</span>
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div>
                <label className={s.label}>Quantity</label>
                <NumberField
                  decimals={3}
                  value={item.quantity}
                  onValueChange={(v) => onChange(idx, 'quantity', v ?? 0)}
                  aria-label={`Line ${lineNo(idx)} quantity`}
                  aria-invalid={missing.includes('qty') || undefined}
                  placeholder="Enter qty"
                  className={`${s.input} ${s.value} font-bold ${bad('qty')}`}
                />
              </div>
              <div>
                <label className={s.label}>Unit</label>
                <select
                  value={item.unit}
                  onChange={(e) => {
                    if (e.target.value === ADD_OPTION_VALUE) {
                      setAddingUnitFor(item.id);
                      setNewUnit('');
                    } else {
                      onChange(idx, 'unit', e.target.value);
                    }
                  }}
                  aria-label={`Line ${lineNo(idx)} unit`}
                  aria-invalid={missing.includes('unit') || undefined}
                  className={`${s.input} ${item.unit ? s.value : s.empty} ${bad('unit')}`}
                >
                  <option value="" disabled>
                    Unit
                  </option>
                  {unitChoices.map((unit) => (
                    <option key={unit} value={unit} className={s.choice}>
                      {unit}
                    </option>
                  ))}
                  {/* Last, so Down from an empty box lands on a unit, not on adding one (Karan, 21 Dec) */}
                  <option value={ADD_OPTION_VALUE} className="font-bold text-amber-500">
                    + Add unit
                  </option>
                </select>
                {addingUnitFor === item.id && (
                  <div className="mt-1 flex gap-1">
                    <input
                      type="text"
                      value={newUnit}
                      onChange={(e) => setNewUnit(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          saveUnit(idx);
                        }
                      }}
                      placeholder="New unit"
                      aria-label={`Line ${lineNo(idx)} new unit`}
                      autoFocus
                      className={s.newUnit}
                    />
                    <button type="button" onClick={() => saveUnit(idx)} className={s.newUnitAdd}>
                      Add
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className={s.label}>{rateLabel}</label>
                <NumberField
                  decimals={RATE_DECIMALS}
                  value={typedRate(item)}
                  onValueChange={(v) => onChange(idx, 'rate', v ?? 0)}
                  aria-label={`Line ${lineNo(idx)} rate`}
                  aria-invalid={missing.includes('rate') || undefined}
                  placeholder="Enter rate"
                  className={`${s.input} ${s.rate} font-bold ${bad('rate')}`}
                />
                {pastRate && (
                  <p className={s.hint} data-testid="past-rate">
                    Last {formatRate(pastRate.rate)}{rateIncludesGst(item) ? ' + GST' : ''}/{pastRate.unit || 'unit'} on {formatDate(pastRate.date)}
                  </p>
                )}
              </div>
              <div>
                <label className={s.label}>{gstLabel}</label>
                <select
                  value={gstPicked.has(item.id) ? String(item.gst_percent) : ''}
                  onChange={(e) => onChange(idx, 'gst_percent', parseFloat(e.target.value) || 0)}
                  aria-label={`Line ${lineNo(idx)} GST`}
                  aria-invalid={missing.includes('gst') || undefined}
                  className={`${s.input} ${gstPicked.has(item.id) ? s.value : s.empty} ${bad('gst')}`}
                >
                  <option value="" disabled>
                    Select GST
                  </option>
                  {GST_OPTIONS.map((rate) => (
                    <option key={rate} value={rate} className={s.choice}>
                      {rate}%
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <GstInRateChoice line={item} label={`Line ${lineNo(idx)}`} variant={variant} onChange={(included) => onGstInRate(idx, included)} />
            {missing.length > 0 && (
              <p role="alert" className="text-xs font-bold text-rose-500" data-testid="po-line-missing">
                Line {lineNo(idx)}: enter the {missing.map((f) => LINE_FIELD_LABEL[f]).join(', ')}.
              </p>
            )}
            {(() => {
              const name = item.item_name.toLowerCase();
              const matchedMaster = name
                ? itemsMaster.find((m) => name.includes(m.name.toLowerCase()) || name.includes(m.category.toLowerCase()))
                : undefined;
              const baseline = matchedMaster?.typical_rate || pastRate?.rate || 0;
              const variance = calculateRateVariance(item.rate, baseline, 10);
              if (!variance.isHighVariance) return null;
              return (
                <div className={s.variance}>
                  <AlertCircle className={s.varianceIcon} />
                  <span>
                    Rate Variance Alert: Quoted rate {formatRate(item.rate)} is +{variance.variancePct}% above typical baseline ({formatRate(baseline)}).
                  </span>
                </div>
              );
            })()}
          </div>
        );
      })}
      <button
        type="button"
        onClick={onAdd}
        className={s.add}
      >
        <Plus className="w-3.5 h-3.5" />
        <span>{addLineLabel}</span>
      </button>
    </div>
  );
}
