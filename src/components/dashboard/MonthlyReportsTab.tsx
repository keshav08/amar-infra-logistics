'use client';

import React, { useState } from 'react';
import { FileSpreadsheet, TrendingDown, TrendingUp } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { atStorePlaces } from '@/lib/store-places';
import { formatINR, todayDateKey } from '@/lib/utils';
import { formatQty } from '@/lib/amounts';
import { monthLabel, monthlyReport, monthlyReportSheets, type SpendRow } from '@/lib/monthly-report';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { PurchaseReports } from './PurchaseReports';

/** The Director's monthly reports pack (enhancement 7): spend, rates against last month, and party deliveries. */
export function MonthlyReportsTab() {
  const [month, setMonth] = useState(() => todayDateKey().slice(0, 7));
  const report = monthlyReport(atStorePlaces({ pos: dbStore.getPOs(), grns: dbStore.getGRNs() }), month);
  const card = 'bg-surface border border-line rounded-2xl p-4 shadow-xs';
  const th = 'py-1.5 font-semibold text-slate-500 dark:text-slate-400';

  return (
    <div className="space-y-6">
    <PurchaseReports />
    <div className="space-y-4" data-testid="monthly-reports">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">Spend, rates and deliveries of the month</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {monthLabel(month)}: {report.totals.pos} {report.totals.pos === 1 ? 'PO' : 'POs'}, {formatINR(report.totals.amount)} with GST
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Month
            <input
              type="month"
              value={month}
              max={todayDateKey().slice(0, 7)}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className="mt-1 block h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-sm text-slate-900 dark:text-slate-100"
              data-testid="report-month"
            />
          </label>
          <button
            type="button"
            onClick={() => downloadXlsx(`AmarInfra_Monthly_Report_${month}.xlsx`, monthlyReportSheets(report))}
            className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5"
            data-testid="report-xlsx"
          >
            <FileSpreadsheet className="w-4 h-4" aria-hidden /> Excel
          </button>
        </div>
      </div>

      {report.totals.pos === 0 ? (
        <p className={`${card} text-sm text-slate-500 dark:text-slate-400`}>No POs are dated in {monthLabel(month)}.</p>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <SpendCard title="Spend by site" rows={report.bySite} card={card} th={th} testId="report-site" />
            <SpendCard title="Spend by material" rows={report.byMaterial} card={card} th={th} testId="report-material" />
            <SpendCard title="Spend by party" rows={report.byParty} card={card} th={th} testId="report-party" />
          </div>

          <section className={card} data-testid="report-rates">
            <h3 className="text-sm font-black text-slate-900 dark:text-slate-100">Rates against {monthLabel(report.previousMonth)}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">Average rate per item from this month&apos;s PO lines, before GST. Biggest changes first.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left">
                    <th className={th}>Item</th>
                    <th className={`${th} text-right`}>Qty</th>
                    <th className={`${th} text-right`}>Rate</th>
                    <th className={`${th} text-right`}>Last month</th>
                    <th className={`${th} text-right`}>Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {report.prices.slice(0, 50).map((p) => (
                    <tr key={`${p.item}|${p.unit}`}>
                      <td className="py-1.5 text-slate-800 dark:text-slate-200">{p.item}</td>
                      <td className="py-1.5 text-right font-mono">
                        {formatQty(p.quantity)} {p.unit}
                      </td>
                      <td className="py-1.5 text-right font-mono">{formatINR(p.rate)}</td>
                      <td className="py-1.5 text-right font-mono text-slate-500">{p.previousRate ? formatINR(p.previousRate) : '-'}</td>
                      <td
                        className={`py-1.5 text-right font-mono font-bold ${
                          (p.changePct ?? 0) > 0 ? 'text-rose-600 dark:text-rose-400' : (p.changePct ?? 0) < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                        }`}
                      >
                        {p.changePct === undefined ? (
                          'New'
                        ) : (
                          <span className="inline-flex items-center gap-0.5">
                            {p.changePct > 0 ? <TrendingUp className="w-3 h-3" aria-hidden /> : p.changePct < 0 ? <TrendingDown className="w-3 h-3" aria-hidden /> : null}
                            {p.changePct > 0 ? '+' : ''}
                            {p.changePct}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {report.prices.length > 50 && <p className="mt-2 text-xs text-slate-500">Showing 50 of {report.prices.length} items. The Excel file has them all.</p>}
            </div>
          </section>

          <section className={card} data-testid="report-deliveries">
            <h3 className="text-sm font-black text-slate-900 dark:text-slate-100">Party deliveries</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
              On POs dated in {monthLabel(month)}: first receipt on or before the PO&apos;s delivery date counts as on time.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left">
                    <th className={th}>Party</th>
                    <th className={`${th} text-right`}>POs</th>
                    <th className={`${th} text-right`}>Received</th>
                    <th className={`${th} text-right`}>On time</th>
                    <th className={`${th} text-right`}>Late</th>
                    <th className={`${th} text-right`}>Avg days</th>
                    <th className={`${th} text-right`}>Short</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {report.deliveries.map((d) => (
                    <tr key={d.party}>
                      <td className="py-1.5 text-slate-800 dark:text-slate-200">{d.party}</td>
                      <td className="py-1.5 text-right font-mono">{d.pos}</td>
                      <td className="py-1.5 text-right font-mono">{d.received}</td>
                      <td className="py-1.5 text-right font-mono text-emerald-700 dark:text-emerald-400">{d.onTime}</td>
                      <td className={`py-1.5 text-right font-mono ${d.late ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}`}>{d.late}</td>
                      <td className="py-1.5 text-right font-mono">{d.avgDays ?? '-'}</td>
                      <td className={`py-1.5 text-right font-mono ${d.shortReceipts ? 'text-amber-700 dark:text-amber-400 font-bold' : ''}`}>{d.shortReceipts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
    </div>
  );
}

function SpendCard({ title, rows, card, th, testId }: { title: string; rows: SpendRow[]; card: string; th: string; testId: string }) {
  const top = rows.slice(0, 10);
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <section className={card} data-testid={testId}>
      <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 mb-2">{title}</h3>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left">
            <th className={th}>Name</th>
            <th className={`${th} text-right`}>POs</th>
            <th className={`${th} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {top.map((r) => (
            <tr key={r.name}>
              <td className="py-1 pr-2">
                <span className="block text-slate-800 dark:text-slate-200 truncate max-w-[12rem]" title={r.name}>
                  {r.name}
                </span>
                <span className="block h-1 mt-0.5 rounded bg-teal-500/70" style={{ width: `${Math.max(4, (r.amount / max) * 100)}%` }} aria-hidden />
              </td>
              <td className="py-1 text-right font-mono">{r.pos}</td>
              <td className="py-1 text-right font-mono">{formatINR(r.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 10 && <p className="mt-2 text-xs text-slate-500">Top 10 of {rows.length}. The Excel file has them all.</p>}
    </section>
  );
}
