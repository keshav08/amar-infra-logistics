'use client';

import React, { useState } from 'react';
import { Boxes, Plus, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { SHEET_HEADS, headsToSave, itemHeadsOf, miscellaneousOf } from '@/lib/item-heads';
import { materialTypeFor } from '@/lib/material-types';
import { sortAZ } from '@/lib/sort-az';
import type { UserProfile } from '@/types';

/**
 * The Director sets a purchase person's item heads (Changes.pdf point 7): what the PO form offers for them as the
 * material, before their own Miscellaneous. Ticked from the client's 16 material types, or typed.
 */
export function ItemHeadsDialog({
  person,
  actor,
  onClose,
  onDone,
}: {
  person: UserProfile;
  actor: Pick<UserProfile, 'id' | 'name' | 'role'>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [heads, setHeads] = useState<string[]>(() => itemHeadsOf(person));
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const fromSheet = !(person.assigned_materials && person.assigned_materials.length > 0);
  const title = `Item heads of ${person.name}`;
  const has = (value: string) => heads.some((h) => (materialTypeFor(h)?.category ?? h).toLowerCase() === value.toLowerCase());
  const typedHeads = sortAZ(
    heads.filter((h) => !materialTypeFor(h)),
    (h) => h
  );

  const toggle = (value: string) => setHeads((prev) => (has(value) ? prev.filter((h) => (materialTypeFor(h)?.category ?? h) !== value) : [...prev, value]));
  const addTyped = () => {
    const head = typed.replace(/\s+/g, ' ').trim();
    if (!head) return;
    setHeads((prev) => headsToSave([...prev, head]));
    setTyped('');
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      dbStore.setItemHeads(person.id, heads, actor);
      onDone(`Saved the item heads of ${person.name}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the item heads.');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        data-testid="item-heads-dialog"
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Boxes className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          The PO form offers these as the material for {person.name}&apos;s requirements, then {miscellaneousOf(person.name)}, which
          everyone has.{fromSheet ? " Until you save, they are the ones the client's sheet gives." : ''}
        </p>
        <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
          <legend className="sr-only">Material types</legend>
          {SHEET_HEADS.map((h) => (
            <label key={h.value} className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
              <input type="checkbox" checked={has(h.value)} onChange={() => toggle(h.value)} className="w-4 h-4 accent-teal-600" />
              <span>{h.label}</span>
            </label>
          ))}
        </fieldset>
        {typedHeads.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Heads typed in">
            {typedHeads.map((h) => (
              <li key={h} className="flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-teal-500/10 border border-teal-500/30 font-semibold">
                {h}
                <button type="button" onClick={() => setHeads((prev) => prev.filter((x) => x !== h))} aria-label={`Remove ${h}`} className="p-0.5 rounded-full hover:bg-teal-500/20">
                  <X className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <label htmlFor="item-head-typed" className="sr-only">
            Another item head
          </label>
          <input
            id="item-head-typed"
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTyped();
              }
            }}
            placeholder="Another head, e.g. Electrical items"
            className="flex-1 h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
          <button type="button" onClick={addTyped} className="px-3 h-9 rounded-xl bg-teal-500/10 border border-teal-500/30 text-teal-700 dark:text-teal-300 text-xs font-bold flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add
          </button>
        </div>
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          <button type="submit" className="px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold">
            Save item heads
          </button>
        </div>
      </form>
    </div>
  );
}
