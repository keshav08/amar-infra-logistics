'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { dbStore } from '@/lib/db-store';
import { formatINR, formatDate } from '@/lib/utils';
import { downloadCsv } from '@/lib/csv-export';
import { compareAZ, sortNamesAZ } from '@/lib/sort-az';
import {
  buildPurchaseRows,
  filterPurchaseRows,
  groupPurchaseRows,
  purchaseRowsForPeriod,
  totalsOf,
  type PurchaseRow,
  type PurchaseTotals,
} from '@/lib/purchase-trail';
import { StageBadge } from '@/components/common/StageBadge';
import { SortMenu } from '@/components/common/SortControls';
import { dateColumn, numberColumn, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import type { ActiveTab } from '../layout/BottomNav';
import type { SiteRequirement } from '@/types';
import { Download, Search, ChevronRight } from 'lucide-react';

const PurchaseTrailModal = dynamic(() => import('./PurchaseTrailModal').then((m) => m.PurchaseTrailModal), { ssr: false });

const RequirementLifecycleModal = dynamic(
  () => import('@/components/requirement/RequirementLifecycleModal').then((m) => m.RequirementLifecycleModal),
  { ssr: false }
);

type GroupBy = 'all' | 'site' | 'material';
const PAGE = 40;

/** How the purchases can be sorted: by the day raised (newest first) unless the "Sort by" menu says otherwise. */
const PURCHASE_SORT_COLUMNS: SortColumn<PurchaseRow>[] = [
  dateColumn('raised', 'Date raised', (row) => row.raisedAt),
  textColumn('id', 'Purchase', (row) => row.id),
  textColumn('material', 'Material', (row) => row.materials.join(', ')),
  textColumn('site', 'Site', (row) => row.siteName),
  textColumn('vendor', 'Vendor / PO', (row) =>
    row.vendorNames.length > 0 ? `${row.vendorNames.join(', ')}, ${row.pos.map((po) => po.po_number).join(', ')}` : row.stockChallans.length > 0 ? 'From stock' : ''
  ),
  textColumn('stage', 'Stage', (row) => row.stage),
  numberColumn('ordered', 'Ordered', (row) => row.ordered),
  numberColumn('due', 'Due', (row) => row.outstanding),
  numberColumn('paid', 'Paid', (row) => row.paid),
];

interface OwnerPurchasesTabProps {
  isDateInRange: (iso: string) => boolean;
  presetLabel: string;
  onNavigateTab: (tab: ActiveTab) => void;
  onNavigateToPO?: (poId: string) => void;
}

/** Every purchase, A to Z, filterable and grouped by site or material; tapping one opens its full trail. */
export function OwnerPurchasesTab({ isDateInRange, presetLabel, onNavigateTab, onNavigateToPO }: OwnerPurchasesTabProps) {
  const [siteId, setSiteId] = useState('all');
  const [material, setMaterial] = useState('all');
  const [stage, setStage] = useState('all');
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState<GroupBy>('all');
  const [shown, setShown] = useState(PAGE);
  const [showOpen, setShowOpen] = useState(false);
  const [trailFor, setTrailFor] = useState<SiteRequirement | null>(null);
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const sort = useListSort(PURCHASE_SORT_COLUMNS, 'raised');

  const data = {
    requirements: dbStore.getRequirements(),
    pos: dbStore.getPOs(),
    challans: dbStore.getChallans(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    returns: dbStore.getPurchaseReturns(),
    creditNotes: dbStore.getCreditNotes(),
  };
  const everyRow = buildPurchaseRows(data);
  // The period's own purchases; those still open from other days are one tick away (Karan, 23 Dec)
  const { inPeriod, openFromOutside } = purchaseRowsForPeriod(everyRow, isDateInRange);
  const allRows = showOpen ? [...inPeriod, ...openFromOutside] : inPeriod;
  // Read from the current records on every render, so the trail stays live while it is open
  const openRow = openRowId ? everyRow.find((r) => r.id === openRowId) : undefined;

  const siteOptions = Array.from(new Map(allRows.map((r) => [r.siteId, r.siteName])).entries()).sort((a, b) =>
    compareAZ(a[1], b[1])
  );
  const materialOptions = sortNamesAZ(Array.from(new Set(allRows.flatMap((r) => r.materials))));
  const stageOptions = Array.from(new Set(allRows.map((r) => r.stage))).sort();

  // Sorted before grouping and paging, so each group and each page follows the chosen order
  const rows = sort.apply(filterPurchaseRows(allRows, { siteId, material, stage, search }));
  const totals = totalsOf(rows);
  const groups = groupBy === 'all' ? null : groupPurchaseRows(rows, groupBy);
  const isFiltered = siteId !== 'all' || material !== 'all' || stage !== 'all' || search.trim() !== '';

  // Every purchase opens its trail, a requirement's or an in-house store PO's alike
  const openTrail = (row: PurchaseRow) => setOpenRowId(row.id);

  const exportCsv = () =>
    downloadCsv(
      `purchases-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Purchase', 'Raised', 'Site', 'Material', 'Vendor', 'PO', 'Stage', 'Ordered', 'Of Which Freight & Charges', 'Received', 'Invoiced', 'Paid', 'Outstanding', 'Vendor Owes Back', 'Invoice Differences', 'Missing Documents'],
      rows.map((r) => [
        r.id,
        r.raisedAt.slice(0, 10),
        r.siteName,
        r.materials.join(' / '),
        r.vendorNames.join(' / '),
        r.pos.map((po) => po.po_number).join(' / '),
        r.stage,
        r.ordered,
        r.charges,
        r.received,
        r.invoiced,
        r.paid,
        r.outstanding,
        r.owedBack,
        r.invoiceDifferences.join('; '),
        r.missingDocs.join('; '),
      ])
    );

  const selectClass =
    'h-9 px-2.5 rounded-xl bg-surface border border-line text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-teal-500 cursor-pointer min-w-0';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">All purchases</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Raised or ordered in {presetLabel}. Tap one to see its trail from requirement to payment.
          </p>
          {openFromOutside.length > 0 && (
            <label className="mt-1.5 inline-flex items-center gap-2 min-h-8 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={showOpen}
                onChange={(e) => {
                  setShowOpen(e.target.checked);
                  setShown(PAGE);
                }}
                data-testid="purchases-show-open"
                className="w-4 h-4 accent-teal-600 shrink-0"
              />
              <span>Also show {openFromOutside.length} still open from other dates</span>
            </label>
          )}
        </div>
        <div role="radiogroup" aria-label="Group purchases" className="inline-flex p-1 rounded-xl bg-surface-muted border border-line self-start">
          {(
            [
              ['all', 'All'],
              ['site', 'By site'],
              ['material', 'By material'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={groupBy === value}
              onClick={() => setGroupBy(value)}
              className={`px-3 h-8 rounded-lg text-xs font-bold transition-colors ${
                groupBy === value
                  ? 'bg-surface text-teal-700 dark:text-teal-300 shadow-sm border border-line'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))_auto] gap-2">
        <div className="relative col-span-2 sm:col-span-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="search"
            aria-label="Search purchases"
            placeholder="Search requirement, PO, vendor, item…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setShown(PAGE);
            }}
            className="w-full h-9 pl-9 pr-3 rounded-xl bg-surface border border-line text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500"
          />
        </div>
        <select aria-label="Filter by site" value={siteId} onChange={(e) => setSiteId(e.target.value)} className={selectClass}>
          <option value="all">All sites</option>
          {siteOptions.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Filter by material" value={material} onChange={(e) => setMaterial(e.target.value)} className={selectClass}>
          <option value="all">All materials</option>
          {materialOptions.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select aria-label="Filter by stage" value={stage} onChange={(e) => setStage(e.target.value)} className={selectClass}>
          <option value="all">Every stage</option>
          {stageOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={exportCsv}
          disabled={rows.length === 0}
          className="h-9 px-3 rounded-xl border border-line bg-surface text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-teal-500 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>
      </div>

      <TotalsStrip totals={totals} label={isFiltered ? 'Matching purchases' : 'All purchases'} />

      {rows.length > 0 && <SortMenu sort={sort} />}

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{isFiltered ? 'No purchases match these filters.' : `No purchases raised or ordered in ${presetLabel}.`}</p>
          {isFiltered && (
            <button
              type="button"
              onClick={() => {
                setSiteId('all');
                setMaterial('all');
                setStage('all');
                setSearch('');
              }}
              className="mt-2 text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : groups ? (
        <div className="space-y-4">
          {groups.map((group) => (
            <section key={group.key} className="rounded-2xl border border-line bg-surface overflow-hidden">
              <header className="px-4 py-3 bg-surface-muted border-b border-line flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {group.label}{' '}
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {group.totals.count} {group.totals.count === 1 ? 'purchase' : 'purchases'}
                  </span>
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  Ordered <strong>{formatINR(group.totals.ordered)}</strong>, paid <strong>{formatINR(group.totals.paid)}</strong>
                  {group.totals.outstanding > 0 && (
                    <>
                      , due <strong className="text-amber-700 dark:text-amber-300">{formatINR(group.totals.outstanding)}</strong>
                    </>
                  )}
                </p>
              </header>
              <PurchaseList rows={group.rows} onOpen={openTrail} hideSite={groupBy === 'site'} hideMaterial={groupBy === 'material'} />
            </section>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-surface overflow-hidden">
          <PurchaseList rows={rows.slice(0, shown)} onOpen={openTrail} />
          {rows.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + PAGE)}
              className="w-full py-3 border-t border-line text-xs font-bold text-teal-700 dark:text-teal-300 hover:bg-surface-muted"
            >
              Show {Math.min(PAGE, rows.length - shown)} more of {rows.length - shown} remaining
            </button>
          )}
        </div>
      )}

      {openRow && (
        <PurchaseTrailModal
          row={openRow}
          data={data}
          onClose={() => setOpenRowId(null)}
          onOpenLifecycle={
            openRow.requirement
              ? () => {
                  setOpenRowId(null);
                  setTrailFor(openRow.requirement!);
                }
              : undefined
          }
        />
      )}

      {trailFor && (
        <RequirementLifecycleModal
          isOpen={Boolean(trailFor)}
          onClose={() => setTrailFor(null)}
          requirement={trailFor}
          onNavigateToPO={onNavigateToPO}
          onNavigateToTab={(tab) => {
            setTrailFor(null);
            onNavigateTab(tab as ActiveTab);
          }}
        />
      )}
    </div>
  );
}

function TotalsStrip({ totals, label }: { totals: PurchaseTotals; label: string }) {
  const figures: [string, number, string?][] = [
    ['Ordered', totals.ordered],
    ['Received', totals.received],
    ['Invoiced', totals.invoiced],
    ['Paid', totals.paid],
    ['Still due', totals.outstanding, 'text-amber-700 dark:text-amber-300'],
  ];
  return (
    <div className="rounded-2xl border border-line bg-surface px-4 py-3">
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
        {label}: {totals.count}
      </p>
      <dl className="mt-1 grid grid-cols-2 sm:grid-cols-5 gap-x-4 gap-y-2">
        {figures.map(([name, value, tone]) => (
          <div key={name}>
            <dt className="text-xs text-slate-500 dark:text-slate-400">{name}</dt>
            <dd className={`text-sm sm:text-base font-bold tabular-nums ${tone ?? 'text-slate-900 dark:text-slate-100'}`}>
              {formatINR(value)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function PurchaseList({
  rows,
  onOpen,
  hideSite = false,
  hideMaterial = false,
}: {
  rows: PurchaseRow[];
  onOpen: (row: PurchaseRow) => void;
  hideSite?: boolean;
  hideMaterial?: boolean;
}) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((row) => {
        const where = [!hideMaterial && row.materials.join(', '), !hideSite && row.siteName].filter(Boolean).join(' at ');
        const poNumbers = row.pos.map((po) => po.po_number).join(', ');
        return (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onOpen(row)}
              className="w-full text-left px-4 py-3 hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)_12rem_7rem_8rem_1rem] items-center gap-x-4 gap-y-1"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {row.requirement ? row.id : `${row.id} (no requirement)`}
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">{formatDate(row.raisedAt)}</span>
              </span>
              <span className="md:hidden justify-self-end">
                <StageBadge stage={row.stage} />
              </span>
              <span className="min-w-0 col-span-2 md:col-span-1">
                {where && <span className="block text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">{where}</span>}
                <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                  {row.vendorNames.length > 0 ? `${row.vendorNames.join(', ')}, ${poNumbers}` : row.stockChallans.length > 0 ? 'No PO' : 'No PO yet'}
                  {row.stockChallans.length > 0 &&
                    `${row.vendorNames.length > 0 ? ' + ' : ', '}from Head Office stock, nothing owed`}
                </span>
                {/* Documents still missing (Karan, 3 Dec) */}
                {row.missingDocs.length > 0 && (
                  <span className="block text-xs font-semibold text-rose-600 dark:text-rose-400 truncate" data-testid={`purchase-missing-${row.id}`} title={row.missingDocs.join('; ')}>
                    Missing: {row.missingDocs.join(', ')}
                  </span>
                )}
              </span>
              <span className="hidden md:block">
                <StageBadge stage={row.stage} />
              </span>
              <span className="text-xs tabular-nums md:text-right">
                <span className="text-slate-500 dark:text-slate-400 md:hidden">Ordered </span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{row.ordered > 0 ? formatINR(row.ordered) : '–'}</span>
              </span>
              <span className="text-xs tabular-nums text-right">
                {row.outstanding > 0 ? (
                  <span className="font-bold text-amber-700 dark:text-amber-300">{formatINR(row.outstanding)} due</span>
                ) : row.paid > 0 ? (
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">{formatINR(row.paid)} paid</span>
                ) : (
                  <span className="text-slate-400">–</span>
                )}
              </span>
              <ChevronRight className="hidden md:block w-4 h-4 text-slate-400" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
