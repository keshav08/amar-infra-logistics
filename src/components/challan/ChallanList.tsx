'use client';

import { ChallanViewButton } from '@/components/common/RecordViews';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import React, { useEffect, useRef, useState } from 'react';
import { isViewOnly } from '@/lib/view-only';
import { dbStore } from '@/lib/db-store';
import { isPOVisibleToUser, isChallanVisibleToUser } from '@/lib/access-scope';
import { poStageLookup } from '@/lib/lifecycle';
import { indexBy } from '@/lib/index-by';
import { creditorOwnerLookup } from '@/lib/invoice-queue-export';
import { poMaterials } from '@/lib/purchase-trail';
import { poDateOf } from '@/lib/step-dates';
import { ListFilterBar, useListFilter } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { useAuth } from '@/context/AuthContext';
import { formatDate, formatINR } from '@/lib/utils';
import { isDeliveredChallan } from '@/lib/finance';
import { getLifecycleRecords, StageBadge } from '@/components/common/StageBadge';
import type { Challan, PurchaseOrder, SiteRequirement } from '@/types';
import { ChevronDown, ChevronRight, FileDown, Plus, RotateCcw, Truck, Warehouse } from 'lucide-react';
import { downloadChallanPDF } from '@/lib/our-papers';
import { dateColumn, sortRows, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import { SortMenu } from '@/components/common/SortControls';
import { formatQty, roundMoney, sumMoney } from '@/lib/amounts';
import { StockAmountCell, StockRateCell } from '@/components/stock/StockRateCells';
import { challanSource } from '@/lib/challan-edit';
import { headOfficeSiteIds } from '@/lib/head-office-stock';
import { ChallanEditButton, ChallanEditHistory, PendingChallanEdit, PendingChallanEditsPanel } from './ChallanEditDialog';
import { POCheckButton } from './POCheckModal';
import { IssueFromStoreButton } from './IssueFromStore';
import type { VehicleRestLine } from '@/lib/stock-issue';

/** A challan's PDF: a merged challan (client 15 Dec, item 1) prints every PO's lines on one challan. */
function downloadChallan(challan: Challan, po?: PurchaseOrder) {
  const members = challan.challan_group_id
    ? dbStore.getChallanGroup(challan).map((c) => ({ challan: c, po: dbStore.getPOs().find((p) => p.id === c.po_id) }))
    : undefined;
  downloadChallanPDF(members?.[0]?.challan ?? challan, members?.[0]?.po ?? po, members);
}

/** How the PO cards can be sorted: by the PO's date (newest first) unless the "Sort by" menu says otherwise. */
const PO_SORT_COLUMNS: SortColumn<PurchaseOrder>[] = [
  dateColumn('date', 'Date', (po) => po.created_at),
  textColumn('poNumber', 'PO Number', (po) => po.po_number),
  textColumn('vendor', 'Vendor', (po) => po.vendor_name),
  textColumn('site', 'Site', (po) => po.site_name),
];

/** The challans under a PO, newest first: the challan's date, then the moment it was entered. */
const CHALLAN_DATE_COLUMN = dateColumn<Challan>('date', 'Date', (c) => `${c.date || c.created_at} ${c.created_at ?? ''}`);

interface ChallanListProps {
  /** Opens the form of one challan for several POs. */
  onMergeChallan: () => void;
  onNewChallan: (po: PurchaseOrder | null) => void;
  /** Issue PO on a requirement, offered after an issue from store that leaves some still to find. */
  onRaisePO?: (req: SiteRequirement, vehicleRest?: VehicleRestLine[]) => void;
  /** Records goods from a delivered challan going back to the vendor (purchase team only). */
  onReturnGoods?: (poId: string, challanId: string) => void;
  /** A challan to bring into view (its PO opened), from a notification. */
  focusChallanId?: string | null;
  onFocusHandled?: () => void;
}

/** A challan's status as its badge and the filter name it; an old challan with no status was received. */
function challanStatusLabel(status: Challan['status']): string {
  return status === 'Dispatched' ? 'In Transit' : status === 'Discrepancy' ? 'Received - Discrepancy' : status === 'Rejected' ? 'Rejected at site' : 'Received';
}

function ChallanStatusBadge({ status }: { status: Challan['status'] }) {
  const effective = status ?? 'Received';
  const classes =
    effective === 'Dispatched'
      ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
      : effective === 'Discrepancy' || effective === 'Rejected'
        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  return <span className={`px-2 py-0.5 rounded-full border text-xs font-bold ${classes}`}>{challanStatusLabel(status)}</span>;
}

/** Where the goods come from, on every challan row (Sunny, 20 Dec: "store and vendor in challan"). */
function SourceChip({ challan }: { challan: Challan }) {
  const store = challanSource(challan, headOfficeSiteIds(dbStore.getSites())) === 'store';
  return (
    <span
      className={`px-1.5 py-0.5 rounded-md border text-[11px] font-bold inline-flex items-center gap-1 ${
        store ? 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300' : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
      }`}
    >
      {store ? <Warehouse className="w-3 h-3" aria-hidden="true" /> : <Truck className="w-3 h-3" aria-hidden="true" />}
      {store ? 'From store' : `Vendor: ${challan.vendor_name}`}
    </span>
  );
}

/**
 * What a challan from our own store sent, item by item with its rate and amount (Karan, 28 Dec), so a site's use of
 * stock can be read in rupees. The rate is the last purchase's on the challan's day, before GST; the print has them too (Karan, 29 Dec).
 */
function StoreLinesTable({ challan, rates }: { challan: Challan; rates: ReturnType<typeof dbStore.stockRates> }) {
  const day = challan.challan_date || challan.date || challan.created_at;
  const lines = challan.lines.map((l) => ({ line: l, rate: rates(l.item_name, l.unit, day, l.stock_store) }));
  const total = sumMoney(lines.map(({ line, rate }) => roundMoney(line.qty_sent_site * (rate?.rate ?? 0))));
  const noRate = lines.filter(({ rate }) => !rate).length;
  const cell = 'py-1 pl-2 align-top text-right tabular-nums';
  return (
    <table className="w-full max-w-xl mt-1 text-xs" data-testid="store-challan-lines">
      <thead className="text-slate-500 dark:text-slate-400">
        <tr>
          <th scope="col" className="py-1 text-left font-semibold">Item</th>
          <th scope="col" className={`${cell} font-semibold`}>Quantity</th>
          <th scope="col" className={`${cell} font-semibold`}>Rate</th>
          <th scope="col" className={`${cell} font-semibold`}>Amount</th>
        </tr>
      </thead>
      <tbody>
        {lines.map(({ line, rate }, n) => (
          <tr key={line.id ?? n} className="border-t border-line-subtle">
            <th scope="row" className="py-1 text-left align-top font-semibold text-slate-900 dark:text-slate-100 break-words">{line.item_name}</th>
            <td className={cell}>{`${formatQty(line.qty_sent_site)} ${line.unit ?? ''}`.trim()}</td>
            <td className={cell}><StockRateCell rate={rate} unit={line.unit ?? ''} /></td>
            <td className={cell}><StockAmountCell rate={rate} qty={line.qty_sent_site} /></td>
          </tr>
        ))}
      </tbody>
      {total > 0 && (
        <tfoot>
          <tr className="border-t border-line font-bold">
            <td colSpan={3} className="py-1">Total before GST{noRate > 0 ? ` (${noRate} without a rate)` : ''}</td>
            <td className={`${cell} font-mono`}>{formatINR(total)}</td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

/** One challan: its number, source, what it carries, its status and what can be done with it. */
function ChallanRow({
  challan,
  po,
  highlighted,
  onReturnGoods,
  rates,
}: {
  challan: Challan;
  po?: PurchaseOrder;
  highlighted: boolean;
  onReturnGoods?: (poId: string, challanId: string) => void;
  /** On the store list: shows the PO or requirement it is for, and each item at its stock rate. */
  rates?: ReturnType<typeof dbStore.stockRates>;
}) {
  return (
    <li
      id={`challan-row-${challan.id}`}
      data-testid={`challan-row-${challan.id}`}
      aria-current={highlighted ? 'true' : undefined}
      className={`rounded-xl border border-line bg-surface p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
        highlighted ? 'outline outline-2 -outline-offset-2 outline-teal-500' : ''
      }`}
    >
      <div className={`min-w-0 space-y-0.5 ${rates ? 'flex-1 basis-80' : ''}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{challan.challan_number}</span>
          <SourceChip challan={challan} />
          {challan.group_po_numbers && challan.group_po_numbers.length > 1 && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              with{' '}
              {dbStore
                .getChallanGroup(challan)
                .filter((c) => c.id !== challan.id)
                .map((c) => (c.vendor_name === challan.vendor_name ? c.po_number : `${c.po_number} (${c.vendor_name})`))
                .join(', ')}
            </span>
          )}
        </div>
        {rates && (
          <span className="text-xs text-slate-600 dark:text-slate-300 block">
            {challan.po_id ? `PO ${challan.po_number}` : challan.requirement_id ? `Requirement ${challan.requirement_id}` : ''} → {challan.site_to_name}
          </span>
        )}
        <span className="text-xs text-slate-500 dark:text-slate-400 block">
          {formatDate(challan.challan_date || challan.date)} • {challan.vehicle_number}{challan.taken_by_name ? ` • Taken by ${challan.taken_by_name}` : ''}
          {!rates && ` • ${challan.lines.map((l) => `${l.item_name} ${formatQty(l.qty_sent_site)}${l.unit ? ` ${l.unit}` : ''}`).join(', ')}`}
        </span>
        {rates && <StoreLinesTable challan={challan} rates={rates} />}
        {challan.status === 'Rejected' ? (
          <span className="text-xs text-rose-500 block">
            Rejected by {challan.received_by_name ?? 'Site'}: {challan.rejection_reason}
          </span>
        ) : challan.status === 'Received' || challan.status === 'Discrepancy' ? (
          <span className="text-xs text-slate-400 block">
            Received by {challan.received_by_name ?? 'Site'}
            {challan.received_at ? ` on ${formatDate(challan.received_at)}` : ''}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ChallanViewButton challan={challan} onDownload={() => downloadChallan(challan, po)} />
        <button
          type="button"
          onClick={() => downloadChallan(challan, po)}
          aria-label={`Download challan ${challan.challan_number} as a PDF`}
          data-testid="challan-pdf"
          className="px-2.5 py-1 rounded-xl border border-line text-slate-700 dark:text-slate-200 bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1 active:scale-95"
        >
          <FileDown className="w-3.5 h-3.5" /> PDF
        </button>
        <ChallanEditButton challan={challan} />
        {onReturnGoods && po && isDeliveredChallan(challan) && (
          <button
            type="button"
            onClick={() => onReturnGoods(po.id, challan.id)}
            className="px-2.5 py-1 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 bg-surface hover:bg-rose-500/10 text-xs font-semibold flex items-center gap-1 active:scale-95"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Return to vendor
          </button>
        )}
        <DeleteEntryButton kind="challan" record={challan as unknown as { id: string } & Record<string, unknown>} />
        <ChallanStatusBadge status={challan.status} />
      </div>
      <PendingChallanEdit challan={challan} />
      <ChallanEditHistory challan={challan} />
    </li>
  );
}

/**
 * Challans grouped by the PO they fulfil, like the PO list is grouped by requirement. Each PO shows its
 * delivery matrix (ordered / sent / in transit / received / still to send) and every challan raised against it.
 */
export function ChallanList({ onNewChallan, onMergeChallan, onRaisePO, onReturnGoods, focusChallanId, onFocusHandled }: ChallanListProps) {
  const { currentUser } = useAuth();
  const canReturnGoods = Boolean(onReturnGoods) && currentUser.role !== 'site_engineer' && !isViewOnly(currentUser);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [highlightedChallanId, setHighlightedChallanId] = useState<string | null>(null);
  const sort = useListSort(PO_SORT_COLUMNS, 'date');
  // Vendor challans (by PO) or challans from the store (Sunny, 20 Dec; Bala 19 Dec: store challans under "Challan" too)
  const [view, setView] = useState<'vendor' | 'store'>('vendor');

  const clearFilters = useRef<() => void>(() => {});

  // A notice about a challan opens its PO and scrolls to it; "Challan due" names the PO itself
  useEffect(() => {
    if (!focusChallanId) return;
    const poId =
      dbStore.getChallans().find((c) => c.id === focusChallanId)?.po_id ??
      (dbStore.getPOs().some((p) => p.id === focusChallanId) ? focusChallanId : undefined);
    let frame = 0;
    const focused = dbStore.getChallans().find((c) => c.id === focusChallanId);
    const t = setTimeout(() => {
      clearFilters.current();
      setView(focused && !focused.po_id ? 'store' : 'vendor');
      if (poId) setExpanded((prev) => new Set(prev).add(poId));
      setHighlightedChallanId(focusChallanId);
      frame = requestAnimationFrame(() => {
        (document.getElementById(`challan-row-${focusChallanId}`) ?? document.getElementById(`challan-po-${focusChallanId}`))?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
        onFocusHandled?.();
      });
    }, 0);
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(frame);
    };
  }, [focusChallanId, onFocusHandled]);

  const allUsers = dbStore.getUsers();
  const stageOf = poStageLookup(getLifecycleRecords());
  const ownerOf = creditorOwnerLookup(dbStore.getVendors());
  const allPOs = dbStore
    .getPOs()
    // Received POs stay listed for their challan history; "Challan not required" and diesel POs never take one.
    .filter((po) => po.challan_required !== false && !dbStore.isDirectBill(po) && po.status !== 'Pending Approval' && po.status !== 'Cancelled')
    .filter((po) => isPOVisibleToUser(po, currentUser, allUsers));
  const challans = sortRows(
    dbStore.getChallans().filter((c) => isChallanVisibleToUser(c, currentUser)),
    CHALLAN_DATE_COLUMN,
    'desc'
  );
  const inTransitCount = challans.filter((c) => c.status === 'Dispatched').length;
  const hoIds = headOfficeSiteIds(dbStore.getSites());
  const allStoreChallans = challans.filter((c) => challanSource(c, hoIds) === 'store');
  const challansByPO = indexBy(challans, (c) => c.po_id);

  // The same filters as the PO, GRN and Invoice lists; both views open with every date, so nothing still to send hides
  const poFilter = useListFilter(
    allPOs,
    (po) => ({
      owner: ownerOf(po.vendor_id, po.vendor_name),
      party: po.vendor_name,
      site: po.site_name,
      materials: poMaterials(po),
      status: stageOf(po),
      text: [po.po_number, po.vendor_name, po.site_name, ...po.items.map((i) => i.item_name), ...(challansByPO.get(po.id) ?? []).map((c) => c.challan_number)],
    }),
    poDateOf
  );
  const storeFilter = useListFilter(
    allStoreChallans,
    (c) => ({
      site: c.site_to_name,
      materials: [...new Set(c.lines.map((l) => l.item_name))],
      status: challanStatusLabel(c.status),
      text: [c.challan_number, c.po_number, c.requirement_id, c.site_to_name, c.vehicle_number, c.taken_by_name, ...c.lines.map((l) => l.item_name)],
    }),
    (c) => c.challan_date || c.date || c.created_at
  );
  useEffect(() => {
    clearFilters.current = () => {
      poFilter.clear();
      storeFilter.clear();
    };
  });
  const pos = sort.apply(poFilter.rows);
  const focusedPOId = highlightedChallanId ? (dbStore.getChallanById(highlightedChallanId)?.po_id ?? highlightedChallanId) : null;
  const pagedPOs = usePagedRows(pos, `${poFilter.key} ${sort.key} ${sort.direction}`, focusedPOId ? (po) => po.id === focusedPOId : undefined);
  const storeChallans = storeFilter.rows;
  const stockRates = view === 'store' ? dbStore.stockRates() : undefined;
  const pagedStore = usePagedRows(storeChallans, storeFilter.key, highlightedChallanId ? (c) => c.id === highlightedChallanId : undefined);
  const tabClass = (on: boolean) =>
    `px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border ${
      on ? 'bg-teal-600 text-white border-teal-600' : 'bg-surface text-slate-700 dark:text-slate-200 border-line hover:bg-slate-50 dark:hover:bg-slate-800'
    }`;

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="space-y-4">
      <PendingChallanEditsPanel />
      <div role="tablist" aria-label="Challans by source" className="flex flex-wrap gap-2">
        <button type="button" role="tab" aria-selected={view === 'vendor'} data-testid="challan-view-vendor" onClick={() => setView('vendor')} className={tabClass(view === 'vendor')}>
          <Truck className="w-3.5 h-3.5" aria-hidden="true" /> From vendors (by PO)
        </button>
        <button type="button" role="tab" aria-selected={view === 'store'} data-testid="challan-view-store" onClick={() => setView('store')} className={tabClass(view === 'store')}>
          <Warehouse className="w-3.5 h-3.5" aria-hidden="true" /> From store ({allStoreChallans.length})
        </button>
      </div>
      {view === 'store' ? (
        <ListFilterBar key="store" filter={storeFilter} testId="store-challan" placeholder="Search challan, requirement, site, vehicle or item" anyDate />
      ) : (
        <ListFilterBar key="vendor" filter={poFilter} testId="challan" placeholder="Search PO, challan, party, site or material" anyDate />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center gap-1.5">
          <Truck className="w-3.5 h-3.5" /> {inTransitCount} in transit
        </span>
        {!dbStore.isViewOnlyDevice() && (
<button
          type="button"
          onClick={onMergeChallan}
          data-testid="challan-several-pos"
          className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> One challan for several POs
        </button>
)}
        {!dbStore.isViewOnlyDevice() && (
<button
          type="button"
          onClick={() => onNewChallan(null)}
          className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700"
        >
          Standalone challan
        </button>
)}
        <IssueFromStoreButton onRaisePO={onRaisePO} />
      </div>

      {view === 'store' ? (
        storeChallans.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
            {allStoreChallans.length > 0
              ? 'No challan from the store matches these filters.'
              : 'No challan from the store yet. Issues from Head Office stock show here, as well as on their requirement.'}
          </p>
        ) : (
          <>
          <ul className="space-y-2" data-testid="store-challan-list">
            {pagedStore.rows.map((challan) => (
              <ChallanRow
                key={challan.id}
                challan={challan}
                po={challan.po_id ? dbStore.getPOs().find((p) => p.id === challan.po_id) : undefined}
                highlighted={highlightedChallanId === challan.id}
                rates={stockRates}
              />
            ))}
          </ul>
          <ShowMore paged={pagedStore} className="rounded-xl border border-line bg-surface" />
          </>
        )
      ) : pos.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          {allPOs.length > 0 ? 'No PO matches these filters.' : 'No issued POs yet. Once a PO is issued, you can raise challans against it here.'}
        </p>
      ) : (
        <>
        <SortMenu sort={sort} />
        <ul className="space-y-3">
          {pagedPOs.rows.map((po) => {
            const matrix = dbStore.getPODeliveryMatrix(po.id);
            const net = expanded.has(po.id) ? dbStore.getPONetPosition(po.id) : null;
            const hasReturns = Boolean(net && net.returnCount > 0);
            const poChallans = challansByPO.get(po.id) ?? [];
            const totalOrdered = matrix.reduce((sum, row) => sum + row.ordered, 0);
            const totalSent = matrix.reduce((sum, row) => sum + Math.min(row.sent, row.ordered), 0);
            const percentSent = totalOrdered > 0 ? Math.round((totalSent / totalOrdered) * 100) : 0;
            const nothingLeft = matrix.every((row) => row.outstandingToSend <= 0);
            const isOpen = expanded.has(po.id);

            return (
              <li
                key={po.id}
                id={`challan-po-${po.id}`}
                className={`rounded-2xl border bg-surface shadow-xs overflow-hidden ${highlightedChallanId === po.id ? 'border-teal-500 ring-2 ring-teal-500/40' : 'border-line'}`}
              >
                {/* Phone: PO and stage on top, the sent bar and New challan below. Wider screens: one row. */}
                <div className="p-3.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 sm:flex sm:flex-wrap sm:justify-between sm:gap-3">
                  <button type="button" onClick={() => toggle(po.id)} className="max-sm:order-1 flex items-center gap-2 text-left min-w-0" aria-expanded={isOpen}>
                    {isOpen ? <ChevronDown className="w-4 h-4 text-teal-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-teal-600 dark:text-teal-400 text-sm block">{po.po_number}</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">
                        {po.vendor_name} • {po.site_name}
                      </span>
                    </div>
                  </button>
                  <div className="contents sm:flex sm:items-center sm:gap-3">
                    <div className="max-sm:order-3 w-full sm:w-32">
                      <div className="flex justify-between text-xs font-bold text-slate-500 mb-0.5">
                        <span>Sent</span>
                        <span>{percentSent}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-elevated overflow-hidden">
                        <div className="h-full bg-teal-600 dark:bg-teal-400" style={{ width: `${Math.min(100, percentSent)}%` }} />
                      </div>
                    </div>
                    <span className="max-sm:order-2 justify-self-end">
                      <StageBadge stage={stageOf(po)} />
                    </span>
                    <POCheckButton po={po} className="max-sm:order-5 px-3 py-1.5 rounded-xl border border-line bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 active:scale-95" />
                    {!dbStore.isViewOnlyDevice() && (
<button
                      type="button"
                      disabled={nothingLeft}
                      onClick={() => onNewChallan(po)}
                      className="max-sm:order-4 px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1 active:scale-95"
                    >
                      <Plus className="w-3.5 h-3.5" /> New challan
                    </button>
)}
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-line p-3.5 space-y-4 bg-slate-50/60 dark:bg-elevated/30">
                    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-elevated/60">
                            <th className="p-2.5">Item</th>
                            <th className="p-2.5 text-right">Ordered</th>
                            <th className="p-2.5 text-right">Sent</th>
                            <th className="p-2.5 text-right">In transit</th>
                            <th className="p-2.5 text-right">Received</th>
                            {hasReturns && <th className="p-2.5 text-right">Returned</th>}
                            {hasReturns && <th className="p-2.5 text-right">Net kept</th>}
                            <th className="p-2.5 text-right">Outstanding to send</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                          {matrix.map((row) => (
                            <tr key={row.lineId}>
                              <td className="p-2.5 font-semibold text-slate-800 dark:text-slate-100">{row.itemName}</td>
                              <td className="p-2.5 text-right font-mono">{row.ordered} {row.unit}</td>
                              <td className="p-2.5 text-right font-mono">{formatQty(row.sent)}</td>
                              <td className="p-2.5 text-right font-mono text-blue-600 dark:text-blue-400">{row.inTransit}</td>
                              <td className="p-2.5 text-right font-mono text-emerald-600 dark:text-emerald-400">{formatQty(row.received)}</td>
                              {hasReturns && (
                                <td className="p-2.5 text-right font-mono text-rose-600 dark:text-rose-400">
                                  {net?.lines.find((l) => l.lineId === row.lineId)?.returned ?? 0}
                                </td>
                              )}
                              {hasReturns && (
                                <td className="p-2.5 text-right font-mono font-bold">{net?.lines.find((l) => l.lineId === row.lineId)?.net ?? 0}</td>
                              )}
                              <td className={`p-2.5 text-right font-mono font-bold ${row.outstandingToSend > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                                {formatQty(row.outstandingToSend)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="space-y-2">
                      <span className="text-xs font-bold text-slate-500">
                        Challans ({poChallans.length})
                      </span>
                      {poChallans.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">No challan raised against this PO yet.</p>
                      ) : (
                        <ul className="space-y-2">
                          {poChallans.map((challan) => (
                            <ChallanRow
                              key={challan.id}
                              challan={challan}
                              po={po}
                              highlighted={highlightedChallanId === challan.id}
                              onReturnGoods={canReturnGoods ? onReturnGoods : undefined}
                            />
                          ))}
                        </ul>
                      )}
                    </div>

                    {net && net.returns.length > 0 && (
                      <div className="space-y-2">
                        <span className="text-xs font-bold text-slate-500">Returned to vendor ({net.returns.length})</span>
                        <ul className="space-y-2">
                          {net.returns.map((r) => (
                            <li key={r.id} className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <span className="font-mono font-bold text-rose-600 dark:text-rose-400">{r.debit_note_number ?? r.return_number}</span>
                                <span className="text-xs text-slate-500 dark:text-slate-400 block">
                                  {formatDate(r.date)} • {r.lines.map((l) => `${l.item_name} ${l.qty_returned}`).join(', ')}
                                  {r.vendor_return_challan_number ? ` • Return challan ${r.vendor_return_challan_number}` : ''}
                                </span>
                              </div>
                              <span className="font-mono font-bold text-rose-600 dark:text-rose-400">-{formatINR(r.debit_note_amount)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <ShowMore paged={pagedPOs} className="rounded-xl border border-line bg-surface" />
        </>
      )}
    </div>
  );
}
