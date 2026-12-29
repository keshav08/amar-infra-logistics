'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { lineText } from '@/lib/dashboard-lists';
import type { DashboardData, OrderLine, Tone } from '@/lib/dashboard-rows';
import { atStorePlaces } from '@/lib/store-places';
import type { Highlight } from '@/lib/key-highlights';
import { dbStore } from '@/lib/db-store';
import { visibleStock } from '@/lib/stock-rights';
import type { SiteRequirement, UserProfile } from '@/types';

/** What the End of day and End of month screens share: their records, cards, buttons and the road strip. */

/** Every record the two screens read, up to date as records sync. Read each render: dbStore edits records in place. */
export function useDashboardData(): DashboardData {
  const { currentUser } = useAuth();
  useRecordsVersion();
  return readDashboardData(currentUser);
}

/** Goes up by one whenever a record changes, for work that is done again only then. */
export function useRecordsVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => dbStore.subscribe(() => setVersion((v) => v + 1)), []);
  return version;
}

export function readDashboardData(currentUser: UserProfile | null | undefined): DashboardData {
  const account = currentUser ? (dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser) : undefined;
  return atStorePlaces({
    requirements: dbStore.getRequirements(),
    pos: dbStore.getPOs(),
    grns: dbStore.getGRNs(),
    challans: dbStore.getChallans(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    advances: dbStore.getAdvancePayments(),
    returns: dbStore.getPurchaseReturns(),
    creditNotes: dbStore.getCreditNotes(),
    vendors: dbStore.getVendors(),
    sites: dbStore.getSites(false),
    stock: visibleStock(dbStore.getHeadOfficeStock(), account),
    stockLevels: dbStore.stockMinLevels(),
    stockRate: dbStore.stockRates(),
    stockCounts: dbStore.getStockCounts(),
    settings: dbStore.getAppSettings(),
    awaitsOrder: (req: SiteRequirement) => dbStore.awaitsOrder(req),
  });
}

/** One level down from a screen (a list, a site): it opens at its top, and going back returns to where one was. */
export function useDrill<T>(): [T | null, (to: T) => void, () => void] {
  const [open, setOpen] = useState<T | null>(null);
  const cameFrom = useRef(0);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    window.scrollTo(0, open === null ? cameFrom.current : 0);
  }, [open]);
  return [
    open,
    (to) => {
      if (open === null) cameFrom.current = window.scrollY;
      moved.current = true;
      setOpen(to);
    },
    () => setOpen(null),
  ];
}

export const cardClass = 'bg-surface border border-line rounded-2xl p-4 sm:p-5 min-w-0';
export const headingClass = 'text-base font-extrabold text-fg';
export const noteClass = 'text-xs text-fg-muted';
export const seeClass = 'text-xs font-bold text-teal-700 dark:text-teal-300';
export const plainButton =
  'inline-flex items-center justify-center gap-1.5 min-h-11 px-4 rounded-xl border border-line bg-surface text-sm font-bold text-fg hover:border-teal-500 disabled:opacity-40 disabled:hover:border-line';
export const mainButton = 'inline-flex items-center justify-center gap-1.5 min-h-11 px-4 rounded-xl bg-primary hover:bg-primary-hover text-on-primary text-sm font-bold disabled:opacity-40';
/** A figure or a row that opens its list. */
export const opensClass = 'text-left rounded-lg hover:bg-surface-muted transition-colors cursor-pointer';

export const toneClass: Record<Tone, string> = {
  plain: 'text-fg',
  good: 'font-bold text-emerald-700 dark:text-emerald-400',
  wait: 'font-bold text-lane-fg',
  bad: 'font-bold text-rose-700 dark:text-rose-400',
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Card({ title, note, children, className = '', testId, action }: { title: string; note?: React.ReactNode; children: React.ReactNode; className?: string; testId?: string; action?: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={`${cardClass} ${className}`} data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <div className="min-w-0">
          <h2 id={id} className={headingClass}>
            {title}
          </h2>
          {note && <p className={`${noteClass} mt-0.5`}>{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The few things worth knowing first, in words; one that has a list or a tab behind it opens it. */
export function KeyHighlights({ highlights, onOpen }: { highlights: readonly Highlight[]; onOpen: (h: Highlight) => void }) {
  if (highlights.length === 0) return null;
  return (
    <Card title="Key highlights" testId="key-highlights">
      <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6">
        {highlights.map((h) => {
          const words = (
            <span className="min-w-0 break-words">
              <span className={`block text-sm ${h.tone === 'plain' ? 'font-bold text-fg' : toneClass[h.tone]}`}>{h.title}</span>
              <span className={`block mt-0.5 ${noteClass}`}>{h.text}</span>
            </span>
          );
          return (
            <li key={h.id} className="border-t border-line-subtle" data-testid={`highlight-${h.id}`}>
              {h.list || h.tab ? (
                <button type="button" onClick={() => onOpen(h)} className={`${opensClass} flex w-full items-start justify-between gap-3 py-3`}>
                  {words}
                  <ChevronRight className="w-4 h-4 mt-0.5 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden="true" />
                </button>
              ) : (
                <div className="py-3">{words}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** A label with its figure at the far end. */
export function Line({ label, value, quiet, strong, className = '' }: { label: React.ReactNode; value: React.ReactNode; quiet?: boolean; strong?: boolean; className?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 text-sm ${quiet ? 'text-fg-muted' : 'text-fg'} ${strong ? 'font-extrabold' : ''} ${className}`}>
      <dt className="min-w-0">{label}</dt>
      <dd className={`tabular-nums whitespace-nowrap ${quiet || strong ? '' : 'font-bold'}`}>{value}</dd>
    </div>
  );
}

const LANE: React.CSSProperties = { backgroundImage: 'linear-gradient(90deg, var(--road-mark) 0 56%, transparent 56% 100%)', backgroundSize: '16px 100%', backgroundRepeat: 'round' };
const HATCH = 'repeating-linear-gradient(135deg, var(--road-base-hatch) 0 2px, transparent 2px 8px)';

/** The road laid so far, out of the whole: days of the month, or a site's budget. */
export function RoadStrip({ pct }: { pct: number }) {
  const laid = Math.min(100, Math.max(0, pct));
  return (
    <div aria-hidden="true" className="flex h-4 rounded overflow-hidden bg-road-base" style={{ backgroundImage: HATCH }}>
      <div className="relative bg-road-laid" style={{ width: `${laid}%` }}>
        <div className="absolute inset-x-1 top-1/2 h-0.5 -translate-y-1/2" style={LANE} />
      </div>
      {laid < 100 && <div className="w-1.5 bg-lane" />}
    </div>
  );
}

/** ‹ what is shown ›, for the day or the month. */
export function Stepper({ previous, next, onPrevious, onNext, children, className = '' }: { previous: string; next: string; onPrevious: () => void; onNext?: () => void; children: React.ReactNode; className?: string }) {
  const arrow = 'grid place-items-center w-11 h-11 shrink-0 text-fg hover:text-teal-700 dark:hover:text-teal-300 disabled:opacity-30';
  return (
    <div className={`flex items-center justify-between rounded-xl border border-line bg-surface ${className}`}>
      <button type="button" aria-label={previous} onClick={onPrevious} className={arrow}>
        <ChevronLeft className="w-5 h-5" aria-hidden="true" />
      </button>
      {children}
      <button type="button" aria-label={next} onClick={onNext} disabled={!onNext} className={arrow}>
        <ChevronRight className="w-5 h-5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={plainButton} data-testid="dashboard-back">
      <ChevronLeft className="w-4 h-4" aria-hidden="true" /> {label}
    </button>
  );
}

export const fileSafe = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** A PO's items as a small table (Karan, 28 Dec: "tabular, jaise Excel"): item, quantity, rate, amount before GST. */
export function OrderLinesTable({ lines }: { lines: readonly OrderLine[] }) {
  const cell = 'py-1 pl-2 align-top text-right tabular-nums';
  return (
    <table className="w-full max-w-xl mt-1 text-xs text-fg" data-testid="order-lines">
      <thead className="text-fg-muted">
        <tr>
          <th scope="col" className="py-1 text-left font-bold">Item</th>
          <th scope="col" className={`${cell} font-bold`}>Quantity</th>
          <th scope="col" className={`${cell} font-bold`}>Rate before GST</th>
          <th scope="col" className={`${cell} font-bold`}>Amount</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className="border-t border-line-subtle">
            <th scope="row" className="py-1 text-left align-top font-normal break-words">{l.item}</th>
            {(['lineQty', 'lineRate', 'lineAmount'] as const).map((key) => (
              <td key={key} className={cell}>{lineText(l, key) || '—'}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
