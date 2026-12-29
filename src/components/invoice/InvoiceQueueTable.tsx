'use client';

import React, { useEffect, useState } from 'react';
import { NO_COMPANY, NO_COMPANY_LABEL } from '@/lib/billing-company';
import type { InvoiceQueueRow } from '@/lib/invoice-queue';
import { formatDate, formatINR, toLocalDateKey } from '@/lib/utils';
import { Download, FileText, PackageCheck } from 'lucide-react';
import { downloadCsv } from '@/lib/csv-export';
import { NO_OWNER, NO_OWNER_LABEL, invoiceQueueCsv, invoiceQueuePdf } from '@/lib/invoice-queue-export';
import { dateColumn, numberColumn, textColumn, useListSort, waitingColumn, type SortColumn } from '@/lib/list-sort';
import { poPlaceName } from '@/lib/store-places';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import { ListFilterBar, filterFieldClass, useListFilter } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { poMaterials } from '@/lib/purchase-trail';
import { usePeriodFilter } from '@/context/PeriodFilterContext';

interface InvoiceQueueTableProps {
  rows: InvoiceQueueRow[];
  selectedPOId: string;
  onSelect: (row: InvoiceQueueRow) => void;
  /** The company the PO is billed to, by name (Sunny, 23 Dec); with none on any row the column and filter stay away. */
  companyOf: (row: InvoiceQueueRow) => string | undefined;
  /** The creditor owner of the PO's vendor, if it has one. */
  ownerOf: (row: InvoiceQueueRow) => string | undefined;
}

/**
 * How the queue can be sorted. It opens newest receipt first, like every list; "Longest waiting" puts first the PO
 * whose goods have waited longest for an invoice.
 */
const QUEUE_SORT_COLUMNS: SortColumn<InvoiceQueueRow>[] = [
  textColumn('po', 'PO #', (r) => r.po.po_number),
  textColumn('vendor', 'Vendor', (r) => r.po.vendor_name),
  textColumn('site', 'Site', (r) => poPlaceName(r.po)),
  textColumn('material', 'Material received', (r) => r.material),
  numberColumn('poValue', 'PO value', (r) => r.poValue),
  numberColumn('received', 'Received (after returns)', (r) => r.receivedValue),
  numberColumn('invoiced', 'Invoiced so far', (r) => r.invoicedSoFar),
  numberColumn('balance', 'Balance to invoice', (r) => r.balanceToInvoice),
  dateColumn('lastReceived', 'Last received', (r) => r.lastReceivedAt),
  waitingColumn((r) => r.firstReceivedAt),
];

/**
 * The POs ready for the vendor's invoice, to pick the one being billed: cards on a phone, a table on wider screens.
 * Picking one fills in the upload form below it.
 */
export function InvoiceQueueTable({ rows, selectedPOId, onSelect, ownerOf, companyOf }: InvoiceQueueTableProps) {
  const [company, setCompany] = useState('all');
  const { presetLabel } = usePeriodFilter();

  const byName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  const companies = [...new Set(rows.flatMap((r) => companyOf(r) ?? []))].sort(byName);
  const hasNoCompany = rows.some((r) => !companyOf(r));
  const byCompany = companies.length > 0;
  const sort = useListSort(byCompany ? [...QUEUE_SORT_COLUMNS, textColumn<InvoiceQueueRow>('company', 'Billed to', (r) => companyOf(r) ?? '')] : QUEUE_SORT_COLUMNS, 'lastReceived');
  // The same filters as the PO, Challan and GRN lists. The list opens with every date: a bill still awaited never hides
  const filter = useListFilter(
    rows,
    (r) => ({
      owner: ownerOf(r),
      party: r.po.vendor_name,
      site: poPlaceName(r.po),
      materials: poMaterials(r.po),
      status: r.partBills.length > 0 ? 'Part billed' : r.directBill ? 'Diesel, to bill' : r.po.status === 'Received' ? 'Received in full' : 'Partly received',
      text: [r.po.po_number, r.po.vendor_name, poPlaceName(r.po), r.material],
    }),
    (r) => r.lastReceivedAt
  );
  const shown = sort
    .apply(filter.rows)
    .filter((r) => !byCompany || company === 'all' || (company === NO_COMPANY ? !companyOf(r) : companyOf(r) === company));
  const paged = usePagedRows(shown, `${filter.key} ${company} ${sort.key} ${sort.direction}`, (r) => r.po.id === selectedPOId);
  const { owner, party, site, material, status, search } = filter.state;

  // The exports hold the POs shown, grouped by creditor owner with a subtotal each
  const filterLabels = () =>
    [
      byCompany && company !== 'all' && `Billed to: ${company === NO_COMPANY ? NO_COMPANY_LABEL : company}`,
      owner !== 'all' && `Creditor owner: ${owner === NO_OWNER ? NO_OWNER_LABEL : owner}`,
      party !== 'all' && `Vendor: ${party}`,
      site !== 'all' && `Site: ${site}`,
      material !== 'all' && `Material: ${material}`,
      status !== 'all' && `Status: ${status}`,
      filter.datesOn && `Last received: ${presetLabel}`,
      search.trim() && `Search: "${search.trim()}"`,
    ].filter((label): label is string => Boolean(label));
  const exportFileName = (extension: string) =>
    `AmarInfra_Invoices_Not_Uploaded${owner !== 'all' && owner !== NO_OWNER ? `_${owner.replace(/[^A-Za-z0-9]+/g, '_')}` : ''}_${toLocalDateKey(new Date().toISOString())}.${extension}`;
  const handleExportCSV = () => {
    if (shown.length === 0) return;
    const { headers, rows: lines } = invoiceQueueCsv(shown, ownerOf, new Date(), byCompany ? companyOf : undefined);
    downloadCsv(exportFileName('csv'), headers, lines);
  };
  const handleExportPDF = () => {
    if (shown.length === 0) return;
    try {
      invoiceQueuePdf(shown, { ownerOf, filters: filterLabels() }).save(exportFileName('pdf'));
    } catch (err) {
      console.error('Invoice queue PDF error:', err);
    }
  };
  const exportButton =
    'h-9 px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 disabled:opacity-50';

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
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30" data-testid="invoice-queue-count">
          {shown.length === rows.length ? rows.length : `${shown.length} of ${rows.length}`}
        </span>
        {rows.length > 0 && (
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={handleExportCSV} disabled={shown.length === 0} className={exportButton} title="The POs shown, by creditor owner with subtotals (CSV, opens in Excel)">
              <Download className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              <span>CSV</span>
            </button>
            <button type="button" onClick={handleExportPDF} disabled={shown.length === 0} className={exportButton} data-testid="invoice-queue-pdf" title="The POs shown, by creditor owner with subtotals (PDF)">
              <FileText className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
              <span>PDF</span>
            </button>
          </span>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-slate-500 dark:text-slate-400">
          No POs waiting for an invoice. When goods are received at site, the PO is listed here to upload the vendor&apos;s bill; a diesel PO, as soon as it is issued.
        </p>
      ) : (
        <>
          <ListFilterBar
            filter={filter}
            testId="invoice-queue"
            placeholder="Search PO, party, site or material"
            anyDate
            extra={
              byCompany && (
                <select aria-label="Company billed" value={company} onChange={(e) => setCompany(e.target.value)} className={filterFieldClass} data-testid="invoice-queue-company">
                  <option value="all">All companies</option>
                  {companies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  {hasNoCompany && <option value={NO_COMPANY}>{NO_COMPANY_LABEL}</option>}
                </select>
              )
            }
          />

          {shown.length === 0 ? (
            <p className="py-3 text-slate-500 dark:text-slate-400">No PO matches these filters.</p>
          ) : (
            <>
              {/* Phones: one card per PO; tapping it picks the PO */}
              <SortMenu sort={sort} className="md:hidden" />
              <ul className="space-y-2 md:hidden">
                {paged.rows.map((r) => (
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
                          {r.partBills.length > 0 && (
                            <span className="block text-sky-700 dark:text-sky-300">after part bill {r.partBills.join(', ')}</span>
                          )}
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
                        {poPlaceName(r.po)}
                        {byCompany && `, billed to ${companyOf(r) ?? 'no company chosen'}`}
                        {r.lastReceivedAt ? `, ${r.directBill ? 'ordered' : 'last received'} ${formatDate(r.lastReceivedAt)}` : ''}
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
                      {byCompany && <SortableTh sort={sort} column="company" className="py-2 px-3" />}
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
                    {paged.rows.map((r) => (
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
                        {byCompany && <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{companyOf(r) ?? NO_COMPANY_LABEL}</td>}
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{poPlaceName(r.po)}</td>
                        <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{r.material}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{formatINR(r.poValue)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{formatINR(r.receivedValue)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{formatINR(r.invoicedSoFar)}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-bold text-slate-900 dark:text-slate-100">
                          {formatINR(r.balanceToInvoice)}
                          {r.partBills.length > 0 && (
                            <span className="block font-normal text-sky-700 dark:text-sky-300" data-testid={`part-billed-${r.po.id}`}>
                              after part bill {r.partBills.join(', ')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {r.lastReceivedAt ? formatDate(r.lastReceivedAt) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ShowMore paged={paged} className="rounded-xl border border-line" />
            </>
          )}
        </>
      )}
    </section>
  );
}
