'use client';

import React, { useState, useMemo } from 'react';
import { formatINR, formatDate } from '@/lib/utils';
import {
  ageingBucket,
  bucketOutstanding,
  oldestOpenAgeingDays,
  outstandingAmountOf,
  paidAmountOf,
} from '@/lib/finance';
import { generatePaymentAdvicePDF } from '@/lib/pdf-generator';
import { PaymentRecord, PurchaseOrder, VendorMaster, CompanySettings } from '@/types';
import { ActiveTab } from '../layout/BottomNav';
import { Search, ChevronRight, ChevronDown, Download } from 'lucide-react';

interface CreditorBalanceRow {
  partyId: string;
  partyName: string;
  gstin: string;
  material: string;
  destinationSites: string[];
  billedAmount: number;
  paidAmount: number;
  balanceOS: number;
  ageingDays: number;
  ageingCategory: '0-30' | '31-60' | '61+';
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

interface OwnerCreditorsTabProps {
  allPayments: PaymentRecord[];
  allVendors: VendorMaster[];
  allPOs: PurchaseOrder[];
  company: CompanySettings;
  presetLabel: string;
  totalOutstandingPayables: number;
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
  isDateInRange,
  onNavigateTab,
}: OwnerCreditorsTabProps) {
  const [creditorsViewMode, setCreditorsViewMode] = useState<'party' | 'material'>('party');
  const [creditorsSubTab, setCreditorsSubTab] = useState<'outstanding' | 'paid'>('outstanding');
  const [creditorSearch, setCreditorSearch] = useState<string>('');
  const [creditorAgeingFilter, setCreditorAgeingFilter] = useState<'all' | '0-30' | '31-60' | '61+'>('all');
  const [expandedCreditorId, setExpandedCreditorId] = useState<string | null>(null);

  const creditorRows = useMemo(() => {
    const partyMap: Record<string, CreditorBalanceRow> = {};

    allPayments.forEach((pay) => {
      const vId = pay.vendor_id || pay.vendor_name;
      const vName = pay.vendor_name || 'Vendor Partner';
      const vendorObj = allVendors.find((v) => v.id === vId || v.name === vName);
      const gstin = vendorObj?.gstin || '22AAACI9988D1ZP';
      const material = pay.item_name || vendorObj?.category || 'General Materials';
      const site = pay.site_name || 'Project Site';

      if (!partyMap[vName]) {
        partyMap[vName] = {
          partyId: vId,
          partyName: vName,
          gstin,
          material,
          destinationSites: [],
          billedAmount: 0,
          paidAmount: 0,
          balanceOS: 0,
          ageingDays: 0,
          ageingCategory: '0-30',
          invoices: [],
        };
      }

      if (!partyMap[vName].destinationSites.includes(site)) {
        partyMap[vName].destinationSites.push(site);
      }

      const billed = pay.amount_to_pay;
      const paid = paidAmountOf(pay);
      const balance = outstandingAmountOf(pay);

      partyMap[vName].billedAmount += billed;
      partyMap[vName].paidAmount += paid;
      partyMap[vName].balanceOS += balance;

      partyMap[vName].invoices.push({
        id: pay.id,
        invoiceNumber: pay.invoice_number || `INV-${pay.id.substring(0, 6)}`,
        date: pay.bill_date || pay.created_at,
        poNumber: pay.po_number || 'PO-2026-GEN',
        siteName: site,
        amount: billed,
        paid,
        balance,
        status: pay.status,
      });
    });

    // Each party ages by its oldest bill that still has a balance.
    const now = new Date();
    Object.values(partyMap).forEach((row) => {
      row.ageingDays = oldestOpenAgeingDays(
        row.invoices.map((inv) => ({ date: inv.date, balance: inv.balance })),
        now
      );
      row.ageingCategory = ageingBucket(row.ageingDays);
    });

    return Object.values(partyMap);
  }, [allPayments, allVendors]);

  const ageingTotals = useMemo(
    () =>
      bucketOutstanding(
        allPayments.map((p) => ({ date: p.bill_date || p.created_at, balance: outstandingAmountOf(p) }))
      ),
    [allPayments]
  );

  const filteredCreditors = useMemo(() => {
    return creditorRows.filter((row) => {
      if (creditorAgeingFilter !== 'all' && row.ageingCategory !== creditorAgeingFilter) return false;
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
  }, [creditorRows, creditorAgeingFilter, creditorSearch]);

  const creditorsByMaterial = useMemo(() => {
    const matMap: Record<
      string,
      {
        material: string;
        totalBalance: number;
        parties: Array<{ name: string; balance: number; sites: string[] }>;
        allSites: string[];
      }
    > = {};

    creditorRows.forEach((row) => {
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
  }, [creditorRows]);

  const paidBillsInPeriod = useMemo(() => {
    return allPayments
      .filter((p) => p.status === 'Paid' && isDateInRange(p.payment_date || p.created_at))
      .sort(
        (a, b) =>
          new Date(b.payment_date || b.created_at).getTime() -
          new Date(a.payment_date || a.created_at).getTime()
      );
  }, [allPayments, isDateInRange]);

  return (
    <div className="space-y-6">
      {/* Sub-header Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] p-4 sm:p-5 rounded-2xl">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A]">
            <button
              type="button"
              onClick={() => setCreditorsSubTab('outstanding')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all ${
                creditorsSubTab === 'outstanding'
                  ? 'bg-white dark:bg-[#0F1D33] text-teal-600 dark:text-teal-400 shadow-sm'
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
                  ? 'bg-white dark:bg-[#0F1D33] text-teal-600 dark:text-teal-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Paid Bills History
            </button>
          </div>

          {creditorsSubTab === 'outstanding' && (
            <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A]">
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
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          {creditorsSubTab === 'outstanding' && (
            <select
              aria-label="Filter creditors by ageing"
              value={creditorAgeingFilter}
              onChange={(e) => setCreditorAgeingFilter(e.target.value as 'all' | '0-30' | '31-60' | '61+')}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs font-bold text-slate-900 dark:text-slate-100"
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
          {/* Ageing Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
              <span className="text-xs text-slate-500 font-medium">Total Creditors O/S</span>
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                {formatINR(totalOutstandingPayables, true)}
              </div>
              <span className="text-[10px] text-slate-400">All vendors ledger balance</span>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                0 - 30 Days (Current)
              </span>
              <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {formatINR(ageingTotals['0-30'], true)}
              </div>
              <span className="text-[10px] text-slate-400">Within payment terms</span>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
              <span className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                31 - 60 Days (Due)
              </span>
              <div className="text-lg font-bold text-blue-600 dark:text-blue-400 mt-1 tabular-nums">
                {formatINR(ageingTotals['31-60'], true)}
              </div>
              <span className="text-[10px] text-slate-400">Due for director clearance</span>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
              <span className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                61+ Days (Overdue)
              </span>
              <div className="text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
                {formatINR(ageingTotals['61+'], true)}
              </div>
              <span className="text-[10px] text-slate-400">Priority release needed</span>
            </div>
          </div>

          {/* View Mode: Party View vs Material View */}
          {creditorsViewMode === 'party' ? (
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-slate-600 dark:text-slate-300">
                      <th className="p-3.5 font-bold">Party Name</th>
                      <th className="p-3.5 font-bold">Material</th>
                      <th className="p-3.5 font-bold">Destination Site(s)</th>
                      <th className="p-3.5 font-bold">Billed (₹)</th>
                      <th className="p-3.5 font-bold">Paid (₹)</th>
                      <th className="p-3.5 font-bold">Balance O/S (₹)</th>
                      <th className="p-3.5 font-bold">Ageing</th>
                      <th className="p-3.5 font-bold text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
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
                              className="cursor-pointer hover:bg-slate-50/50 dark:hover:bg-[#162744]/40 transition-colors"
                            >
                              <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                                <div>{row.partyName}</div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  {row.gstin}
                                </div>
                              </td>
                              <td className="p-3.5">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                                  {row.material}
                                </span>
                              </td>
                              <td className="p-3.5">
                                <div className="flex flex-wrap gap-1">
                                  {row.destinationSites.map((siteName, sIdx) => (
                                    <span
                                      key={sIdx}
                                      className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#162744] text-[10px] font-semibold text-slate-700 dark:text-slate-300"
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
                              </td>
                              <td className="p-3.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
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
                              <tr className="bg-slate-50/70 dark:bg-[#162744]/70">
                                <td colSpan={8} className="p-4">
                                  <div className="space-y-2">
                                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                                      Invoice Ledger Breakdown for {row.partyName}
                                    </div>
                                    <div className="overflow-x-auto">
                                      <table className="w-full text-xs">
                                        <thead>
                                          <tr className="text-slate-500 text-[11px] border-b border-slate-200 dark:border-[#22365A]">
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
                                        <tbody className="divide-y divide-slate-200/50 dark:divide-[#22365A]/50">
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
                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600">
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
                                                  className="px-2 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white font-bold text-[10px]"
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
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {creditorsByMaterial.map((m, idx) => (
                <div
                  key={idx}
                  className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl p-5 shadow-sm space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                      {m.material} Creditors
                    </span>
                    <span className="text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      {formatINR(m.totalBalance)}
                    </span>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#22365A]">
                    <span className="text-[11px] font-bold text-slate-500">
                      Destination Sites: {m.allSites.join(', ')}
                    </span>
                    <div className="space-y-1.5">
                      {m.parties.map((p, pIdx) => (
                        <div
                          key={pIdx}
                          className="flex items-center justify-between text-xs p-2 rounded-xl bg-slate-50 dark:bg-[#162744]"
                        >
                          <div>
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {p.name}
                            </span>
                            <div className="text-[10px] text-slate-400">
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
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-[#22365A] flex items-center justify-between">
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
                <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-slate-600 dark:text-slate-300">
                  <th className="p-3.5 font-bold">Payment Date</th>
                  <th className="p-3.5 font-bold">Party Name</th>
                  <th className="p-3.5 font-bold">PO / Invoice Ref</th>
                  <th className="p-3.5 font-bold">Destination Site</th>
                  <th className="p-3.5 font-bold">Amount Paid (₹)</th>
                  <th className="p-3.5 font-bold">Mode &amp; UTR</th>
                  <th className="p-3.5 font-bold text-right">Payment Advice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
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
                      className="hover:bg-slate-50/50 dark:hover:bg-[#162744]/40 transition-colors"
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
                        <div className="text-[10px] text-slate-400 font-mono">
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

