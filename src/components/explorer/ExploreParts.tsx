'use client';

import React from 'react';
import { X } from 'lucide-react';
import { useSay } from './use-say';

/** Small pieces the Explore screen's parts share. */

const pill = 'inline-flex items-center gap-1.5 min-h-11 sm:min-h-10 px-3.5 rounded-xl border text-sm font-bold whitespace-nowrap transition-colors';
export const pillOn = `${pill} border-teal-600 bg-teal-500/10 text-teal-800 dark:text-teal-200`;
export const pillOff = `${pill} border-line bg-surface text-fg hover:border-teal-500`;
export const linkClass = 'min-h-8 text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline disabled:opacity-40 disabled:no-underline';
export const iconButton = 'grid place-items-center w-11 h-11 sm:w-9 sm:h-9 shrink-0 rounded-xl text-fg-muted hover:text-fg hover:bg-surface-muted disabled:opacity-30';
export const labelClass = 'block text-xs font-bold text-fg-muted mb-1';

export function Pills<T extends string>({ label, items, value, onPick, testId, className = '' }: { label: string; items: { id: T; label: string }[]; value?: T; onPick: (id: T) => void; testId: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap pb-1 ${className}`}>
      {items.map((i) => (
        <button key={i.id} type="button" aria-pressed={i.id === value} onClick={() => onPick(i.id)} className={i.id === value ? pillOn : pillOff} data-testid={`${testId}-${i.id}`}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

/** A panel under the buttons that opened it. */
export function Panel({ title, onClose, children, testId }: { title: string; onClose: () => void; children: React.ReactNode; testId: string }) {
  const say = useSay();
  return (
    <section aria-label={title} className="rounded-2xl border border-line bg-surface p-4 space-y-4" data-testid={testId}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-extrabold text-fg">{title}</h3>
        <button type="button" onClick={onClose} aria-label={say('Close {what}', { what: title.toLowerCase() })} className={iconButton}>
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      {children}
    </section>
  );
}
