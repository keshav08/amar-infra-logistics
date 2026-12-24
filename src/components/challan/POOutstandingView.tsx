'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { sortAZ, sortNamesAZ } from '@/lib/sort-az';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';
import { useToast } from '@/context/ToastContext';
import {
  Clock,
  Search,
  Send,
} from 'lucide-react';
import { dateColumn, numberColumn, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import { poDateOf } from '@/lib/step-dates';
import { formatQty, subtractQty, sumQty } from '@/lib/amounts';
import { useAuth } from '@/context/AuthContext';
import { dispatchReminderText, lastReminder, whatsAppLink, whatsAppNumber } from '@/lib/dispatch-reminder';
import { formatRelativeTime } from '@/lib/utils';

interface OutstandingRow {
  poId: string;
  poNumber: string;
  siteId: string;
  siteName: string;
  vendorId: string;
  vendorName: string;
  itemName: string;
  unit: string;
  requiredQty: number;
  cumulativeSentQty: number;
  outstandingQty: number;
  stockQty: number;
  poDate: string;
}

/** How the outstanding lines can be sorted: by their PO's date (newest first) unless a header or the phone menu says otherwise. */
const OUTSTANDING_SORT_COLUMNS: SortColumn<OutstandingRow>[] = [
  dateColumn('date', 'PO Date', (r) => r.poDate),
  textColumn('po', 'PO Ref', (r) => r.poNumber),
  textColumn('party', 'Party Name', (r) => r.vendorName),
  textColumn('site', 'Delivery Site', (r) => r.siteName),
  textColumn('item', 'Item Description', (r) => r.itemName),
  numberColumn('required', 'Required (PO)', (r) => r.requiredQty),
  numberColumn('sent', 'Sent So Far', (r) => r.cumulativeSentQty),
  numberColumn('pending', 'Pending O/S', (r) => r.outstandingQty),
  numberColumn('stock', 'Stock', (r) => r.stockQty),
];

interface POOutstandingViewProps {
  onSelectPO?: (poId: string) => void;
}

export function POOutstandingView({ onSelectPO }: POOutstandingViewProps) {
  const { isDateInRange, presetLabel } = usePeriodFilter();
  const { showToast } = useToast();

  const [selectedSiteId, setSelectedSiteId] = useState<string>('all');
  const [selectedParty, setSelectedParty] = useState<string>('all');
  const [selectedItem, setSelectedItem] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const { currentUser } = useAuth();
  const sort = useListSort(OUTSTANDING_SORT_COLUMNS, 'date');

  const sites = dbStore.getSites();
  const allPOs = dbStore.getPOs();
  const allChallans = dbStore.getChallans();

  // Calculate pending-to-send items grouped by PO line
  const outstandingRows: OutstandingRow[] = [];

  allPOs.forEach((po) => {
    if (po.status === 'Cancelled' || po.status === 'Pending Approval' || po.challan_required === false || dbStore.isDirectBill(po)) return;
    if (!isDateInRange(poDateOf(po))) return;

    const poChallans = allChallans.filter((c) => c.po_id === po.id && c.status !== 'Rejected');
    const matrix = dbStore.getPODeliveryMatrix(po.id);

    po.items.forEach((item) => {
      const matrixLine = matrix.find((row) => row.lineId === item.id);
      const sent = matrixLine?.sent ?? 0;
      const outstanding = matrixLine?.outstandingToSend ?? Math.max(0, subtractQty(item.quantity, sent));
      const rec = sumQty(
        poChallans
          .flatMap((c) => c.lines)
          .filter((l) => l.po_line_id === item.id || l.item_name === item.item_name)
          .map((l) => l.qty_received_shop)
      );
      const stock = Math.max(0, subtractQty(rec, matrixLine?.leftShop ?? 0));

      // Only lines that still have quantity left to send belong on the dispatch desk
      if (outstanding > 0) {
        outstandingRows.push({
          poId: po.id,
          poNumber: po.po_number,
          siteId: po.site_id,
          siteName: po.site_name,
          vendorId: po.vendor_id,
          vendorName: po.vendor_name,
          itemName: item.item_name,
          unit: item.unit,
          requiredQty: item.quantity,
          cumulativeSentQty: sent,
          outstandingQty: outstanding,
          stockQty: stock,
          poDate: poDateOf(po),
        });
      }
    });
  });

  // Filter rows
  const filteredRows = sort.apply(outstandingRows).filter((r) => {
    const matchSite = selectedSiteId === 'all' || r.siteId === selectedSiteId;
    const matchParty = selectedParty === 'all' || r.vendorName === selectedParty;
    const matchItem = selectedItem === 'all' || r.itemName.toLowerCase().includes(selectedItem.toLowerCase());
    const matchSearch =
      searchQuery === '' ||
      r.poNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.vendorName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.siteName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.itemName.toLowerCase().includes(searchQuery.toLowerCase());
    return matchSite && matchParty && matchItem && matchSearch;
  });

  // Opens WhatsApp to the party with every line of the PO still to dispatch, and keeps the reminder on the PO
  const handleSendReminder = (row: OutstandingRow) => {
    const po = allPOs.find((p) => p.id === row.poId);
    if (!po) return;
    const lines = outstandingRows.filter((r) => r.poId === row.poId);
    const text = dispatchReminderText(po, lines);
    window.open(whatsAppLink(po.vendor_phone, text), '_blank', 'noopener');
    try {
      dbStore.recordDispatchReminder(po.id, currentUser);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'The reminder was not recorded.', 'error');
      return;
    }
    showToast(
      whatsAppNumber(po.vendor_phone)
        ? `WhatsApp opened for ${po.vendor_name}. Press send there to deliver the reminder.`
        : `${po.vendor_name} has no mobile number saved: pick their chat in WhatsApp.`,
      'info'
    );
  };

  // Distinct parties and items for filter dropdowns
  const parties = sortNamesAZ(Array.from(new Set(allPOs.map((p) => p.vendor_name))));
  const items = sortNamesAZ(Array.from(new Set(outstandingRows.map((r) => r.itemName))));

  return (
    <div className="space-y-4 text-slate-800 dark:text-slate-100">
      {/* Top Banner & Filter Strip */}
      <div className="bg-surface border border-line rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center font-bold">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base">PO Outstanding Deliveries</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live pending-to-send lines tracked across active Purchase Orders &amp; Challans
              </p>
            </div>
          </div>
          <div className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 self-start sm:self-auto">
            {filteredRows.length} Lines Pending Dispatch
          </div>
        </div>

        {/* 4 Filter Dropdowns: Site, Party, Item, Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          <div>
            <label className="block text-xs font-bold text-slate-400 mb-1">Filter by Site</label>
            <select
              value={selectedSiteId}
              onChange={(e) => setSelectedSiteId(e.target.value)}
              className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 font-medium"
            >
              <option value="all">All sites</option>
              {sortAZ(sites, (s) => `${s.code} - ${s.name}`).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} - {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-400 mb-1">Filter by Party</label>
            <select
              value={selectedParty}
              onChange={(e) => setSelectedParty(e.target.value)}
              className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 font-medium"
            >
              <option value="all">All Vendors / Parties</option>
              {parties.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-400 mb-1">Filter by Item</label>
            <select
              value={selectedItem}
              onChange={(e) => setSelectedItem(e.target.value)}
              className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 font-medium"
            >
              <option value="all">All Materials</option>
              {items.map((it) => (
                <option key={it} value={it}>
                  {it}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-400 mb-1">Search Keyword</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" />
              <input
                type="text"
                placeholder="Search PO, vendor, site..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-9 pl-8 pr-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-medium"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Outstanding Table */}
      {/* Shown on every screen: the table has no date column, so this is the way back to date order */}
      {filteredRows.length > 0 && <SortMenu sort={sort} />}
      <div className="bg-surface border border-line rounded-2xl shadow-sm overflow-hidden">
        {filteredRows.length === 0 ? (
          <PeriodEmptyState
            message={`No pending deliveries for ${presetLabel} and the current filters.`}
            showAllTime
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left max-md:block">
              <thead className="bg-surface-muted text-slate-600 dark:text-slate-300 border-b border-line max-md:hidden">
                <tr>
                  <SortableTh sort={sort} column="po" className="p-3" />
                  <SortableTh sort={sort} column="party" className="p-3" />
                  <SortableTh sort={sort} column="site" className="p-3" />
                  <SortableTh sort={sort} column="item" className="p-3" />
                  <SortableTh sort={sort} column="required" className="p-3 text-right" />
                  <SortableTh sort={sort} column="sent" className="p-3 text-right" />
                  <SortableTh sort={sort} column="pending" className="p-3 text-right" />
                  <SortableTh sort={sort} column="stock" className="p-3 text-right" />
                  <th className="p-3 font-bold text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 max-md:block">
                {filteredRows.map((r, idx) => {
                  const po = allPOs.find((p) => p.id === r.poId);
                  const reminded = po ? lastReminder(po) : undefined;
                  return (
                    <tr
                      key={idx}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:p-3 max-md:[grid-template-areas:'item_pending'_'party_action'_'po_action']"
                      onClick={() => {
                        if (onSelectPO) onSelectPO(r.poId);
                      }}
                    >
                      <td className="p-3 max-md:p-0 max-md:[grid-area:po] max-md:min-w-0 max-md:truncate font-mono font-bold text-teal-600 dark:text-teal-400">
                        {r.poNumber}
                        <span className="md:hidden font-sans font-normal text-slate-500 dark:text-slate-400">
                          {' '}• sent {r.cumulativeSentQty} of {r.requiredQty} {r.unit}
                        </span>
                      </td>
                      <td className="p-3 max-md:p-0 max-md:[grid-area:party] max-md:min-w-0 max-md:truncate font-semibold text-slate-900 dark:text-slate-100 max-md:font-normal max-md:text-slate-600 max-md:dark:text-slate-300">
                        {r.vendorName}
                        <span className="md:hidden"> • {r.siteName}</span>
                      </td>
                      <td className="p-3 max-md:hidden text-slate-600 dark:text-slate-300">
                        {r.siteName}
                      </td>
                      <td className="p-3 max-md:p-0 max-md:[grid-area:item] max-md:min-w-0 max-md:truncate font-medium max-md:font-bold max-md:text-sm max-md:text-slate-900 max-md:dark:text-slate-100">
                        {r.itemName}
                      </td>
                      <td className="p-3 max-md:hidden text-right font-mono text-slate-600 dark:text-slate-300">
                        {r.requiredQty} {r.unit}
                      </td>
                      <td className="p-3 max-md:hidden text-right font-mono font-bold text-blue-500">
                        {r.cumulativeSentQty} {r.unit}
                      </td>
                      <td className="p-3 max-md:p-0 max-md:[grid-area:pending] text-right font-mono font-black text-amber-500 whitespace-nowrap">
                        {formatQty(r.outstandingQty)} {r.unit}
                        <span className="md:hidden font-sans font-semibold text-xs text-slate-500 dark:text-slate-400"> pending</span>
                      </td>
                      <td className="p-3 max-md:hidden text-right font-mono text-teal-500">
                        {formatQty(r.stockQty)} {r.unit}
                      </td>
                      <td
                        className="p-3 max-md:p-0 max-md:[grid-area:action] max-md:self-center max-md:justify-self-end text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!dbStore.isViewOnlyDevice() && (
<button
                          onClick={() => handleSendReminder(r)}
                          title={reminded ? `Last reminded ${formatRelativeTime(reminded.at)} by ${reminded.by_name}` : 'Send the party a WhatsApp reminder'}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 mx-auto transition-all ${
                            reminded
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20'
                              : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-sm'
                          }`}
                        >
                          <Send className="w-3 h-3" />
                          <span>{reminded ? 'Remind again' : 'Send Reminder'}</span>
                        </button>
)}
                        {reminded && (
                          <span className="block mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatRelativeTime(reminded.at)} · {reminded.by_name}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

