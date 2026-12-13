'use client';

import React from 'react';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatDate, formatINR } from '@/lib/utils';
import { purchaseTimeline, type PurchaseData, type PurchaseRow, type TrailStep } from '@/lib/purchase-trail';
import { StageBadge } from '@/components/common/StageBadge';
import { X } from 'lucide-react';

const STEP_LABEL: Record<TrailStep, string> = {
  requirement: 'Requirement',
  approval: 'Approval',
  po: 'PO',
  challan: 'Challan',
  grn: 'Receipt',
  return: 'Return',
  invoice: 'Invoice',
  payment: 'Payment',
};

/** A time is shown with the clock; a date-only event (the day a requirement is for) with the day alone. */
function when(at: string): string {
  if (at.length <= 10) return formatDate(at);
  const d = new Date(at);
  return `${formatDate(at)}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
}

interface PurchaseTrailModalProps {
  row: PurchaseRow;
  data: PurchaseData;
  onClose: () => void;
  /** Opens the requirement's lifecycle (photos, approvals, actions); only for purchases with a requirement. */
  onOpenLifecycle?: () => void;
}

/**
 * One purchase from the request to the bank payment: every step of every PO raised for it, oldest first, each
 * with who did it and when. Read-only: acting on a step happens on its own tab.
 */
export function PurchaseTrailModal({ row, data, onClose, onOpenLifecycle }: PurchaseTrailModalProps) {
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'purchase-trail-modal', priority: 20 });
  const events = purchaseTimeline(row, data);
  const title = row.requirement ? row.requirement.id : row.pos[0]?.po_number ?? row.id;

  return (
    <div className="fixed inset-0 z-60 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="purchase-trail-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100"
      >
        <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-1 sm:hidden shrink-0" />

        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="min-w-0 space-y-1">
            <h2 id="purchase-trail-title" className="font-black text-base flex flex-wrap items-center gap-2">
              <span className="font-mono">{title}</span>
              <StageBadge stage={row.stage} />
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {row.siteName} • {row.materials.join(', ')}
              {row.vendorNames.length > 0 ? ` • ${row.vendorNames.join(', ')}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the purchase trail"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          {(
            [
              ['Ordered', row.ordered],
              ['Received', row.received],
              ['Invoiced', row.invoiced],
              ['Paid', row.paid],
              ['Still to pay', row.outstanding],
              // Goods returned after payment (Changes.pdf 3.2)
              ...(row.owedBack > 0 ? ([['Vendor owes back', row.owedBack]] as const) : []),
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
              <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="font-bold tabular-nums">{value > 0 ? formatINR(value) : '–'}</dd>
            </div>
          ))}
        </dl>

        {events.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Nothing has been recorded for this purchase yet.</p>
        ) : (
          <ol className="relative border-l-2 border-slate-200 dark:border-slate-700 ml-2 space-y-3" aria-label="What happened, oldest first">
            {events.map((event, i) => (
              <li key={`${event.step}-${event.ref ?? ''}-${i}`} className="pl-4 relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[7px] top-1.5 w-3 h-3 rounded-full border-2 border-white dark:border-slate-900 ${
                    event.failed ? 'bg-rose-500' : 'bg-teal-600'
                  }`}
                />
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{STEP_LABEL[event.step]}</span>
                  <span className={`text-sm font-bold ${event.failed ? 'text-rose-600 dark:text-rose-400' : ''}`}>{event.title}</span>
                  {event.ref && event.step !== 'requirement' && (
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{event.ref}</span>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {when(event.at)}
                  {event.by ? ` • ${event.by}` : ''}
                </p>
                {event.detail && <p className="text-xs text-slate-700 dark:text-slate-200">{event.detail}</p>}
              </li>
            ))}
          </ol>
        )}

        {onOpenLifecycle && (
          <button
            type="button"
            onClick={onOpenLifecycle}
            className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            Open the requirement, with its photos and approvals
          </button>
        )}
      </div>
    </div>
  );
}
