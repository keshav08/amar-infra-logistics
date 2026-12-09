'use client';

import React, { useEffect, useState } from 'react';
import type { InvoiceQueueRow } from '@/lib/invoice-queue';
import { formatDate, formatINR } from '@/lib/utils';
import { PackageCheck, Search } from 'lucide-react';
import { dateColumn, numberColumn, textColumn, useListSort, waitingColumn, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';

interface InvoiceQueueTableProps {
  rows: InvoiceQueueRow[];
  selectedPOId: string;
  onSelect: (row: InvoiceQueueRow) => void;
}

/**
 * How the queue can be sorted. It opens newest receipt first, like every list; "Longest waiting" puts first the PO
 * whose goods have waited longest for an invoice.
 */
const QUEUE_SORT_COLUMNS: SortColumn<InvoiceQueueRow>[] = [
  textColumn('po', 'PO #', (r) => r.po.po_number),
  textColumn('vendor', 'Vendor', (r) => r.po.vendor_name),
  textColumn('site', 'Site', (r) => r.po.site_name),
  textColumn('material', 'Material received', (r) => r.material),
  numberColumn('poValue', 'PO value', (r) => r.poValue),
  numberColumn('received', 'Received (after returns)', (r) => r.receivedValue),
  numberColumn('invoiced', 'Invoiced so far', (r) => r.invoicedSoFar),
  numberColumn('balance', 'Balance to invoice', (r) => r.balanceToInvoice),
  dateColumn('lastReceived', 'Last received', (r) => r.lastReceivedAt),
  waitingColumn((r) => r.firstReceivedAt),
];

const fieldClass =
  'h-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold min-w-0';

/**
 * The POs ready for the vendor's invoice, to pick the one being billed: cards on a phone, a table on wider screens.
 * Picking one fills in the upload form below it.
 */
export function InvoiceQueueTable({ rows, selectedPOId, onSelect }: InvoiceQueueTableProps) {
  const [query, setQuery] = useState('');
  const [vendor, setVendor] = useState('all');
  const [site, setSite] = useState('all');

  const vendors = [...new Set(rows.map((r) => r.po.vendor_name))].sort();
  const sites = [...new Set(rows.map((r) => r.po.site_name))].sort();
  const q = query.trim().toLowerCase();
  const sort = useListSort(QUEUE_SORT_COLUMNS, 'lastReceived');
  const shown = sort.apply(rows).filter(
    (r) =>
      (vendor === 'all' || r.po.vendor_name === vendor) &&
      (site === 'all' || r.po.site_name === site) &&
      (!q || [r.po.po_number, r.po.vendor_name, r.po.site_name, r.material].some((v) => v.toLowerCase().includes(q)))
  );

  // Opened from a notification: bring the chosen PO into view
  useEffect(() => {
    if (!selectedPOId) return;
    const frame = requestAnimationFrame(() => {
      const el = [...document.querySelectorAll<HTMLElement>(`[data-invoice-po="${CSS.escape(selectedPOId)}"]`)].find(
        (node) => node.offsetParent !== null
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
    // Only on first show: picking a row by hand already has it in view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isSelected = (r: InvoiceQueueRow) => r.po.id === selectedPOId;

  return (
    <section aria-labelledby="invoice-queue-heading" className="space-y-3 text-xs">
      <div className="flex items-center gap-2">
        <PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
        <h4 id="invoice-queue-heading" className="font-bold text-sm text-slate-900 dark:text-slate-100">
          POs waiting for an invoice
        </h4>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
          {rows.length}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-slate-500 dark:text-slate-400">
          No POs waiting for an invoice. When goods are received at site, the PO is listed here to upload the vendor&apos;s bill.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
            <label className="relative">
              <span className="sr-only">Search POs waiting for an invoice</span>
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="PO number, vendor, site or material"
                className={`${fieldClass} w-full pl-8 font-medium`}
              />
            </label>
            <label>
              <span className="sr-only">Vendor</span>
              <select value={vendor} onChange={(e) => setVendor(e.target.value)} className={`${fieldClass} w-full sm:w-44`}>
                <option value="all">All vendors</option>
                {vendors.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="sr-only">Site</span>
              <select value={site} onChange={(e) => setSite(e.target.value)} className={`${fieldClass} w-full sm:w-44`}>
                <option value="all">All sites</option>
                {sites.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {shown.length === 0 ? (
            <p className="py-3 text-slate-500 dark:text-slate-400">No PO matches. Clear the search or pick another vendor or site.</p>
          ) : (
            <>
              {/* Phones: one card per PO; tapping it picks the PO */}
              <SortMenu sort={sort} className="md:hidden" />
              <ul className="space-y-2 md:hidden">
                {shown.map((r) => (
                  <li key={r.po.id}>
                    <button
                      type="button"
                      data-invoice-po={r.po.id}
                      aria-pressed={isSelected(r)}
                      onClick={() => onSelect(r)}
                      className={`w-full text-left rounded-xl border p-3 space-y-2 transition-colors scroll-mt-24 ${
                        isSelected(r)
                          ? 'border-teal-500 ring-2 ring-teal-500/40 bg-teal-500/10'
                          : 'border-line bg-slate-50/70 dark:bg-elevated/40 active:bg-slate-100 dark:active:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <span className="font-mono font-bold text-teal-700 dark:text-teal-400 block">{r.po.po_number}</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200 block truncate">{r.po.vendor_name}</span>
                        </span>
                        <span className="text-right shrink-0">
                          <span className="block text-slate-500 dark:text-slate-400">To invoice</span>
                          <span className="block font-bold tabular-nums text-sm text-slate-900 dark:text-slate-100">
                            {formatINR(r.balanceToInvoice)}
                          </span>
                        </span>
                      </span>
                      <span className="block text-slate-700 dark:text-slate-300">{r.material}</span>
                      <span className="grid grid-cols-3 gap-2 tabular-nums">
                        <span>
                          <span className="block text-slate-500 dark:text-slate-400">PO value</span>
                          <span className="font-semibold">{formatINR(r.poValue)}</span>
                        </span>
                        <span>
                          <span className="block text-slate-500 dark:text-slate-400">Received</span>
                          <span className="font-semibold">{formatINR(r.receivedValue)}</span>
                        </span>
                        <span>
                          <span className="block text-slate-500 dark:text-slate-400">Invoiced</span>
                          <span className="font-semibold">{formatINR(r.invoicedSoFar)}</span>
                        </span>
                      </span>
                      <span className="block text-slate-500 dark:text-slate-400">
                        {r.po.site_name}
                        {r.lastReceivedAt ? `, last received ${formatDate(r.lastReceivedAt)}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>

              {/* Wider screens: a table; clicking a row picks the PO */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-muted text-slate-600 dark:text-slate-300">
                    <tr className="border-b border-line">
                      <SortableTh sort={sort} column="po" className="py-2 px-3" />
                      <SortableTh sort={sort} column="vendor" className="py-2 px-3" />
                      <SortableTh sort={sort} column="site" className="py-2 px-3" />
                      <SortableTh sort={sort} column="material" className="py-2 px-3" />
                      <SortableTh sort={sort} column="poValue" className="py-2 px-3 text-right" />
                      <SortableTh sort={sort} column="received" className="py-2 px-3 text-right" />
                      <SortableTh sort={sort} column="invoiced" className="py-2 px-3 text-right" />
                      <SortableTh sort={sort} column="balance" className="py-2 px-3 text-right" />
                      <SortableTh sort={sort} column="lastReceived" className="py-2 px-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-line/50">
                    {shown.map((r) => (
                      <tr
                        key={r.po.id}
                        data-invoice-po={r.po.id}
                        onClick={() => onSelect(r)}
                        className={`cursor-pointer transition-colors scroll-mt-24 ${
                          isSelected(r) ? 'bg-teal-500/10 outline outline-2 -outline-offset-2 outline-teal-500' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-2.5 px-3">
                          {/* The keyboard way to pick the row */}
                          <button
                            type="button"
                            aria-pressed={isSelected(r)}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect(r);
                            }}
                            className="font-mono font-bold text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                          >
                            {r.po.po_number}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 font-semibold">{r.po.vendor_name}</td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{r.po.site_name}</td>
                        <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{r.material}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{formatINR(r.poValue)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{formatINR(r.receivedValue)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{formatINR(r.invoicedSoFar)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-bold text-slate-900 dark:text-slate-100">
                          {formatINR(r.balanceToInvoice)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {r.lastReceivedAt ? formatDate(r.lastReceivedAt) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
