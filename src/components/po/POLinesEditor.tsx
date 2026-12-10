'use client';

import React, { useState } from 'react';
import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import type { ItemMaster, POLineItem, PurchaseOrder } from '@/types';
import { ADD_OPTION_VALUE } from '@/lib/party-add';
import { tidyUnit } from '@/lib/po-units';
import { pastRateFor } from '@/lib/past-rate';
import { calculateRateVariance, formatDate, formatINR } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';

const GST_OPTIONS = [0, 5, 12, 18, 28];

interface POLinesEditorProps {
  /** Unique per PO on the screen, for the suggestion list's id. */
  listId: string;
  lines: POLineItem[];
  onChange: (index: number, field: keyof POLineItem, value: unknown) => void;
  onRemove: (index: number) => void;
  units: string[];
  suggestions: string[];
  vendorId: string;
  allPOs: PurchaseOrder[];
  itemsMaster: ItemMaster[];
  addLineLabel: string;
  onAdd: () => void;
  rateLabel: string;
  gstLabel: string;
}

/**
 * A PO's lines (Changes.pdf 2.4, 2.5). Every box starts empty, with grey hints only. The name is typed freely and the
 * chosen material's items are suggested as it is typed. The unit is picked from the units already used, A to Z, with
 * "+ Add unit" first. A line ends at GST: freight and other charges go under the lines.
 */
export function POLinesEditor({
  listId,
  lines,
  onChange,
  onRemove,
  units,
  suggestions,
  vendorId,
  allPOs,
  itemsMaster,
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
      <datalist id={listId}>
        {suggestions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {lines.map((item, idx) => {
        // What this vendor last charged for this item: a hint only, never filled in
        const pastRate = pastRateFor(allPOs, vendorId, item.item_name);
        const unitChoices = item.unit && !units.some((u) => u.toLowerCase() === item.unit.toLowerCase()) ? [item.unit, ...units] : units;
        return (
          <div key={item.id} className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2" data-testid="po-line">
            <div className="flex items-center justify-between gap-2">
              <div className="flex-1">
                <input
                  type="text"
                  value={item.item_name}
                  onChange={(e) => onChange(idx, 'item_name', e.target.value)}
                  list={listId}
                  autoComplete="off"
                  placeholder="Type item name"
                  aria-label={`Line ${idx + 1} item name`}
                  className="w-full h-8 bg-transparent font-bold text-slate-100 border-b border-slate-700 focus:outline-none focus:border-amber-500 text-xs placeholder:text-slate-500 placeholder:font-normal"
                  required
                />
              </div>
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
                  placeholder="0.000"
                  className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100 font-bold"
                  required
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
                  required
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
                  placeholder="0.00"
                  className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-amber-400 font-bold"
                  required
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
                  value={item.gst_percent}
                  onChange={(e) => onChange(idx, 'gst_percent', parseFloat(e.target.value) || 0)}
                  aria-label={`Line ${idx + 1} GST`}
                  className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100"
                >
                  {GST_OPTIONS.map((rate) => (
                    <option key={rate} value={rate}>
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
