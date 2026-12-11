'use client';

import React, { useId, useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import type { ItemMaster, POLineItem, PurchaseOrder } from '@/types';
import { ADD_OPTION_VALUE } from '@/lib/party-add';
import { itemSuggestionsFor, tidyUnit } from '@/lib/po-units';
import { pastRateFor } from '@/lib/past-rate';
import { calculateRateVariance, formatDate, formatINR } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';

const GST_OPTIONS = [0, 5, 12, 18, 28];

/**
 * The item-name box with its own suggestion list (client 11 Dec, item 6). The list opens under the box, full width,
 * and takes its place in the line so the quantity, unit and rate move down instead of being covered. It closes when
 * an item is picked, on Escape, or when the box loses focus. Picking fills the name only, never the rate.
 */
function ItemNameBox({ index, value, names, onChange }: { index: number; value: string; names: string[]; onChange: (value: string) => void }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const options = open ? itemSuggestionsFor(value, names) : [];
  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
    setActiveIndex(-1);
  };
  return (
    <div className="flex-1 min-w-0">
      <input
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
          } else if (e.key === 'ArrowDown' && options.length > 0) {
            e.preventDefault();
            setActiveIndex((i) => (i + 1) % options.length);
          } else if (e.key === 'ArrowUp' && options.length > 0) {
            e.preventDefault();
            setActiveIndex((i) => (i <= 0 ? options.length - 1 : i - 1));
          } else if (e.key === 'Enter' && activeIndex >= 0 && options[activeIndex]) {
            e.preventDefault();
            pick(options[activeIndex]);
          }
        }}
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        placeholder="Type item name"
        aria-label={`Line ${index + 1} item name`}
        className="w-full h-8 bg-transparent font-bold text-slate-100 border-b border-slate-700 focus:outline-none focus:border-amber-500 text-xs placeholder:text-slate-500"
      />
      {options.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`Items for line ${index + 1}`}
          data-testid="po-item-suggestions"
          className="mt-1 w-full max-h-48 overflow-y-auto rounded-lg border border-slate-700 bg-slate-950 py-1 shadow-lg"
        >
          {options.map((name, i) => (
            <li
              key={name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIndex}
              // Keeps the focus in the box, so picking is not lost to its blur
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(name)}
              className={`px-2.5 py-2 text-xs cursor-pointer text-slate-100 ${i === activeIndex ? 'bg-amber-500/20' : 'hover:bg-slate-800'}`}
            >
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface POLinesEditorProps {
  lines: POLineItem[];
  onChange: (index: number, field: keyof POLineItem, value: unknown) => void;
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
}

/**
 * A PO's lines (Changes.pdf 2.4, 2.5). Every box starts empty, with grey hints only, and GST starts as "Select GST".
 * The name is typed freely and the chosen material's items are suggested under it as it is typed. The unit is picked
 * from the units already used, A to Z, with "+ Add unit" first. A line ends at GST: freight and other charges go under
 * the lines. An empty box is refused by the form with the line named, not by the browser.
 */
export function POLinesEditor({
  lines,
  onChange,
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
}: POLinesEditorProps) {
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
        return (
          <div key={item.id} className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2" data-testid="po-line">
            <div className="flex items-start justify-between gap-2">
              <ItemNameBox index={idx} value={item.item_name} names={suggestions} onChange={(value) => onChange(idx, 'item_name', value)} />
              {lines.length > 1 && (
                <button type="button" onClick={() => onRemove(idx)} aria-label={`Remove line ${idx + 1}`} className="text-slate-500 hover:text-rose-400 p-1">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div>
                <label className="text-xs text-slate-500 block">Quantity</label>
                <NumberField
                  decimals={3}
                  value={item.quantity}
                  onValueChange={(v) => onChange(idx, 'quantity', v ?? 0)}
                  aria-label={`Line ${idx + 1} quantity`}
                  placeholder="Enter qty"
                  className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100 font-bold"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500 block">Unit</label>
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
                  aria-label={`Line ${idx + 1} unit`}
                  className={`w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 ${item.unit ? 'text-slate-100' : 'text-slate-500'}`}
                >
                  <option value="" disabled>
                    Unit
                  </option>
                  <option value={ADD_OPTION_VALUE} className="font-bold text-amber-500">
                    + Add unit
                  </option>
                  {unitChoices.map((unit) => (
                    <option key={unit} value={unit} className="text-slate-100">
                      {unit}
                    </option>
                  ))}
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
                      aria-label={`Line ${idx + 1} new unit`}
                      autoFocus
                      className="min-w-0 flex-1 h-7 rounded bg-slate-950 border border-amber-500/50 px-2 text-slate-100"
                    />
                    <button type="button" onClick={() => saveUnit(idx)} className="px-2 h-7 rounded bg-amber-500 text-slate-950 font-bold">
                      Add
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="text-xs text-slate-500 block">{rateLabel}</label>
                <NumberField
                  decimals={2}
                  value={item.rate}
                  onValueChange={(v) => onChange(idx, 'rate', v ?? 0)}
                  aria-label={`Line ${idx + 1} rate`}
                  placeholder="Enter rate"
                  className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-amber-400 font-bold"
                />
                {pastRate && (
                  <p className="mt-0.5 text-xs text-slate-400" data-testid="past-rate">
                    Last {formatINR(pastRate.rate)}/{pastRate.unit || 'unit'} on {formatDate(pastRate.date)}
                  </p>
                )}
              </div>
              <div>
                <label className="text-xs text-slate-500 block">{gstLabel}</label>
                <select
                  value={gstPicked.has(item.id) ? String(item.gst_percent) : ''}
                  onChange={(e) => onChange(idx, 'gst_percent', parseFloat(e.target.value) || 0)}
                  aria-label={`Line ${idx + 1} GST`}
                  className={`w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 ${gstPicked.has(item.id) ? 'text-slate-100' : 'text-slate-500'}`}
                >
                  <option value="" disabled>
                    Select GST
                  </option>
                  {GST_OPTIONS.map((rate) => (
                    <option key={rate} value={rate} className="text-slate-100">
                      {rate}%
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {(() => {
              const name = item.item_name.toLowerCase();
              const matchedMaster = name
                ? itemsMaster.find((m) => name.includes(m.name.toLowerCase()) || name.includes(m.category.toLowerCase()))
                : undefined;
              const baseline = matchedMaster?.typical_rate || pastRate?.rate || 0;
              const variance = calculateRateVariance(item.rate, baseline, 10);
              if (!variance.isHighVariance) return null;
              return (
                <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-1.5 font-semibold">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    Rate Variance Alert: Quoted rate {formatINR(item.rate)} is +{variance.variancePct}% above typical baseline ({formatINR(baseline)}).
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
        className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>{addLineLabel}</span>
      </button>
    </div>
  );
}
