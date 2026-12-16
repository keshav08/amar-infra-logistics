'use client';

import React, { useMemo, useState } from 'react';
import { Plus, Truck, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { fleetChoices, normalizeFleetNumber } from '@/lib/fleet';

interface FleetPickerProps {
  /** Comma-separated or single vehicle number value (backward compatible with vehicle_number). */
  value: string;
  onChange: (value: string) => void;
  /** When true, supports picking multiple fleet vehicles (chips) in addition to single vehicle. */
  multiple?: boolean;
  label?: string;
  placeholder?: string;
  inputClassName?: string;
  required?: boolean;
}

/**
 * Searchable Fleet Vehicle picker (Dec 15): pulls from the Director's Fleet master list + known vehicles A–Z,
 * allows typing a new vehicle number, and supports Single or Multiple fleet selection.
 */
export function FleetPicker({
  value,
  onChange,
  multiple = false,
  label = 'Vehicle / Fleet number',
  placeholder = 'Search or type vehicle no. (e.g. CG07LY4441)',
  inputClassName = 'w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs uppercase font-mono',
  required = false,
}: FleetPickerProps) {
  const [query, setQuery] = useState(multiple ? '' : value);
  const [open, setOpen] = useState(false);

  const selectedList = useMemo(
    () =>
      value
        .split(',')
        .map((v) => normalizeFleetNumber(v))
        .filter(Boolean),
    [value]
  );

  const allFleet = useMemo(
    () =>
      fleetChoices({
        master: dbStore.getAppSettings().fleet_vehicles,
        dieselLogs: dbStore.getDieselLogs(),
        pos: dbStore.getPOs(),
        challans: dbStore.getChallans(),
      }),
    []
  );

  const activeQuery = multiple ? query : value;
  const filtered = useMemo(() => {
    const q = normalizeFleetNumber(activeQuery);
    return allFleet
      .filter((f) => !multiple || !selectedList.includes(f.vehicle_number))
      .filter((f) => !q || f.vehicle_number.includes(q) || (f.label ?? '').toUpperCase().includes(q))
      .slice(0, 30);
  }, [allFleet, activeQuery, multiple, selectedList]);

  const addMulti = (num: string) => {
    const clean = normalizeFleetNumber(num);
    if (!clean) return;
    if (!selectedList.includes(clean)) {
      onChange([...selectedList, clean].join(', '));
    }
    setQuery('');
    setOpen(false);
  };

  const removeMulti = (num: string) => {
    onChange(selectedList.filter((v) => v !== num).join(', '));
  };

  return (
    <div className="relative space-y-1">
      {label && (
        <span className="block font-bold">
          {label}
          {required ? ' *' : ''}
        </span>
      )}
      {multiple && selectedList.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selectedList.map((num) => (
            <span
              key={num}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-500/15 border border-teal-500/30 text-teal-800 dark:text-teal-200 font-mono text-xs font-bold"
            >
              <Truck className="w-3 h-3" aria-hidden="true" />
              {num}
              <button type="button" onClick={() => removeMulti(num)} aria-label={`Remove ${num}`} className="hover:text-rose-500">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-1.5">
        <input
          type="text"
          value={multiple ? query : value}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={(e) => {
            const v = e.target.value.toUpperCase();
            if (multiple) {
              setQuery(v);
            } else {
              onChange(v);
            }
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && multiple && query.trim()) {
              e.preventDefault();
              addMulti(query);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          className={inputClassName}
        />
        {multiple && query.trim() && (
          <button
            type="button"
            onClick={() => addMulti(query)}
            className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1 shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        )}
      </div>
      {open && filtered.length > 0 && (
        <ul className="absolute z-50 left-0 right-0 mt-1 max-h-44 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (multiple) {
                    addMulti(f.vehicle_number);
                  } else {
                    onChange(f.vehicle_number);
                    setOpen(false);
                  }
                }}
                className="w-full px-3 py-2 text-left text-xs flex items-center justify-between hover:bg-teal-500/10"
              >
                <span className="font-mono font-bold">{f.vehicle_number}</span>
                {f.label && <span className="text-slate-500 dark:text-slate-400 truncate ml-2">{f.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
