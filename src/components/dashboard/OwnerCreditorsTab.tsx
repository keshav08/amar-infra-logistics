'use client';

import { PartyCreditDays } from '@/components/payment/PartyCreditDays';
import React, { useState } from 'react';
import { formatINR, formatDate, toLocalDateKey } from '@/lib/utils';
import { ageingBucket, oldestOpenAgeingDays, type CreditorsLedger } from '@/lib/finance';
import { sumMoney, subtractMoney } from '@/lib/amounts';
import { creditorBillStatus, creditorTotals, creditorsCsv, creditorsPdf } from '@/lib/creditors-list';
import { PAYMENT_STATUS_FILTERS, paymentStatusFilterLabel } from '@/lib/payment-ledger';
import { downloadCsv } from '@/lib/csv-export';
import { compareAZ } from '@/lib/sort-az';
import { generatePaymentAdvicePDF } from '@/lib/pdf-generator';
import { PaymentRecord, PurchaseOrder, VendorMaster, CompanySettings } from '@/types';
import { ActiveTab } from '../layout/BottomNav';
import { Search, ChevronRight, ChevronDown, Download, FileText } from 'lucide-react';
import { dateColumn, numberColumn, textColumn, useListSort, waitingColumn, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';

interface CreditorBalanceRow {
  partyId: string;
  partyName: string;
  gstin: string;
  /** The vendor's creditor owner, if it has one. */
  owner?: string;
  material: string;
  destinationSites: string[];
  billedAmount: number;
  paidAmount: number;
  balanceOS: number;
  /** What the vendor owes back for goods returned after its bills were paid. */
  credit: number;
  creditNotes: string[];
  /** Advances approved and still to pay: part of the balance, not of what was billed (client 11 Dec, item 1). */
  advanceToPay: number;
  ageingDays: number;
  ageingCategory: '0-30' | '31-60' | '61+';
  /** The vendor's latest bill: the list opens newest first by it. */
  latestBillDate?: string;
  /** The vendor's oldest bill still unpaid, for "Longest waiting". */
  oldestOpenBillDate?: string;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    date: string;
    poNumber: string;
    siteName: string;
    amount: number;
    paid: number;
    balance: number;
    status: string;
  }>;
}

/** Vendors owed: largest balance first (the ledger's own order) unless a header says otherwise. */
const CREDITOR_SORT_COLUMNS: SortColumn<CreditorBalanceRow>[] = [
  dateColumn('date', 'Latest bill', (row) => row.latestBillDate),
  waitingColumn((row) => row.oldestOpenBillDate),
  textColumn('party', 'Party Name', (row) => row.partyName),
  textColumn('material', 'Material', (row) => row.material),
  textColumn('sites', 'Destination Site(s)', (row) => row.destinationSites.join(', ')),
  numberColumn('billed', 'Billed (₹)', (row) => row.billedAmount),
  numberColumn('paid', 'Paid (₹)', (row) => row.paidAmount),
  numberColumn('balance', 'Balance O/S (₹)', (row) => row.balanceOS),
  // The ageing bucket shown, in the finer order of the days behind it (oldest first on the first tap)
  numberColumn('ageing', 'Ageing', (row) => row.ageingDays),
];

/** Paid bills: newest payment first unless a header says otherwise. */
const PAID_BILL_SORT_COLUMNS: SortColumn<PaymentRecord>[] = [
  dateColumn('date', 'Payment Date', (pay) => pay.payment_date || pay.created_at),
  textColumn('party', 'Party Name', (pay) => pay.vendor_name),
  textColumn('ref', 'PO / Invoice Ref', (pay) => pay.po_number || 'PO-2026-GEN'),
  textColumn('site', 'Destination Site', (pay) => pay.site_name),
  numberColumn('amount', 'Amount Paid (₹)', (pay) => pay.paid_amount || pay.amount_to_pay),
  textColumn('mode', 'Mode & UTR', (pay) => pay.payment_mode || 'NEFT'),
];

interface OwnerCreditorsTabProps {
  allPayments: PaymentRecord[];
  allVendors: VendorMaster[];
  allPOs: PurchaseOrder[];
  company: CompanySettings;
  presetLabel: string;
  totalOutstandingPayables: number;
  /** The creditors ledger the dashboard worked out: invoiced less settled, by vendor and invoice. */
  creditors: CreditorsLedger;
  isDateInRange: (dateStr?: string) => boolean;
  onNavigateTab: (tab: ActiveTab) => void;
}

export function OwnerCreditorsTab({
  allPayments,
  allVendors,
  allPOs,
  company,
  presetLabel,
  totalOutstandingPayables,
  creditors,
  isDateInRange,
  onNavigateTab,
}: OwnerCreditorsTabProps) {
  const [creditorsViewMode, setCreditorsViewMode] = useState<'party' | 'material'>('party');
  const [creditorsSubTab, setCreditorsSubTab] = useState<'outstanding' | 'paid'>('outstanding');
  const [creditorSearch, setCreditorSearch] = useState<string>('');
  const [creditorAgeingFilter, setCreditorAgeingFilter] = useState<'all' | '0-30' | '31-60' | '61+'>('all');
  const [expandedCreditorId, setExpandedCreditorId] = useState<string | null>(null);
  // The filters of the Payments list (Changes.pdf 7.2): vendor, creditor owner, and the status of the bills
  const [selectedVendor, setSelectedVendor] = useState<string>('all');
  const [selectedOwner, setSelectedOwner] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const creditorSort = useListSort(CREDITOR_SORT_COLUMNS, 'date');
  const paidBillSort = useListSort(PAID_BILL_SORT_COLUMNS, 'date');

  // One row per vendor from the creditors ledger, the rule the dashboard and the Payments screen use: a vendor is
  // owed what they have invoiced less what is settled, and only from their first invoice. Worked out on every render
  // (the store edits records in place, so a memo would keep showing a balance after it was paid).
  // With a status picked, a vendor's row adds up only the bills in that status, and a vendor with none drops out.
  const creditorRows: CreditorBalanceRow[] = creditors.vendors.flatMap((vendor) => {
    const bills = statusFilter === 'all' ? vendor.bills : vendor.bills.filter((b) => creditorBillStatus(b, allPayments) === statusFilter);
    // An advance approved and still to pay is owed, ready to pay (client 11 Dec, item 1)
    const advancesDue = statusFilter === 'all' || statusFilter === 'Approved' ? vendor.advancesDue : [];
    const advanceToPay = sumMoney(advancesDue.map((a) => a.amount));
    if (statusFilter !== 'all' && bills.length === 0 && advancesDue.length === 0) return [];
    const vendorObj = allVendors.find(
      (v) => v.id === vendor.vendorKey || v.name.trim().toLowerCase() === vendor.vendorName.trim().toLowerCase()
    );
    const firstPO = allPOs.find((po) => po.id === bills[0]?.poId);
    const ageingDays = oldestOpenAgeingDays([
      ...bills.map((b) => ({ date: b.date, balance: b.balance })),
      ...advancesDue.map((a) => ({ date: a.date, balance: a.amount })),
    ]);
    const billDates = bills.map((b) => b.date).filter(Boolean).sort();
    const openBillDates = [...bills.filter((b) => b.balance > 0).map((b) => b.date), ...advancesDue.map((a) => a.date)].filter(Boolean).sort();
    const owner = vendorObj?.assigned_owner && vendorObj.assigned_owner !== 'General' ? vendorObj.assigned_owner : undefined;
    return {
      partyId: vendor.vendorKey,
      partyName: vendor.vendorName,
      gstin: vendorObj?.gstin || firstPO?.vendor_gstin || '',
      owner,
      material: vendorObj?.category || firstPO?.items[0]?.category || firstPO?.items[0]?.item_name || 'General Materials',
      destinationSites: [...new Set(bills.map((b) => b.siteName).filter(Boolean))],
      billedAmount: statusFilter === 'all' ? vendor.invoiced : sumMoney(bills.map((b) => b.amount)),
      paidAmount: statusFilter === 'all' ? vendor.settled : sumMoney(bills.map((b) => subtractMoney(b.amount, b.balance))),
      balanceOS: statusFilter === 'all' ? vendor.balance : sumMoney([...bills.map((b) => b.balance), advanceToPay]),
      credit: vendor.credit,
      creditNotes: vendor.creditNotes,
      advanceToPay,
      ageingDays,
      ageingCategory: ageingBucket(ageingDays),
      latestBillDate: billDates[billDates.length - 1],
      oldestOpenBillDate: openBillDates[0],
      invoices: bills.map((bill) => ({
        id: `${bill.poId}|${bill.invoiceNumber}`,
        invoiceNumber: bill.invoiceNumber,
        date: bill.date,
        poNumber: bill.poNumber,
        siteName: bill.siteName,
        amount: bill.amount,
        paid: bill.amount - bill.balance,
        balance: bill.balance,
        status: bill.balance <= 0 ? 'Paid' : bill.balance < bill.amount ? 'Partially Paid' : 'Unpaid',
      })).concat(
        advancesDue.map((a) => ({
          id: `${a.poId}|${a.advanceId}`,
          invoiceNumber: `Advance to pay (${a.advanceId})`,
          date: a.date,
          poNumber: a.poNumber,
          siteName: a.siteName,
          amount: a.amount,
          paid: 0,
          balance: a.amount,
          status: 'Advance to pay',
        }))
      ),
    };
  });

  const ageingTotals = creditors.buckets;

  const filteredCreditors = (() => {
    return creditorSort.apply(creditorRows).filter((row) => {
      if (creditorAgeingFilter !== 'all' && row.ageingCategory !== creditorAgeingFilter) return false;
      if (selectedVendor !== 'all' && row.partyName !== selectedVendor) return false;
      if (selectedOwner !== 'all' && (row.owner ?? '').toLowerCase() !== selectedOwner.toLowerCase()) return false;
      if (
        creditorSearch.trim() &&
        !row.partyName.toLowerCase().includes(creditorSearch.toLowerCase()) &&
        !row.material.toLowerCase().includes(creditorSearch.toLowerCase()) &&
        !row.destinationSites.some((s) => s.toLowerCase().includes(creditorSearch.toLowerCase()))
      ) {
        return false;
      }
      return true;
    });
  })();

  // The Total row, and what the tile says matches the filters: the sums of the vendor rows shown
  const totals = creditorTotals(filteredCreditors);
  const filtersActive = filteredCreditors.length !== creditors.vendors.length || statusFilter !== 'all';
  const vendorNames = [...new Set(creditors.vendors.map((v) => v.vendorName))].sort(compareAZ);
  const ownerNames = [
    ...new Set(
      creditors.vendors.flatMap((vendor) => {
        const owner = allVendors.find(
          (v) => v.id === vendor.vendorKey || v.name.trim().toLowerCase() === vendor.vendorName.trim().toLowerCase()
        )?.assigned_owner;
        return owner && owner !== 'General' ? [owner] : [];
      })
    ),
  ].sort(compareAZ);

  /** The filters the list was taken with, as the PDF heading states them. */
  const filterLabels = () =>
    [
      selectedVendor !== 'all' && `Vendor: ${selectedVendor}`,
      selectedOwner !== 'all' && `Creditor owner: ${selectedOwner}`,
      statusFilter !== 'all' && `Status: ${paymentStatusFilterLabel(statusFilter)}`,
      creditorAgeingFilter !== 'all' && `Ageing: ${creditorAgeingFilter} days`,
      creditorSearch.trim() && `Search: "${creditorSearch.trim()}"`,
    ].filter((label): label is string => Boolean(label));
  const exportFileName = (extension: string) =>
    `AmarInfra_Creditors${selectedOwner !== 'all' ? `_${selectedOwner.replace(/[^A-Za-z0-9]+/g, '_')}` : ''}_${toLocalDateKey(new Date().toISOString())}.${extension}`;
  const handleExportCSV = () => {
    if (filteredCreditors.length === 0) return;
    const { headers, rows } = creditorsCsv(filteredCreditors);
    downloadCsv(exportFileName('csv'), headers, rows);
  };
  const handleExportPDF = () => {
    if (filteredCreditors.length === 0) return;
    try {
      creditorsPdf(filteredCreditors, { filters: filterLabels() }).save(exportFileName('pdf'));
    } catch (err) {
      console.error('Creditors PDF error:', err);
    }
  };

  const creditorsByMaterial = (() => {
    const matMap: Record<
      string,
      {
        material: string;
        totalBalance: number;
        parties: Array<{ name: string; balance: number; sites: string[] }>;
        allSites: string[];
      }
    > = {};

    filteredCreditors.forEach((row) => {
      const mat = row.material.split(' ')[0] || 'General';
      if (!matMap[mat]) {
        matMap[mat] = {
          material: mat,
          totalBalance: 0,
          parties: [],
          allSites: [],
        };
      }
      matMap[mat].totalBalance += row.balanceOS;
      matMap[mat].parties.push({
        name: row.partyName,
        balance: row.balanceOS,
        sites: row.destinationSites,
      });
      row.destinationSites.forEach((s) => {
        if (!matMap[mat].allSites.includes(s)) {
          matMap[mat].allSites.push(s);
        }
      });
    });

    return Object.values(matMap);
  })();

  const paidBillsInPeriod = paidBillSort.apply(
    allPayments.filter((p) => p.status === 'Paid' && isDateInRange(p.payment_date || p.created_at))
  );

  return (
    <div className="space-y-6">
      {/* Sub-header Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-surface border border-line p-4 sm:p-5 rounded-2xl">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-elevated border border-line">
            <button
              type="button"
              onClick={() => setCreditorsSubTab('outstanding')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all ${
                creditorsSubTab === 'outstanding'
                  ? 'bg-surface text-teal-600 dark:text-teal-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Outstanding (Creditors)
            </button>
            <button
              type="button"
              onClick={() => setCreditorsSubTab('paid')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all ${
                creditorsSubTab === 'paid'
                  ? 'bg-surface text-teal-600 dark:text-teal-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Paid Bills History
            </button>
          </div>

          {creditorsSubTab === 'outstanding' && (
            <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-elevated border border-line">
              <button
                type="button"
                onClick={() => setCreditorsViewMode('party')}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all ${
                  creditorsViewMode === 'party'
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Party View
              </button>
              <button
                type="button"
                onClick={() => setCreditorsViewMode('material')}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all ${
                  creditorsViewMode === 'material'
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Material View
              </button>
            </div>
          )}
        </div>

        {/* Filter Search */}
        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400 pointer-events-none" />
            <input
              type="text"
              aria-label="Filter party, material, or site"
              value={creditorSearch}
              onChange={(e) => setCreditorSearch(e.target.value)}
              placeholder="Filter party, material, or site..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-muted border border-line text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          {creditorsSubTab === 'outstanding' && (
            <select
              aria-label="Filter creditors by ageing"
              value={creditorAgeingFilter}
              onChange={(e) => setCreditorAgeingFilter(e.target.value as 'all' | '0-30' | '31-60' | '61+')}
              className="px-3 py-2 rounded-xl bg-surface-muted border border-line text-xs font-bold text-slate-900 dark:text-slate-100"
            >
              <option value="all">All Ageing</option>
              <option value="0-30">0 - 30 Days (Current)</option>
              <option value="31-60">31 - 60 Days (Due)</option>
              <option value="61+">61+ Days (Overdue)</option>
            </select>
          )}
        </div>
      </div>

      {/* Outstanding (Creditors) Content */}
      {creditorsSubTab === 'outstanding' ? (
        <div className="space-y-4">
          {/* The Payments list's filters and exports (Changes.pdf 7.2) */}
          <div className="bg-surface border border-line rounded-2xl p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end" data-testid="creditor-filters">
            <label className="block">
              <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Vendor</span>
              <select value={selectedVendor} onChange={(e) => setSelectedVendor(e.target.value)} className="w-full h-10 sm:h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                <option value="all">All vendors</option>
                {vendorNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Creditor owner</span>
              <select value={selectedOwner} onChange={(e) => setSelectedOwner(e.target.value)} className="w-full h-10 sm:h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                <option value="all">All owners</option>
                {ownerNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Status of the bills</span>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full h-10 sm:h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs font-medium text-slate-900 dark:text-slate-100">
                <option value="all">All statuses</option>
                {PAYMENT_STATUS_FILTERS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={handleExportCSV} disabled={filteredCreditors.length === 0} className="h-10 sm:h-9 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all disabled:opacity-50" title="The list as filtered, with its totals (CSV, opens in Excel)">
                <Download className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                <span>CSV</span>
              </button>
              <button type="button" onClick={handleExportPDF} disabled={filteredCreditors.length === 0} className="h-10 sm:h-9 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all disabled:opacity-50" data-testid="creditors-pdf" title="The list as filtered, with its totals (PDF)">
                <FileText className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
                <span>PDF</span>
              </button>
            </div>
          </div>

          {/* Ageing Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl bg-surface border border-line">
              <span className="text-xs text-slate-500 font-medium">Total Creditors O/S</span>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                {formatINR(totalOutstandingPayables, true)}
              </div>
              <span className="text-xs text-slate-400 block" data-testid="creditors-filter-note">
                {filtersActive ? `${formatINR(totals.balance)} matches your filters` : 'All vendors ledger balance'}
              </span>
            </div>
            <div className="p-4 rounded-xl bg-surface border border-line">
              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                0 - 30 Days (Current)
              </span>
              <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {formatINR(ageingTotals['0-30'], true)}
              </div>
              <span className="text-xs text-slate-400">Within payment terms</span>
            </div>
            <div className="p-4 rounded-xl bg-surface border border-line">
              <span className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                31 - 60 Days (Due)
              </span>
              <div className="text-lg font-bold text-blue-600 dark:text-blue-400 mt-1 tabular-nums">
                {formatINR(ageingTotals['31-60'], true)}
              </div>
              <span className="text-xs text-slate-400">Due for director clearance</span>
            </div>
            <div className="p-4 rounded-xl bg-surface border border-line">
              <span className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                61+ Days (Overdue)
              </span>
              <div className="text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
                {formatINR(ageingTotals['61+'], true)}
              </div>
              <span className="text-xs text-slate-400">Priority release needed</span>
            </div>
          </div>

          {/* View Mode: Party View vs Material View */}
          {creditorsViewMode === 'party' ? (
            <div className="space-y-2">
              {/* The order shows here on every screen: newest bill first, or longest waiting, or a column's */}
              <SortMenu sort={creditorSort} />
              <div className="bg-surface border border-line rounded-2xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-slate-600 dark:text-slate-300">
                        <SortableTh sort={creditorSort} column="party" className="p-3.5" />
                        <SortableTh sort={creditorSort} column="material" className="p-3.5" />
                        <SortableTh sort={creditorSort} column="sites" className="p-3.5" />
                        <SortableTh sort={creditorSort} column="billed" className="p-3.5" />
                        <SortableTh sort={creditorSort} column="paid" className="p-3.5" />
                        <SortableTh sort={creditorSort} column="balance" className="p-3.5" />
                        <SortableTh sort={creditorSort} column="ageing" className="p-3.5" />
                        <th className="p-3.5 font-bold text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                      {filteredCreditors.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="p-8 text-center text-slate-500">
                            No outstanding balances found matching filters.
                          </td>
                        </tr>
                      ) : (
                        filteredCreditors.map((row, idx) => {
                          const isExpanded = expandedCreditorId === row.partyName;
                          return (
                            <React.Fragment key={idx}>
                              <tr
                                onClick={() =>
                                  setExpandedCreditorId(isExpanded ? null : row.partyName)
                                }
                                className="cursor-pointer hover:bg-slate-50/50 dark:hover:bg-elevated/40 transition-colors"
                              >
                                <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                                  <div>{row.partyName}</div>
                                  <div className="text-xs text-slate-400 font-mono">
                                    {row.gstin}
                                  </div>
                                </td>
                                <td className="p-3.5">
                                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                                    {row.material}
                                  </span>
                                </td>
                                <td className="p-3.5">
                                  <div className="flex flex-wrap gap-1">
                                    {row.destinationSites.map((siteName, sIdx) => (
                                      <span
                                        key={sIdx}
                                        className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-elevated text-xs font-semibold text-slate-700 dark:text-slate-300"
                                      >
                                        {siteName}
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td className="p-3.5 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  {formatINR(row.billedAmount)}
                                </td>
                                <td className="p-3.5 font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                  {formatINR(row.paidAmount)}
                                </td>
                                <td className="p-3.5 font-bold tabular-nums text-amber-600 dark:text-amber-400">
                                  {formatINR(row.balanceOS)}
                                  {row.advanceToPay > 0 && (
                                    <div className="text-xs font-semibold text-sky-700 dark:text-sky-300" data-testid="vendor-advance-to-pay">
                                      incl. {formatINR(row.advanceToPay)} advance to pay
                                    </div>
                                  )}
                                  {row.credit > 0 && (
                                    <div
                                      className="text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                                      data-testid="vendor-credit"
                                      title={row.creditNotes.length ? `Owed back on ${row.creditNotes.join(', ')}` : undefined}
                                    >
                                      Vendor owes {formatINR(row.credit)}
                                    </div>
                                  )}
                                </td>
                                <td className="p-3.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                      row.ageingCategory === '61+'
                                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                                        : row.ageingCategory === '31-60'
                                        ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                                        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                    }`}
                                  >
                                    {row.ageingCategory} Days
                                  </span>
                                </td>
                                <td className="p-3.5 text-right">
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    className="text-teal-600 dark:text-teal-400 font-bold text-xs flex items-center gap-1 ml-auto"
                                  >
                                    <span>{isExpanded ? 'Collapse' : 'Invoices'}</span>
                                    {isExpanded ? (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </td>
                              </tr>

                              {isExpanded && (
                                <tr className="bg-slate-50/70 dark:bg-elevated/70">
                                  <td colSpan={8} className="p-4">
                                    <div className="space-y-2">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                          Invoice Ledger Breakdown for {row.partyName}
                                        </div>
                                        {(() => {
                                          const vendor = allVendors.find(
                                            (v) => v.id === row.partyId || v.name.trim().toLowerCase() === row.partyName.trim().toLowerCase()
                                          );
                                          return vendor ? <PartyCreditDays vendor={vendor} /> : null;
                                        })()}
                                      </div>
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-xs">
                                          <thead>
                                            <tr className="text-slate-500 text-xs border-b border-line">
                                              <th className="pb-1">Invoice / PO</th>
                                              <th className="pb-1">Date</th>
                                              <th className="pb-1">Destination Site</th>
                                              <th className="pb-1">Bill Amount</th>
                                              <th className="pb-1">Paid</th>
                                              <th className="pb-1">Balance</th>
                                              <th className="pb-1">Status</th>
                                              <th className="pb-1 text-right">Action</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-200/50 dark:divide-line/50">
                                            {row.invoices.map((inv, iIdx) => (
                                              <tr key={iIdx} className="py-1">
                                                <td className="py-2 font-mono font-bold text-slate-800 dark:text-slate-200">
                                                  {inv.invoiceNumber} / {inv.poNumber}
                                                </td>
                                                <td className="py-2 text-slate-500">
                                                  {formatDate(inv.date)}
                                                </td>
                                                <td className="py-2 text-slate-700 dark:text-slate-300">
                                                  {inv.siteName}
                                                </td>
                                                <td className="py-2 font-mono tabular-nums">
                                                  {formatINR(inv.amount)}
                                                </td>
                                                <td className="py-2 font-mono tabular-nums text-emerald-600">
                                                  {formatINR(inv.paid)}
                                                </td>
                                                <td className="py-2 font-mono tabular-nums font-bold text-amber-600">
                                                  {formatINR(inv.balance)}
                                                </td>
                                                <td className="py-2">
                                                  <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-amber-500/10 text-amber-600">
                                                    {inv.status}
                                                  </span>
                                                </td>
                                                <td className="py-2 text-right">
                                                  <button
                                                    type="button"
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      onNavigateTab('payments');
                                                    }}
                                                    className="px-2 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs"
                                                  >
                                                    Settle Bill
                                                  </button>
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                    {/* The Total row: the sums of the vendors above, the same as the tile and the exports */}
                    {filteredCreditors.length > 0 && (
                      <tfoot className="border-t-2 border-slate-300 dark:border-slate-600 bg-amber-50/70 dark:bg-amber-500/5 font-bold" data-testid="creditors-total-row">
                        <tr>
                          <td colSpan={3} className="p-3.5 text-slate-900 dark:text-slate-100">
                            Total <span className="font-normal text-slate-500 dark:text-slate-400">({totals.rows === 1 ? '1 vendor' : `${totals.rows} vendors`})</span>
                          </td>
                          <td className="p-3.5 font-mono tabular-nums text-slate-800 dark:text-slate-200" data-testid="creditors-total-billed" data-value={totals.billed}>
                            {formatINR(totals.billed)}
                          </td>
                          <td className="p-3.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-400" data-testid="creditors-total-paid" data-value={totals.paid}>
                            {formatINR(totals.paid)}
                          </td>
                          <td className="p-3.5 tabular-nums text-amber-700 dark:text-amber-400" data-testid="creditors-total-balance" data-value={totals.balance}>
                            {formatINR(totals.balance)}
                            {totals.credit > 0 && (
                              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Vendors owe back {formatINR(totals.credit)}</div>
                            )}
                          </td>
                          <td colSpan={2} />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <p className="md:col-span-2 text-xs font-semibold text-slate-600 dark:text-slate-300" data-testid="creditors-material-total">
                Total: {formatINR(totals.balance)} owed to {totals.rows === 1 ? '1 vendor' : `${totals.rows} vendors`}
              </p>
              {creditorsByMaterial.map((m, idx) => (
                <div
                  key={idx}
                  className="bg-surface border border-line rounded-2xl p-5 shadow-sm space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                      {m.material} Creditors
                    </span>
                    <span className="text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      {formatINR(m.totalBalance)}
                    </span>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-line-subtle">
                    <span className="text-xs font-bold text-slate-500">
                      Destination Sites: {m.allSites.join(', ')}
                    </span>
                    <div className="space-y-1.5">
                      {m.parties.map((p, pIdx) => (
                        <div
                          key={pIdx}
                          className="flex items-center justify-between text-xs p-2 rounded-xl bg-surface-muted"
                        >
                          <div>
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {p.name}
                            </span>
                            <div className="text-xs text-slate-400">
                              Delivered to: {p.sites.join(', ')}
                            </div>
                          </div>
                          <span className="font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
                            {formatINR(p.balance)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-surface border border-line rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-line flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Settled Vendor Payments in {presetLabel}
              </h3>
              <p className="text-xs text-slate-500">
                Download verified Payment Advice PDFs with Amar branding
              </p>
            </div>
            <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-bold">
              {paidBillsInPeriod.length} Bills Settled
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-slate-600 dark:text-slate-300">
                  <SortableTh sort={paidBillSort} column="date" className="p-3.5" />
                  <SortableTh sort={paidBillSort} column="party" className="p-3.5" />
                  <SortableTh sort={paidBillSort} column="ref" className="p-3.5" />
                  <SortableTh sort={paidBillSort} column="site" className="p-3.5" />
                  <SortableTh sort={paidBillSort} column="amount" className="p-3.5" />
                  <SortableTh sort={paidBillSort} column="mode" className="p-3.5" />
                  <th className="p-3.5 font-bold text-right">Payment Advice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                {paidBillsInPeriod.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500">
                      No payments settled in the selected period ({presetLabel}).
                    </td>
                  </tr>
                ) : (
                  paidBillsInPeriod.map((pay, idx) => (
                    <tr
                      key={idx}
                      className="hover:bg-slate-50/50 dark:hover:bg-elevated/40 transition-colors"
                    >
                      <td className="p-3.5 text-slate-600 dark:text-slate-400">
                        {formatDate(pay.payment_date || pay.created_at)}
                      </td>
                      <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                        {pay.vendor_name}
                      </td>
                      <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">
                        {pay.po_number || 'PO-2026-GEN'}
                      </td>
                      <td className="p-3.5 text-slate-700 dark:text-slate-300">
                        {pay.site_name}
                      </td>
                      <td className="p-3.5 font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatINR(pay.paid_amount || pay.amount_to_pay)}
                      </td>
                      <td className="p-3.5">
                        <div className="font-mono text-slate-800 dark:text-slate-200">
                          {pay.payment_mode || 'NEFT'}
                        </div>
                        <div className="text-xs text-slate-400 font-mono">
                          Ref: {pay.reference_number || 'UTR-2026-9988'}
                        </div>
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            const dummyPO = allPOs.find((p) => p.id === pay.po_id) || allPOs[0];
                            generatePaymentAdvicePDF(pay, dummyPO, company);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-600 dark:text-teal-400 font-bold text-xs flex items-center gap-1 ml-auto"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

