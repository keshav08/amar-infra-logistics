'use client';

import React, { useState } from 'react';
import { PurchaseOrder, POStatus } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { formatINR, formatDate } from '@/lib/utils';
import { generatePOPDF } from '@/lib/pdf-generator';
import {
  FileSpreadsheet,
  Download,
  Share2,
  Search,
  Building,
  Calendar,
  CheckCircle2,
  Clock,
  History,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';

interface POListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
  onSelectPOForGRN?: (po: PurchaseOrder) => void;
}

export function POList({ onOpenAudit, selectedSiteId, onSelectPOForGRN }: POListProps) {
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const allPOs = dbStore.getPOs(selectedSiteId);

  const filteredPOs = allPOs.filter((po) => {
    const matchStatus = statusFilter === 'all' || po.status === statusFilter;
    const matchSearch =
      searchQuery === '' ||
      po.po_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      po.vendor_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      po.site_name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchStatus && matchSearch;
  });

  const getStatusBadge = (status: POStatus) => {
    switch (status) {
      case 'Issued':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-400 border border-blue-500/30">
            {t('status_issued')}
          </span>
        );
      case 'Partially Received':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse">
            {t('status_partially_received')}
          </span>
        );
      case 'Received':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            {t('status_received')}
          </span>
        );
      case 'Cancelled':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">
            {t('status_cancelled')}
          </span>
        );
    }
  };

  const handleDownloadPDF = (po: PurchaseOrder) => {
    try {
      const doc = generatePOPDF(po);
      doc.save(`${po.po_number}.pdf`);
    } catch (err) {
      console.error('PDF download error:', err);
    }
  };

  const handleShareWhatsApp = (po: PurchaseOrder) => {
    const text = encodeURIComponent(
      `*AMAR INFRA - PURCHASE ORDER ${po.po_number}*\n` +
      `Site: ${po.site_name}\n` +
      `Vendor: ${po.vendor_name}\n` +
      `Material: ${po.items.map((i) => `${i.item_name} (${i.quantity} ${i.unit})`).join(', ')}\n` +
      `Grand Total: ${formatINR(po.grand_total)}\n` +
      `Expected Delivery: ${formatDate(po.delivery_date)}\n` +
      `Incharge: ${po.site_incharge_name} (${po.site_incharge_mobile})\n` +
      `Official computer-generated order by Amar Infrastructure & Logistics.`
    );
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
  };

  return (
    <div className="space-y-4">
      {/* Search and Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-sm">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search PO Number, Vendor, Site..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-11 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
          />
        </div>

        <div className="flex items-center overflow-x-auto gap-1 pb-1 sm:pb-0 scrollbar-none">
          {['all', 'Issued', 'Partially Received', 'Received'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all min-h-[38px] active:scale-95 ${
                statusFilter === st
                  ? 'bg-amber-500 text-slate-950 font-bold shadow'
                  : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-800'
              }`}
            >
              {st === 'all' ? 'All POs' : st}
            </button>
          ))}
        </div>
      </div>

      {/* PO Cards */}
      {filteredPOs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center text-slate-500">
          <p className="text-sm font-medium">No purchase orders found.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPOs.map((po) => (
            <div
              key={po.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-3xl p-4 sm:p-5 shadow-sm hover:shadow-md space-y-3.5 transition-all"
            >
              {/* Header: PO Number & Status */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800/80 pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400">
                      {po.po_number}
                    </span>
                    {po.requirement_id && (
                      <span className="text-[10px] text-slate-500 bg-slate-100 dark:bg-slate-950 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-800">
                        {po.requirement_id}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                    Issued on {formatDate(po.created_at)} by {po.created_by_name}
                  </span>
                </div>
                <div>{getStatusBadge(po.status)}</div>
              </div>

              {/* Vendor & Site Info */}
              <div className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Vendor:</span>
                  <span className="font-bold text-slate-200 truncate max-w-[220px]">
                    {po.vendor_name}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Delivery Site:</span>
                  <span className="font-semibold text-slate-300 truncate max-w-[220px]">
                    {po.site_name}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Delivery Date:</span>
                  <span className="font-semibold text-amber-400">
                    {formatDate(po.delivery_date)}
                  </span>
                </div>
              </div>

              {/* Items Summary Table */}
              <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800/80 space-y-1.5 text-xs">
                <div className="text-[11px] font-bold text-slate-400 border-b border-slate-800 pb-1">
                  Ordered Items ({po.items.length})
                </div>
                {po.items.map((it) => (
                  <div key={it.id} className="flex justify-between items-center text-slate-300">
                    <div>
                      <span className="font-medium text-slate-200">{it.item_name}</span>
                      <span className="text-[10px] text-slate-500 block">
                        {it.quantity} {it.unit} @ ₹{it.rate.toLocaleString('en-IN')}/{it.unit}
                      </span>
                    </div>
                    <span className="font-bold text-slate-100">{formatINR(it.amount)}</span>
                  </div>
                ))}
              </div>

              {/* Financial Totals */}
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 text-xs space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Grand Total (incl. GST & Freight):</span>
                  <span className="text-amber-400 font-extrabold text-sm">
                    {formatINR(po.grand_total)}
                  </span>
                </div>
                {po.advance_amount_paid > 0 && (
                  <div className="flex justify-between text-emerald-400 text-[11px]">
                    <span>Advance Adjusted:</span>
                    <span>-{formatINR(po.advance_amount_paid)}</span>
                  </div>
                )}
                <div className="flex justify-between text-slate-300 text-[11px] font-semibold border-t border-slate-800 pt-1">
                  <span>Balance Payable:</span>
                  <span>{formatINR(po.balance_payable)}</span>
                </div>
              </div>

              {/* Actions: Download PDF, Share WhatsApp, Audit, Create GRN */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  onClick={() => onOpenAudit('po', po.id)}
                  className="text-xs text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors min-h-[38px] active:scale-95"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Audit Log</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleShareWhatsApp(po)}
                    className="p-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 transition-all min-h-[40px] min-w-[40px] flex items-center justify-center active:scale-95"
                    title="Share via WhatsApp"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => handleDownloadPDF(po)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-all min-h-[40px] active:scale-95"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>

                  {po.status !== 'Received' && onSelectPOForGRN && (
                    <button
                      onClick={() => onSelectPOForGRN(po)}
                      className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1 transition-all min-h-[40px] shadow active:scale-95"
                    >
                      <span>Receive (GRN)</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

