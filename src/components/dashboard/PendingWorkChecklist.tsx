'use client';

import React, { useState } from 'react';
import { ChevronRight, Download, FileWarning, Wallet } from 'lucide-react';
import { downloadCsv } from '@/lib/csv-export';
import { todayDateKey } from '@/lib/utils';
import { formatINR } from '@/lib/utils';
import {
  PENDING_PERIODS,
  WAIT_BUCKETS,
  pendingWorkCsv,
  type PendingList,
  type PendingPeriod,
  type PendingWork,
  type WaitBucket,
} from '@/lib/pending-work';

const SHOWN = 3;

const days = (n: number) => (n === 0 ? 'today' : n === 1 ? '1 day' : `${n} days`);

/** The Director's pending work: invoices not uploaded and payments not made, oldest first, each opening its list. */
export function PendingWorkChecklist({
  work,
  onOpenInvoices,
  onOpenInvoiceFor,
  onOpenPayments,
  onOpenPayment,
}: {
  work: (period: PendingPeriod) => PendingWork;
  onOpenInvoices: () => void;
  onOpenInvoiceFor: (poId: string) => void;
  onOpenPayments: () => void;
  onOpenPayment: (paymentId: string) => void;
}) {
  const [period, setPeriod] = useState<PendingPeriod>('all');
  const current = work(period);
  const { invoices, payments } = current;
  const exportList = () => {
    const { headers, rows } = pendingWorkCsv(current);
    downloadCsv(`pending-work-${period}-${todayDateKey()}.csv`, headers, rows);
  };

  return (
    <section aria-labelledby="pending-work-heading" className="bg-surface border border-line rounded-3xl shadow-xs overflow-hidden" data-testid="pending-work">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 pt-4 pb-3">
        <h2 id="pending-work-heading" className="text-sm font-black text-slate-900 dark:text-slate-100">
          Pending work
        </h2>
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={exportList}
          disabled={invoices.count + payments.count === 0}
          data-testid="pending-work-export"
          className="px-2.5 py-1 rounded-xl border border-line text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Export
        </button>
        <div role="group" aria-label="Became pending" className="flex rounded-xl border border-line p-0.5 bg-surface-muted">
          {PENDING_PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={period === p.id}
              onClick={() => setPeriod(p.id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                period === p.id ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        </div>
      </div>

      <PendingBlock
        testId="pending-invoices"
        icon={<FileWarning className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />}
        title="Invoices not uploaded"
        summary={`${invoices.count}`}
        list={invoices}
        empty="Every receipt has its invoice."
        onOpenAll={onOpenInvoices}
        renderRow={(row) => (
          <button
            key={row.poId}
            type="button"
            onClick={() => onOpenInvoiceFor(row.poId)}
            className="w-full flex items-center gap-2 px-4 sm:px-5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-slate-900 dark:text-slate-100 truncate">{row.vendorName}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                {row.poNumber} • {formatINR(row.value)} received
              </span>
            </span>
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">{days(row.days)}</span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </button>
        )}
      />

      <PendingBlock
        testId="pending-payments"
        icon={<Wallet className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />}
        title="Payments pending"
        summary={`${payments.count}${payments.count > 0 ? ` • ${formatINR(payments.amount)}` : ''}`}
        list={payments}
        empty="No billed payment is waiting."
        onOpenAll={onOpenPayments}
        renderRow={(row) => (
          <button
            key={row.paymentId}
            type="button"
            onClick={() => onOpenPayment(row.paymentId)}
            className="w-full flex items-center gap-2 px-4 sm:px-5 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-slate-900 dark:text-slate-100 truncate">{row.vendorName}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                {row.poNumber} • {formatINR(row.amount)} to pay
              </span>
            </span>
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">{days(row.days)}</span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </button>
        )}
      />
    </section>
  );
}

function PendingBlock<T>({
  testId,
  icon,
  title,
  summary,
  list,
  empty,
  onOpenAll,
  renderRow,
}: {
  testId: string;
  icon: React.ReactNode;
  title: string;
  summary: string;
  list: PendingList<T>;
  empty: string;
  onOpenAll: () => void;
  renderRow: (row: T) => React.ReactNode;
}) {
  return (
    <div className="border-t border-line py-2" data-testid={testId} data-count={list.count}>
      <button type="button" onClick={onOpenAll} className="w-full flex items-center gap-2 px-4 sm:px-5 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">
        {icon}
        <span className="flex-1 text-xs font-bold text-slate-900 dark:text-slate-100">{title}</span>
        <span className="text-sm font-black text-slate-900 dark:text-slate-100 tabular-nums">{summary}</span>
        <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
      </button>
      {list.count === 0 ? (
        <p className="px-4 sm:px-5 py-1.5 text-xs text-slate-500 dark:text-slate-400">{empty}</p>
      ) : (
        <>
          <dl className="mx-4 sm:mx-5 my-1.5 grid grid-cols-4 rounded-xl border border-line divide-x divide-line text-center">
            {WAIT_BUCKETS.map((bucket: WaitBucket) => (
              <div key={bucket} className="py-1">
                <dt className="text-xs text-slate-500 dark:text-slate-400">{bucket} days</dt>
                <dd className={`text-sm font-black tabular-nums ${list.buckets[bucket] > 0 && bucket !== '0-7' ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}`}>
                  {list.buckets[bucket]}
                </dd>
              </div>
            ))}
          </dl>
          {list.rows.slice(0, SHOWN).map(renderRow)}
          {list.count > SHOWN && (
            <button type="button" onClick={onOpenAll} className="w-full px-4 sm:px-5 py-1.5 text-left text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline">
              {list.count - SHOWN} more
            </button>
          )}
        </>
      )}
    </div>
  );
}
