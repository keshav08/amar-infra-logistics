'use client';

import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { formatQty } from '@/lib/amounts';
import { downloadCsv } from '@/lib/csv-export';
import { dateColumn, numberColumn, textColumn, useListSort } from '@/lib/list-sort';
import { materialPurchases, materialVendors, type MaterialPurchase, type MaterialVendor } from '@/lib/material-purchases';
import { formatDate, formatINR, formatRate } from '@/lib/utils';
import { SortableTh } from '@/components/common/SortControls';
import type { PurchaseOrder } from '@/types';

const PAGE = 25;
const quantities = (v: MaterialVendor) => v.quantities.map((q) => `${formatQty(q.qty)} ${q.unit}`.trim()).join(', ');
const TOGGLE = 'px-2.5 py-1 rounded-lg text-xs font-bold';

/** A material's past purchases and vendors, under its split by site: all dates, or the dashboard's own period. */
export function MaterialPurchases({
  category,
  pos,
  isDateInRange,
  presetLabel,
  onOpenPO,
}: {
  category: string;
  pos: PurchaseOrder[];
  isDateInRange: (iso: string) => boolean;
  presetLabel: string;
  onOpenPO?: (poId: string) => void;
}) {
  const [allDates, setAllDates] = useState(true);
  const [vendor, setVendor] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  const all = materialPurchases(pos, category);
  const purchases = allDates ? all : all.filter((p) => isDateInRange(p.date));
  const vendors = materialVendors(purchases);
  // The vendor picked may have nothing in the other period
  const picked = vendor && vendors.some((v) => v.vendor === vendor) ? vendor : null;

  const vendorSort = useListSort<MaterialVendor>(
    [
      textColumn('vendor', 'Vendor', (v) => v.vendor),
      numberColumn('orders', 'POs', (v) => v.orders),
      numberColumn('amount', 'Bought (before GST)', (v) => v.amount),
      dateColumn('last', 'Last bought', (v) => v.lastDate),
    ],
    'amount'
  );
  const purchaseSort = useListSort<MaterialPurchase>(
    [
      dateColumn('date', 'Date', (p) => p.date),
      textColumn('po', 'PO', (p) => p.poNumber),
      textColumn('vendor', 'Vendor', (p) => p.vendor),
      textColumn('item', 'Item', (p) => p.item),
      textColumn('site', 'Site', (p) => p.site),
      numberColumn('qty', 'Quantity', (p) => p.qty),
      numberColumn('rate', 'Rate', (p) => p.rate),
      numberColumn('amount', 'Amount (before GST)', (p) => p.amount),
    ],
    'date'
  );
  const rows = purchaseSort.apply(picked ? purchases.filter((p) => p.vendor === picked) : purchases);

  const exportCsv = () =>
    downloadCsv(
      `purchases-${category}`,
      ['Date', 'PO', 'Vendor', 'Item', 'Site', 'Quantity', 'Unit', 'Rate', 'Amount before GST'],
      rows.map((p) => [p.date, p.poNumber, p.vendor, p.item, p.site, p.qty, p.unit, p.rate, p.amount])
    );

  return (
    <section aria-label={`Past purchases of ${category}`} data-testid="material-purchases" className="space-y-5">
      <div className="bg-surface border border-line rounded-3xl overflow-hidden shadow-sm">
        <div className="p-4 border-b border-line flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Vendors ({vendors.length})</h3>
          <div role="radiogroup" aria-label="Purchases of" className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-elevated">
            {([[true, 'All dates'], [false, presetLabel]] as const).map(([value, label]) => (
              <button
                key={String(value)}
                type="button"
                role="radio"
                aria-checked={allDates === value}
                onClick={() => {
                  setAllDates(value);
                  setShown(PAGE);
                }}
                className={`${TOGGLE} ${allDates === value ? 'bg-teal-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {vendors.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">No PO for this material {allDates ? 'yet' : 'in this period'}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs" data-testid="material-vendors">
              <thead>
                <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-slate-600 dark:text-slate-300">
                  <SortableTh sort={vendorSort} column="vendor" className="p-3.5" />
                  <SortableTh sort={vendorSort} column="orders" className="p-3.5" />
                  <th className="p-3.5 font-bold">Quantity</th>
                  <SortableTh sort={vendorSort} column="amount" className="p-3.5" />
                  <SortableTh sort={vendorSort} column="last" className="p-3.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                {vendorSort.apply(vendors).map((v) => (
                  <tr key={v.vendor} className={picked === v.vendor ? 'bg-teal-500/10' : ''}>
                    <td className="p-3.5 font-bold min-w-40">
                      <button
                        type="button"
                        aria-pressed={picked === v.vendor}
                        onClick={() => {
                          setVendor(picked === v.vendor ? null : v.vendor);
                          setShown(PAGE);
                        }}
                        className="text-left text-teal-700 dark:text-teal-300 hover:underline"
                      >
                        {v.vendor}
                      </button>
                    </td>
                    <td className="p-3.5 font-mono">{v.orders}</td>
                    <td className="p-3.5 text-slate-700 dark:text-slate-300">{quantities(v)}</td>
                    <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">{formatINR(v.amount)}</td>
                    <td className="p-3.5 text-slate-700 dark:text-slate-300">
                      <span className="whitespace-nowrap">{formatDate(v.lastDate)}</span>
                      <span className="block text-slate-500 dark:text-slate-400">
                        {v.last.item} at {formatRate(v.last.rate)}
                        {v.last.unit ? ` per ${v.last.unit}` : ''}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <div className="bg-surface border border-line rounded-3xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-line flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Past purchases ({rows.length}){picked ? ` from ${picked}` : ''}
            </h3>
            <div className="flex items-center gap-2">
              {picked && (
                <button type="button" onClick={() => setVendor(null)} className={`${TOGGLE} bg-slate-100 dark:bg-elevated text-slate-700 dark:text-slate-300`}>
                  Show all vendors
                </button>
              )}
              <button type="button" onClick={exportCsv} className={`${TOGGLE} bg-teal-600 hover:bg-teal-500 text-white flex items-center gap-1`}>
                <Download className="w-3 h-3" aria-hidden="true" /> Export CSV
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs" data-testid="material-purchase-rows">
              <thead>
                <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-slate-600 dark:text-slate-300">
                  {['date', 'po', 'vendor', 'item', 'site', 'qty', 'rate', 'amount'].map((column) => (
                    <SortableTh key={column} sort={purchaseSort} column={column} className="p-3.5" />
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-line/40 text-slate-700 dark:text-slate-300">
                {rows.slice(0, shown).map((p) => (
                  <tr key={p.key}>
                    <td className="p-3.5 whitespace-nowrap">{formatDate(p.date)}</td>
                    <td className="p-3.5 font-mono font-bold whitespace-nowrap">
                      {onOpenPO ? (
                        <button type="button" onClick={() => onOpenPO(p.poId)} className="text-teal-700 dark:text-teal-300 hover:underline">
                          {p.poNumber}
                        </button>
                      ) : (
                        p.poNumber
                      )}
                    </td>
                    <td className="p-3.5 min-w-40">{p.vendor}</td>
                    <td className="p-3.5 min-w-32">{p.item}</td>
                    <td className="p-3.5 min-w-32">{p.site}</td>
                    <td className="p-3.5 whitespace-nowrap">
                      {formatQty(p.qty)} {p.unit}
                    </td>
                    <td className="p-3.5 whitespace-nowrap">{formatRate(p.rate)}</td>
                    <td className="p-3.5 font-bold whitespace-nowrap text-slate-900 dark:text-slate-100">{formatINR(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="w-full p-3 text-xs font-bold text-teal-700 dark:text-teal-300 border-t border-line">
              Show {Math.min(PAGE, rows.length - shown)} more
            </button>
          )}
        </div>
      )}
    </section>
  );
}
