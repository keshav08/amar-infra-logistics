'use client';

import { stepIndex } from '@/lib/keyboard-entry';
import React from 'react';
import { Search } from 'lucide-react';
import type { VendorMaster } from '@/types';
import { ADD_OPTION_VALUE } from '@/lib/party-add';
import { sortAZ } from '@/lib/sort-az';
import { validateIndianGSTIN } from '@/lib/utils';

/**
 * Material first, then the party (Changes.pdf 2.2, 2.3). The material lists the purchase person's item heads and
 * their Miscellaneous. The party list holds that person's parties, A to Z, with "+ Add" first; the Director can
 * also show every party.
 */
export function POMaterialPick({
  value,
  choices,
  onChange,
  hint,
}: {
  value: string;
  choices: { value: string; label: string }[];
  onChange: (material: string) => void;
  hint: string;
}) {
  return (
    <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
      <label htmlFor="po-material" className="font-bold text-amber-400 block text-xs">
        2. Material *
      </label>
      <select
        id="po-material"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="po-material-select"
        className={`w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 font-semibold ${value ? 'text-slate-100' : 'text-slate-500'}`}
        required
      >
        <option value="" disabled>
          Select material
        </option>
        {choices.map((c) => (
          <option key={c.value} value={c.value} className="text-slate-100">
            {c.label}
          </option>
        ))}
      </select>
      <p className="text-xs text-slate-400">{hint}</p>
    </div>
  );
}

export function POPartyPick({
  vendorId,
  onPick,
  onAdd,
  mayAdd,
  addLabel,
  partyLabel,
  shown,
  ownList,
  search,
  onSearch,
  toggleLabel,
  onToggle,
  selected,
  heading,
}: {
  vendorId: string;
  onPick: (vendorId: string) => void;
  onAdd: () => void;
  mayAdd: boolean;
  addLabel: string;
  partyLabel: string;
  shown: VendorMaster[];
  /** The list is the person's own parties, so the owner beside each name is left out. */
  ownList: boolean;
  search: string;
  onSearch: (q: string) => void;
  toggleLabel?: string;
  onToggle?: () => void;
  selected?: VendorMaster;
  /** Another heading than the site PO form's own, in the plain style of the form that gives it. */
  heading?: string;
}) {
  // The party picked stays in the list while a search hides it, so the box always shows it
  const listed = sortAZ(selected && !shown.some((v) => v.id === selected.id) ? [selected, ...shown] : shown, (v) => v.name);
  return (
    <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`font-bold ${heading ? 'text-slate-100 text-sm' : 'text-amber-400 text-xs'}`}>{heading ?? '3. Supplier / Vendor Party *'}</span>
        {toggleLabel && onToggle && (
          <button
            type="button"
            onClick={onToggle}
            className="text-xs font-bold px-2 py-0.5 rounded-full border border-teal-500/30 bg-teal-500/10 text-teal-400 hover:bg-teal-500/20 transition-colors"
          >
            {toggleLabel}
          </button>
        )}
      </div>
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          // Down and Up pick the next or previous party in the list below; Enter stays (client 15 Dec, item 6)
          onKeyDown={(e) => {
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && listed.length > 0) {
              e.preventDefault();
              const at = listed.findIndex((v) => v.id === vendorId);
              onPick(listed[stepIndex(at, listed.length, e.key === 'ArrowDown' ? 1 : -1)].id);
            } else if (e.key === 'Enter') {
              e.preventDefault();
            }
          }}
          placeholder="Search parties by name"
          aria-label="Search parties"
          className="w-full h-9 pl-8 pr-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-500"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-slate-400 mb-1">
            {partyLabel} * ({shown.length} shown)
          </label>
          <select
            value={vendorId}
            onChange={(e) => (e.target.value === ADD_OPTION_VALUE ? onAdd() : onPick(e.target.value))}
            data-testid="po-vendor-select"
            className={`w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 font-semibold ${vendorId ? 'text-slate-100' : 'text-slate-500'}`}
          >
            {!vendorId && (
              <option value="" disabled>
                Select party…
              </option>
            )}
            {mayAdd && (
              <option value={ADD_OPTION_VALUE} className="font-bold text-amber-500">
                {addLabel}
              </option>
            )}
            {listed.map((v) => (
              <option key={v.id} value={v.id} className="text-slate-100">
                {v.name}
                {!ownList && v.assigned_owner && v.assigned_owner !== 'General' ? ` (${v.assigned_owner})` : ''}
              </option>
            ))}
          </select>
          {selected?.assigned_owner && selected.assigned_owner !== 'General' && (
            <span className="inline-block mt-1.5 text-xs font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
              Owner: {selected.assigned_owner}
            </span>
          )}
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-slate-400">GSTIN & Contact</label>
            {selected?.gstin && (
              <span
                className={`text-xs font-mono font-bold px-1.5 py-0.5 rounded ${
                  validateIndianGSTIN(selected.gstin) ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'
                }`}
              >
                {validateIndianGSTIN(selected.gstin) ? 'Valid 15-Digit GSTIN ✓' : 'Check GSTIN Format'}
              </span>
            )}
          </div>
          <input
            type="text"
            disabled
            value={selected ? [selected.gstin, selected.phone].filter(Boolean).join(' • ') : ''}
            aria-label="Party GSTIN and phone"
            className="w-full h-10 rounded-xl bg-slate-900/60 border border-slate-800 px-3 text-slate-400"
          />
        </div>
      </div>
    </div>
  );
}
