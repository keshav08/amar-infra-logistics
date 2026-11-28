'use client';

import React, { useState } from 'react';
import { PurchaseOrder, POStatus } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { formatINR, formatDate, validateIndianGSTIN, playChime } from '@/lib/utils';
import { generatePOPDF } from '@/lib/pdf-generator';
import { POEditModal } from './POEditModal';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import {
  Download,
  Share2,
  Search,
  CheckCircle2,
  History,
  Edit,
  Truck,
  FileUp,
  RotateCcw,
} from 'lucide-react';

interface POListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
  onSelectPOForGRN?: (po: PurchaseOrder) => void;
  onOpenInvoiceUpload?: (poId?: string) => void;
  onOpenPurchaseReturn?: (poId?: string) => void;
  onOpenOutstandingView?: () => void;
  highlightedPOId?: string | null;
  onClearHighlight?: () => void;
}

export function POList({
  onOpenAudit,
  selectedSiteId,
  onSelectPOForGRN,
  onOpenInvoiceUpload,
  onOpenPurchaseReturn,
  onOpenOutstandingView,
  highlightedPOId,
  onClearHighlight,
}: POListProps) {
  const { t } = useLanguage();
  const { currentUser } = useAuth();
  const { isDateInRange } = usePeriodFilter();
  const [searchQuery, setSearchQuery] = useState('');
  const [poSection, setPoSection] = useState<'pos' | 'approve'>('pos');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [activeEditPO, setActiveEditPO] = useState<PurchaseOrder | null>(null);
  const [newlyApprovedId, setNewlyApprovedId] = useState<string | null>(null);

  React.useEffect(() => {
    if (!highlightedPOId) return;
    const timer = setTimeout(() => {
      setStatusFilter('all');
      setSearchQuery('');
      const el = document.getElementById(`po-card-${highlightedPOId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    const clearTimer = setTimeout(() => {
      onClearHighlight?.();
    }, 4500);
    return () => {
      clearTimeout(timer);
      clearTimeout(clearTimer);
    };
  }, [highlightedPOId, onClearHighlight]);

  const allPOs = dbStore.getPOs(selectedSiteId);
  const allChallans = dbStore.getChallans();

  const pendingApprovalPOs = allPOs.filter((po) => po.status === 'Pending Approval');
  const approvedPOs = allPOs.filter((po) => po.status !== 'Pending Approval');
  const canApprovePO = currentUser.role === 'director' || currentUser.role === 'purchase_head';

  const filteredPOs = (poSection === 'approve' ? pendingApprovalPOs : approvedPOs).filter((po) => {
    const matchPeriod = isDateInRange(po.created_at);
    const matchStatus = poSection === 'approve' || statusFilter === 'all' || po.status === statusFilter;
    const matchSearch =
      searchQuery === '' ||
      po.po_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      po.vendor_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      po.site_name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchPeriod && matchStatus && matchSearch;
  });

  const handleApprovePO = (po: PurchaseOrder) => {
    playChime('approve');
    dbStore.approvePO(po.id, currentUser.name, currentUser.role);
    setNewlyApprovedId(po.id);
    setPoSection('pos');
    setStatusFilter('all');
  };

  const getLineLotTracking = (poId: string, itemName: string, orderedQty: number) => {
    const poChallans = allChallans.filter((c) => c.po_id === poId);
    let sentSoFar = 0;
    let stock = 0;
    poChallans.forEach((c) => {
      c.lines.forEach((l) => {
        if (l.item_name.toLowerCase().includes(itemName.toLowerCase())) {
          sentSoFar += l.qty_sent_site;
          stock += l.qty_received_shop - l.qty_sent_site;
        }
      });
    });
    const outstanding = Math.max(0, orderedQty - sentSoFar);
    return {
      ordered: orderedQty,
      sentSoFar,
      outstanding,
      stock: Math.max(0, stock),
    };
  };

  const getStatusBadge = (status: POStatus) => {
    switch (status) {
      case 'Pending Approval':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-500 border border-amber-500/30 animate-pulse">
            Pending PO Approval
          </span>
        );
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
      {/* Persistent 6-Step Workflow Stepper */}
      <div className="mb-2">
        <WorkflowStepper currentStep="po" />
      </div>

      {/* POs vs Approve PO Queue Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setPoSection('pos')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
              poSection === 'pos'
                ? 'bg-teal-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            POs ({approvedPOs.length})
          </button>
          <button
            type="button"
            onClick={() => setPoSection('approve')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
              poSection === 'approve'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>Approve PO</span>
            {pendingApprovalPOs.length > 0 && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  poSection === 'approve'
                    ? 'bg-slate-950 text-amber-400'
                    : 'bg-amber-500 text-slate-950'
                }`}
              >
                {pendingApprovalPOs.length}
              </span>
            )}
          </button>
        </div>
      </div>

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
          {onOpenOutstandingView && (
            <button
              onClick={onOpenOutstandingView}
              className="px-3 py-1.5 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-all min-h-[38px] active:scale-95"
            >
              <Truck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Outstanding Deliveries</span>
            </button>
          )}
          {poSection === 'pos' &&
            ['all', 'Issued', 'Partially Received', 'Received'].map((st) => (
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
          {filteredPOs.map((po) => {
            const isHighlighted = highlightedPOId === po.id || newlyApprovedId === po.id;
            const isGstinValid = validateIndianGSTIN(po.vendor_gstin);
            return (
            <div
              id={`po-card-${po.id}`}
              key={po.id}
              className={`bg-white dark:bg-slate-900 border rounded-3xl p-4 sm:p-5 shadow-sm hover:shadow-md space-y-3.5 transition-all ${
                isHighlighted
                  ? 'border-teal-500 ring-2 ring-teal-500/40 shadow-xl shadow-teal-500/15 animate-pulse'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {/* Header: PO Number & Status */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800/80 pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400">
                      {po.po_number}
                    </span>
                    <span className="text-[10px] font-bold text-teal-700 dark:text-teal-300 bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/20 font-mono">
                      Rev. {po.revision_number || 0}
                    </span>
                    {po.requires_director_reapproval && (
                      <span className="text-[10px] font-bold text-rose-500 bg-rose-500/15 px-2 py-0.5 rounded border border-rose-500/30 animate-pulse">
                        ⚠️ Re-Approval Req.
                      </span>
                    )}
                    {po.challan_required === false && (
                      <span className="text-[10px] font-bold text-slate-300 bg-slate-700/60 px-2 py-0.5 rounded border border-slate-600/60">
                        No Challan Req.
                      </span>
                    )}
                    {po.requirement_id ? (
                      <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 flex items-center gap-1 font-mono">
                        Against: {po.requirement_id}
                      </span>
                    ) : (
                      <span className="text-[10px] text-rose-500 bg-rose-500/10 px-1.5 py-0.5 rounded border border-rose-500/20">
                        Unlinked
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
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-200 truncate max-w-[180px]">
                      {po.vendor_name}
                    </span>
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                        isGstinValid
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                          : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                      }`}
                      title={`GSTIN: ${po.vendor_gstin}`}
                    >
                      {isGstinValid ? 'GST ✓' : 'GST Check'}
                    </span>
                  </div>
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

              {/* Items Summary Table & Lot-wise Tracking */}
              <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800/80 space-y-2 text-xs">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 border-b border-slate-800 pb-1">
                  <span>Ordered Lines &amp; Lot Tracking</span>
                  <span className="text-[10px] text-teal-400 font-mono">Lot-Wise Fulfillment</span>
                </div>
                {po.items.map((it) => {
                  const lot = getLineLotTracking(po.id, it.item_name, it.quantity);
                  return (
                    <div key={it.id} className="space-y-1.5 border-b border-slate-900/60 pb-2 last:border-0 last:pb-0">
                      <div className="flex justify-between items-center text-slate-300">
                        <div>
                          <span className="font-medium text-slate-200">{it.item_name}</span>
                          <span className="text-[10px] text-slate-500 block">
                            Rate: ₹{it.rate.toLocaleString('en-IN')}/{it.unit} • {it.specifications}
                          </span>
                        </div>
                        <span className="font-bold text-slate-100">{formatINR(it.amount)}</span>
                      </div>

                      {/* Lot tracking: Ordered / Sent so far / Outstanding / Stock */}
                      <div className="grid grid-cols-4 gap-1 p-2 rounded-xl bg-slate-900 border border-slate-800 text-[10px] text-center">
                        <div>
                          <span className="text-slate-500 block">Ordered</span>
                          <span className="font-bold text-slate-200">{lot.ordered} {it.unit}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Sent So Far</span>
                          <span className="font-bold text-blue-400">{lot.sentSoFar} {it.unit}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Outstanding</span>
                          <span className={`font-bold ${lot.outstanding > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                            {lot.outstanding} {it.unit}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Stock</span>
                          <span className="font-bold text-teal-400">{lot.stock} {it.unit}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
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

                <div className="flex flex-wrap items-center gap-2">
                  {po.status === 'Pending Approval' ? (
                    <>
                      {canApprovePO ? (
                        <button
                          type="button"
                          onClick={() => handleApprovePO(po)}
                          className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 shadow-md transition-all min-h-[40px] active:scale-95"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Approve PO &amp; Move to POs</span>
                        </button>
                      ) : (
                        <span className="px-3 py-1.5 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/30 text-xs font-bold">
                          Awaiting Purchase Head Approval
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveEditPO(po)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all min-h-[40px] active:scale-95"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit PO</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleShareWhatsApp(po)}
                        className="p-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 transition-all min-h-[40px] min-w-[40px] flex items-center justify-center active:scale-95"
                        title="Share via WhatsApp"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadPDF(po)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-all min-h-[40px] active:scale-95"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>

                      {onOpenInvoiceUpload && (
                        <button
                          type="button"
                          onClick={() => onOpenInvoiceUpload(po.id)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-semibold flex items-center gap-1 transition-all min-h-[40px] active:scale-95"
                          title="Upload Vendor Tax Invoice"
                        >
                          <FileUp className="w-3.5 h-3.5" />
                          <span>Invoice</span>
                        </button>
                      )}

                      {onOpenPurchaseReturn && (
                        <button
                          type="button"
                          onClick={() => onOpenPurchaseReturn(po.id)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 transition-all min-h-[40px] active:scale-95"
                          title="Raise Purchase Return / Debit Note"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Return</span>
                        </button>
                      )}

                      {po.requires_director_reapproval &&
                        (currentUser.role === 'director' || currentUser.role === 'purchase_head') && (
                          <button
                            type="button"
                            onClick={() => {
                              playChime('approve');
                              dbStore.reapproveRevisedPO(po.id, currentUser.name);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow transition-all min-h-[40px] active:scale-95"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve Revision</span>
                          </button>
                        )}

                      {po.status !== 'Received' && (
                        <button
                          type="button"
                          onClick={() => setActiveEditPO(po)}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all min-h-[40px] active:scale-95"
                        >
                          <Edit className="w-3.5 h-3.5" />
                          <span>Edit PO</span>
                        </button>
                      )}

                      {po.status !== 'Received' && po.challan_required !== false && onSelectPOForGRN && (
                        <button
                          type="button"
                          onClick={() => onSelectPOForGRN(po)}
                          className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1 transition-all min-h-[40px] shadow active:scale-95"
                        >
                          <span>Receive (GRN)</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
      {/* Edit PO Revision Modal */}
      {activeEditPO && (
        <POEditModal
          po={activeEditPO}
          isOpen={Boolean(activeEditPO)}
          onClose={() => setActiveEditPO(null)}
          onSuccess={() => setActiveEditPO(null)}
        />
      )}
    </div>
  );
}

