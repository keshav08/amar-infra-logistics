'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronRight, FileSpreadsheet, FileText, Share2 } from 'lucide-react';
import { DateField } from '@/components/common/DateField';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { dbStore } from '@/lib/db-store';
import { atStorePlaces } from '@/lib/store-places';
import { creditorOwnerOf, NO_OWNER_LABEL } from '@/lib/invoice-queue-export';
import {
  dailyPurchases,
  dailyPurchasesPdf,
  dailyPurchasesSheets,
  monthlyBillLine,
  monthlyByOwner,
  monthlyByOwnerPdf,
  monthlyByOwnerSheets,
  monthlyCounts,
  shortMonth,
} from '@/lib/purchase-reports';
import { sharePdf } from '@/lib/share-file';
import { sortNamesAZ } from '@/lib/sort-az';
import { formatDate, formatINR, todayDateKey } from '@/lib/utils';
import { downloadXlsx } from '@/lib/xlsx-writer';

const card = 'bg-surface border border-line rounded-2xl p-3 sm:p-4 shadow-xs space-y-3 min-w-0';
const th = 'py-1.5 px-1.5 font-semibold text-slate-500 dark:text-slate-400';
const td = 'py-1.5 px-1.5 align-top';
const money = `${td} text-right font-mono whitespace-nowrap`;
const totalRow = 'font-bold border-y-2 border-slate-400 dark:border-slate-500 text-slate-900 dark:text-slate-100';
const fileSafe = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '_');

function FileButton({ icon: Icon, label, onClick, testId, disabled }: { icon: typeof FileText; label: string; onClick: () => void; testId: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="h-9 px-3 rounded-xl border border-line bg-surface hover:border-teal-500 disabled:opacity-50 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
    >
      <Icon className="w-3.5 h-3.5" aria-hidden="true" /> {label}
    </button>
  );
}

/** Karan's two reports side by side (his PDF of 24 Dec, points 1 and 2): the day's purchases and the month's bills. */
export function PurchaseReports() {
  return (
    <div className="grid gap-4 xl:grid-cols-2 items-start">
      <DailyPurchaseReport />
      <MonthlyOwnerReport />
    </div>
  );
}

function DailyPurchaseReport() {
  const [day, setDay] = useState(todayDateKey);
  const report = dailyPurchases(atStorePlaces({ pos: dbStore.getPOs(), payments: dbStore.getPayments(), vendors: dbStore.getVendors() }), day);
  const fileName = (extension: string) => `AmarInfra_Daily_Purchases_${day}.${extension}`;
  const none = report.count === 0;
  return (
    <section className={card} data-testid="daily-purchases" aria-labelledby="daily-purchases-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="daily-purchases-heading" className="text-base font-bold text-slate-900 dark:text-slate-100">
            Daily purchase summary
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Approved POs dated this day, with GST</p>
        </div>
        <DateField value={day} onChange={(d) => d && setDay(d)} max={todayDateKey()} aria-label="Day" data-testid="daily-date" className={`${filterFieldClass} pr-9`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <FileButton icon={FileText} label="PDF" testId="daily-pdf" disabled={none} onClick={() => dailyPurchasesPdf(report).save(fileName('pdf'))} />
        <FileButton icon={FileSpreadsheet} label="Excel" testId="daily-xlsx" disabled={none} onClick={() => downloadXlsx(fileName('xlsx'), dailyPurchasesSheets(report))} />
        <FileButton icon={Share2} label="Share" testId="daily-share" disabled={none} onClick={() => void sharePdf(dailyPurchasesPdf(report), fileName('pdf'), `Daily purchases, ${formatDate(day)}`)} />
      </div>
      {none ? (
        <p className="py-4 text-sm text-slate-500 dark:text-slate-400">No approved PO is dated {formatDate(day)}.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left">
                <th className={th}>PO number</th>
                <th className={th}>Party</th>
                <th className={`${th} max-sm:hidden`}>Site</th>
                <th className={`${th} max-sm:hidden`}>Description</th>
                <th className={`${th} text-right`}>Amount</th>
              </tr>
            </thead>
            {report.owners.map((o) => (
              <tbody key={o.owner} className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <th scope="rowgroup" colSpan={5} className="pt-3 pb-1 px-1.5 text-left text-sm font-bold text-teal-700 dark:text-teal-300">
                    {o.owner}
                  </th>
                </tr>
                {o.rows.map((r) => (
                  <tr key={r.poId}>
                    <td className={`${td} font-mono font-bold whitespace-nowrap`}>{r.poNumber}</td>
                    <td className={`${td} text-slate-800 dark:text-slate-200`}>
                      {r.party}
                      <span className="sm:hidden block text-slate-500 dark:text-slate-400">
                        {r.site}: {r.description}
                      </span>
                    </td>
                    <td className={`${td} max-sm:hidden`}>{r.site}</td>
                    <td className={`${td} max-sm:hidden`}>{r.description}</td>
                    <td className={money}>
                      {formatINR(r.amount)}
                      {r.remark && <span className="block font-sans font-bold text-emerald-700 dark:text-emerald-400">{r.remark}</span>}
                    </td>
                  </tr>
                ))}
                <tr className={totalRow}>
                  <td className={td} colSpan={2}>
                    Total {o.owner}
                  </td>
                  <td className="max-sm:hidden" colSpan={2} />
                  <td className={money}>{formatINR(o.total)}</td>
                </tr>
              </tbody>
            ))}
            <tfoot>
              <tr className="font-black text-slate-900 dark:text-slate-100" data-testid="daily-total" data-value={report.total}>
                <td className={`${td} pt-3`} colSpan={2}>
                  Grand total, {report.count} {report.count === 1 ? 'PO' : 'POs'}
                </td>
                <td className="max-sm:hidden" colSpan={2} />
                <td className={`${money} pt-3`}>{formatINR(report.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

function MonthlyOwnerReport() {
  const [month, setMonth] = useState(() => todayDateKey().slice(0, 7));
  const [owner, setOwner] = useState('');
  const [openParty, setOpenParty] = useState<string | null>(null);
  const vendors = dbStore.getVendors();
  const report = monthlyByOwner(
    atStorePlaces({ pos: dbStore.getPOs(), payments: dbStore.getPayments(), advances: dbStore.getAdvancePayments(), returns: dbStore.getPurchaseReturns(), vendors }),
    month,
    owner || undefined
  );
  const owners = sortNamesAZ([...new Set(vendors.flatMap((v) => creditorOwnerOf([v], v.id, v.name) ?? []))]);
  const label = shortMonth(month);
  const none = report.owners.length === 0;
  const fileName = (kind: string, extension: string) => `AmarInfra_Monthly_${kind}${owner ? `_${fileSafe(owner)}` : ''}_${month}.${extension}`;
  const pdf = (withBills: boolean) => monthlyByOwnerPdf(report, { withBills, owner: owner || undefined });
  return (
    <section className={card} data-testid="monthly-owner" aria-labelledby="monthly-owner-heading">
      <div>
        <h2 id="monthly-owner-heading" className="text-base font-bold text-slate-900 dark:text-slate-100">
          Monthly report, {label}
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">{monthlyCounts(month)}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input type="month" aria-label="Month" value={month} max={todayDateKey().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="monthly-owner-month" className={filterFieldClass} />
        <select aria-label="Creditor owner" value={owner} onChange={(e) => setOwner(e.target.value)} data-testid="monthly-owner-owner" className={filterFieldClass}>
          <option value="">All creditor owners</option>
          {[...owners, NO_OWNER_LABEL].map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        <FileButton icon={FileText} label="PDF: brief" testId="monthly-owner-pdf" disabled={none} onClick={() => pdf(false).save(fileName('Report', 'pdf'))} />
        <FileButton icon={FileText} label="PDF: with bills" testId="monthly-owner-pdf-bills" disabled={none} onClick={() => pdf(true).save(fileName('Report_With_Bills', 'pdf'))} />
        <FileButton icon={FileSpreadsheet} label="Excel" testId="monthly-owner-xlsx" disabled={none} onClick={() => downloadXlsx(fileName('Report', 'xlsx'), monthlyByOwnerSheets(report))} />
        <FileButton icon={Share2} label="Share" testId="monthly-owner-share" disabled={none} onClick={() => void sharePdf(pdf(false), fileName('Report', 'pdf'), `Monthly report, ${label}`)} />
      </div>
      {none ? (
        <p className="py-4 text-sm text-slate-500 dark:text-slate-400">
          No bills are dated in {label}
          {owner ? ` for ${owner}` : ''}, and nothing older is owed.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left">
                <th className={th}>Party</th>
                <th className={`${th} text-right`}>Purchase</th>
                <th className={`${th} text-right`}>Advance</th>
                <th className={`${th} text-right`}>O/S balance</th>
                <th className={`${th} max-sm:hidden`}>Status</th>
              </tr>
            </thead>
            {report.owners.map((o) => (
              <tbody key={o.owner} className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <th scope="rowgroup" colSpan={5} className="pt-3 pb-1 px-1.5 text-left text-sm font-bold text-teal-700 dark:text-teal-300">
                    {o.owner}
                  </th>
                </tr>
                {o.parties.map((p) => {
                  const key = `${o.owner}|${p.key}`;
                  const open = openParty === key;
                  const Icon = open ? ChevronDown : ChevronRight;
                  return (
                    <React.Fragment key={key}>
                      <tr>
                        <td className={td}>
                          <button type="button" aria-expanded={open} onClick={() => setOpenParty(open ? null : key)} className="min-h-8 text-left font-semibold text-slate-800 dark:text-slate-200 hover:underline">
                            <Icon className="w-3.5 h-3.5 inline mr-1 text-slate-400" aria-hidden="true" />
                            {p.party} <span className="font-normal text-slate-500 dark:text-slate-400">({p.bills === 0 ? 'no bill yet' : p.bills === 1 ? '1 bill' : `${p.bills} bills`})</span>
                          </button>
                          <span className="sm:hidden block text-slate-500 dark:text-slate-400">{p.status}</span>
                        </td>
                        <td className={money}>{formatINR(p.purchase)}</td>
                        <td className={money}>{formatINR(p.advance)}</td>
                        <td className={`${money} font-bold`}>{formatINR(p.balance)}</td>
                        <td className={`${td} max-sm:hidden`}>
                          {p.status}
                          {p.settled && <span className="block text-slate-500 dark:text-slate-400">{p.settled}</span>}
                        </td>
                      </tr>
                      {open &&
                        p.rows.map(monthlyBillLine).map((b) => (
                          <tr key={b.id} className="bg-slate-50 dark:bg-elevated/40 text-slate-600 dark:text-slate-300" data-testid="monthly-owner-bill">
                            <td className={`${td} pl-6`}>
                              <span className="font-mono">{b.ref}</span>
                              <span className="block">
                                {formatDate(b.day)}, {b.poNumber}, {b.site}
                              </span>
                            </td>
                            <td className={money}>{b.purchase === undefined ? '-' : formatINR(b.purchase)}</td>
                            <td className={money}>{formatINR(b.advance)}</td>
                            <td className={money}>{formatINR(b.balance)}</td>
                            <td className={`${td} max-sm:hidden`}>{b.status}</td>
                          </tr>
                        ))}
                    </React.Fragment>
                  );
                })}
                <tr className={totalRow}>
                  <td className={td}>
                    Total {o.owner}, {label}
                  </td>
                  <td className={money}>{formatINR(o.purchase)}</td>
                  <td className={money}>{formatINR(o.advance)}</td>
                  <td className={money}>{formatINR(o.balance)}</td>
                  <td className="max-sm:hidden" />
                </tr>
                {o.older.length > 0 && (
                  <tr className="text-amber-800 dark:text-amber-300">
                    <td className={td} colSpan={3}>
                      <details>
                        <summary className="cursor-pointer font-semibold min-h-8">
                          Older dues, before {label} ({o.older.length} {o.older.length === 1 ? 'party' : 'parties'})
                        </summary>
                        {o.older.map((d) => (
                          <span key={d.key} className="block pl-4">
                            {d.party}: {formatINR(d.balance)}
                          </span>
                        ))}
                      </details>
                    </td>
                    <td className={`${money} font-bold`}>{formatINR(o.olderBalance)}</td>
                    <td className="max-sm:hidden" />
                  </tr>
                )}
              </tbody>
            ))}
            <tfoot>
              <tr className="font-black text-slate-900 dark:text-slate-100" data-testid="monthly-owner-total" data-value={report.balance}>
                <td className={`${td} pt-3`}>Grand total, {label}</td>
                <td className={`${money} pt-3`}>{formatINR(report.purchase)}</td>
                <td className={`${money} pt-3`}>{formatINR(report.advance)}</td>
                <td className={`${money} pt-3`}>{formatINR(report.balance)}</td>
                <td className="max-sm:hidden" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
