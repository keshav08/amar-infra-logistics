'use client';

import React, { useState } from 'react';
import { SiteRequirement, RequirementStatus, PurchaseOrder } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useLightbox } from '@/context/LightboxContext';
import { formatDate, playChime } from '@/lib/utils';
import { RequirementLifecycleModal } from './RequirementLifecycleModal';
import {
  Clock,
  CheckCircle2,
  XCircle,
  HelpCircle,
  FileSpreadsheet,
  Banknote,
  Search,
  History,
  ZoomIn,
  MapPin,
  ChevronRight,
  AlertTriangle,
  GitBranch,
} from 'lucide-react';

interface RequirementListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  onCreatePO?: (req: SiteRequirement) => void;
  onOpenAdvanceModal?: (req: SiteRequirement) => void;
  onSelectPOForGRN?: (po: PurchaseOrder) => void;
  onNavigateToPO?: (poId: string) => void;
  onOpenInvoiceUpload?: (poId?: string) => void;
  onNavigateToTab?: (tab: string) => void;
  selectedSiteId?: string;
}

export function RequirementList({
  onOpenAudit,
  onCreatePO,
  onOpenAdvanceModal,
  onSelectPOForGRN,
  onNavigateToPO,
  onOpenInvoiceUpload,
  onNavigateToTab,
  selectedSiteId,
}: RequirementListProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();

  const [activeStatusFilter, setActiveStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [lifecycleReq, setLifecycleReq] = useState<SiteRequirement | null>(null);

  // Re-read requirements from dbStore
  const allRequirements = dbStore.getRequirements(selectedSiteId);

  const getLifecycleBadge = (req: SiteRequirement) => {
    const allPOs = dbStore.getPOs();
    const linkedPO = allPOs.find((p) => p.requirement_id === req.id || (req.po_id && p.id === req.po_id));

    if (req.status === 'Submitted') {
      return {
        stage: 'Stage 2/6',
        label: 'Awaiting Director Approval',
        color: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/25',
        dot: 'bg-amber-500 animate-pulse',
      };
    }
    if (req.status === 'Rejected') {
      return {
        stage: 'Stopped',
        label: 'Rejected by Director',
        color: 'text-rose-700 dark:text-rose-400 bg-rose-500/10 border-rose-500/25',
        dot: 'bg-rose-500',
      };
    }
    if (req.status === 'Query') {
      return {
        stage: 'Query',
        label: 'Clarification Requested',
        color: 'text-purple-700 dark:text-purple-400 bg-purple-500/10 border-purple-500/25',
        dot: 'bg-purple-500 animate-pulse',
      };
    }
    if (!linkedPO) {
      return {
        stage: 'Stage 3/6',
        label: 'Approved • Ready for PO',
        color: 'text-teal-700 dark:text-teal-400 bg-teal-500/10 border-teal-500/25',
        dot: 'bg-teal-500',
      };
    }

    const allChallans = dbStore.getChallans();
    const linkedChallans = allChallans.filter((c) => c.po_id === linkedPO.id);

    if (linkedChallans.length === 0) {
      return {
        stage: 'Stage 4/6',
        label: `PO Issued (${linkedPO.po_number}) • Awaiting Gate Dispatch`,
        color: 'text-blue-700 dark:text-blue-400 bg-blue-500/10 border-blue-500/25',
        dot: 'bg-blue-500 animate-pulse',
      };
    }

    let totalOrdered = 0;
    let totalReceived = 0;
    linkedPO.items.forEach((it) => {
      totalOrdered += it.quantity;
    });
    linkedChallans.forEach((c) => {
      c.lines.forEach((l) => {
        totalReceived += l.qty_sent_site;
      });
    });

    if (totalReceived < totalOrdered) {
      return {
        stage: 'Stage 4/6',
        label: `Partially Delivered (${totalReceived.toFixed(1)}/${totalOrdered} MT) • ${linkedChallans.length} Lot(s)`,
        color: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/25',
        dot: 'bg-amber-500 animate-pulse',
      };
    }

    const allInvoices = dbStore.getInvoices();
    const linkedInvoices = allInvoices.filter((i) => i.po_id === linkedPO.id);

    if (linkedInvoices.length === 0) {
      return {
        stage: 'Stage 5/6',
        label: 'Material Received • Awaiting Invoice',
        color: 'text-teal-700 dark:text-teal-400 bg-teal-500/10 border-teal-500/25',
        dot: 'bg-teal-500',
      };
    }

    const allPayments = dbStore.getPayments();
    const linkedPayments = allPayments.filter((p) => p.po_id === linkedPO.id);

    if (linkedPO.balance_payable <= 0 && linkedPayments.length > 0) {
      return {
        stage: 'Stage 6/6',
        label: 'Fulfilled & Settled (Paid)',
        color: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
        dot: 'bg-emerald-500',
      };
    }

    return {
      stage: 'Stage 6/6',
      label: 'Invoice Matched • Pending Payment',
      color: 'text-purple-700 dark:text-purple-400 bg-purple-500/10 border-purple-500/25',
      dot: 'bg-purple-500 animate-pulse',
    };
  };

  const filteredRequirements = allRequirements.filter((req) => {
    const matchStatus = activeStatusFilter === 'all' || req.status === activeStatusFilter;
    const matchSearch =
      searchQuery === '' ||
      req.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.item_category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.site_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.requested_by_name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchStatus && matchSearch;
  });

  const getStatusBadge = (status: RequirementStatus) => {
    switch (status) {
      case 'Submitted':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse">
            <Clock className="w-3 h-3" /> {t('status_submitted')}
          </span>
        );
      case 'Approved':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            <CheckCircle2 className="w-3 h-3" /> {t('status_approved')}
          </span>
        );
      case 'Rejected':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">
            <XCircle className="w-3 h-3" /> {t('status_rejected')}
          </span>
        );
      case 'Query':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-500/15 text-purple-400 border border-purple-500/30">
            <HelpCircle className="w-3 h-3" /> {t('status_query')}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-700 text-slate-300">
            {status}
          </span>
        );
    }
  };

  const handleQuickApprove = (req: SiteRequirement) => {
    playChime('approve');
    dbStore.updateRequirementStatus(
      req.id,
      'Approved',
      'Approved via quick action by Director',
      currentUser.name,
      currentUser.role
    );
  };

  const handleQuickReject = (req: SiteRequirement) => {
    playChime('reject');
    dbStore.updateRequirementStatus(
      req.id,
      'Rejected',
      'Rejected via quick action',
      currentUser.name,
      currentUser.role
    );
  };

  return (
    <div className="space-y-4">
      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3 shadow-sm">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder={t('search_placeholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500"
            />
          </div>

          {/* Status Tabs */}
          <div className="flex items-center overflow-x-auto gap-1 pb-1 sm:pb-0 scrollbar-none">
            {['all', 'Submitted', 'Approved', 'Query', 'Rejected'].map((status) => (
              <button
                key={status}
                onClick={() => setActiveStatusFilter(status)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all min-h-[36px] active:scale-95 ${
                  activeStatusFilter === status
                    ? 'bg-teal-600 text-white font-bold shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-800'
                }`}
              >
                {status === 'all'
                  ? 'All'
                  : status === 'Submitted'
                  ? 'Pending'
                  : status}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Cards Grid */}
      {filteredRequirements.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center text-slate-500">
          <p className="text-sm font-medium">No material requirements match the criteria.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredRequirements.map((req) => {
            const isDirectorOrPurchaser =
              currentUser.role === 'director' || currentUser.role === 'purchaser';

            return (
              <div
                key={req.id}
                onClick={() => setLifecycleReq(req)}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 rounded-3xl p-4 sm:p-5 shadow-sm hover:shadow-md transition-all space-y-3.5 relative overflow-hidden cursor-pointer group"
              >
                {/* Priority Stripe Accent */}
                <div
                  className={`absolute top-0 left-0 right-0 h-1 ${
                    req.priority === 'urgent' ? 'bg-rose-500' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                />

                {/* Top Row: ID, Priority, Status */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                      {req.id}
                    </span>
                    {req.priority === 'urgent' && (
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> {t('urgent')}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-teal-600 dark:text-teal-400 font-bold group-hover:translate-x-0.5 transition-transform hidden sm:flex items-center gap-0.5">
                      Full Journey <ChevronRight className="w-3 h-3" />
                    </span>
                    <div>{getStatusBadge(req.status)}</div>
                  </div>
                </div>

                {/* Lifecycle Stage Strip */}
                {(() => {
                  const lc = getLifecycleBadge(req);
                  return (
                    <button
                      type="button"
                      onClick={() => setLifecycleReq(req)}
                      className="w-full text-left p-2 rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 hover:border-teal-500/40 flex items-center justify-between text-[11px] group transition-all"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${lc.dot}`} />
                        <span className="font-bold text-slate-500 dark:text-slate-400 shrink-0 font-mono text-[10px]">
                          {lc.stage}
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {lc.label}
                        </span>
                      </div>
                      <span className="text-[10px] text-teal-600 dark:text-teal-400 font-bold group-hover:translate-x-0.5 transition-transform flex items-center gap-0.5 shrink-0 pl-1">
                        Lifecycle <ChevronRight className="w-3 h-3" />
                      </span>
                    </button>
                  );
                })()}

                {/* Category & Site */}
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                    {(req.categories || [req.item_category]).map((cat, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25"
                      >
                        {cat}
                      </span>
                    ))}
                    {req.items && req.items.length > 1 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {req.items.length} Materials Package
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{req.item_category}</h3>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{req.site_name}</span>
                  </div>
                </div>

                {/* Quantity or Steel Grid Details or Multi-Item Package */}
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800/80">
                  {req.items && req.items.length > 1 ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 pb-1 border-b border-slate-200 dark:border-slate-800">
                        <span>Requisition Package Items</span>
                        <span className="text-amber-600 dark:text-amber-400 font-bold">
                          {req.items.length} Line Items
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {req.items.map((it, idx) => (
                          <div key={idx} className="py-1.5 first:pt-0 flex items-center justify-between text-xs">
                            <div className="min-w-0 pr-2">
                              <span className="font-semibold text-slate-800 dark:text-slate-200 block truncate">
                                {it.item_name || it.category}
                              </span>
                              {it.specs_or_description && (
                                <span className="text-[10px] text-slate-500 block truncate">
                                  {it.specs_or_description}
                                </span>
                              )}
                            </div>
                            <span className="font-mono font-bold text-amber-600 dark:text-amber-400 shrink-0">
                              {it.category === 'Steel' && it.steel_details
                                ? `${it.steel_details.total_ton} MT`
                                : `${it.quantity} ${it.unit}`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : req.steel_details ? (
                    <div>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 pb-1 mb-1.5 border-b border-slate-200 dark:border-slate-800">
                        <span>Steel TMT Grid (10/12/16/20mm)</span>
                        <span className="text-amber-600 dark:text-amber-400 font-bold">
                          {req.steel_details.total_ton} MT
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5 text-center text-[11px]">
                        <div className="bg-white dark:bg-slate-900 rounded p-1 border border-slate-200 dark:border-transparent">
                          <span className="text-slate-500 block text-[9px]">10mm</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {req.steel_details.tmt_10mm}T
                          </span>
                        </div>
                        <div className="bg-white dark:bg-slate-900 rounded p-1 border border-slate-200 dark:border-transparent">
                          <span className="text-slate-500 block text-[9px]">12mm</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {req.steel_details.tmt_12mm}T
                          </span>
                        </div>
                        <div className="bg-white dark:bg-slate-900 rounded p-1 border border-slate-200 dark:border-transparent">
                          <span className="text-slate-500 block text-[9px]">16mm</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {req.steel_details.tmt_16mm}T
                          </span>
                        </div>
                        <div className="bg-white dark:bg-slate-900 rounded p-1 border border-slate-200 dark:border-transparent">
                          <span className="text-slate-500 block text-[9px]">20mm</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {req.steel_details.tmt_20mm}T
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400">{t('quantity')}:</span>
                      <span className="font-bold text-amber-600 dark:text-amber-400 text-sm">
                        {req.item_details?.quantity} {req.item_details?.unit}
                      </span>
                    </div>
                  )}

                  {req.item_details?.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 italic line-clamp-1">
                      &quot;{req.item_details.description}&quot;
                    </p>
                  )}
                </div>

                {/* Photo thumbnail if uploaded */}
                {req.media_url && (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      if (req.media_url) {
                        openLightbox({
                          url: req.media_url,
                          title: `${req.id} • ${req.item_category} Requisition Slip`,
                          subtitle: `${req.site_name} • Requested by ${req.requested_by_name}`,
                          timestamp: req.created_at ? formatDate(req.created_at) : undefined,
                        });
                      }
                    }}
                    className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 h-24 bg-slate-950 cursor-pointer group flex items-center justify-center hover:border-amber-500/60 transition-colors"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={req.media_url}
                      alt="Requisition slip"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                    <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <span className="bg-slate-900 text-amber-400 text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 shadow">
                        <ZoomIn className="w-3 h-3" /> Zoom & Inspect
                      </span>
                    </div>
                  </div>
                )}

                {/* Footer Meta: Requested by & Required by */}
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/60">
                  <span>
                    By: <strong className="text-slate-700 dark:text-slate-300">{req.requested_by_name}</strong>
                  </span>
                  <span>
                    Req By: <strong className="text-slate-700 dark:text-slate-300">{formatDate(req.required_by_date)}</strong>
                  </span>
                </div>

                {/* Approval Comments if present */}
                {req.approval_comment && (
                  <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-400 block text-[10px] font-bold">
                      Director Remarks ({req.reviewed_by}):
                    </span>
                    <p className="italic text-slate-700 dark:text-slate-300">{req.approval_comment}</p>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setLifecycleReq(req);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-bold transition-all min-h-[38px] flex items-center gap-1 active:scale-95"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>Lifecycle</span>
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAudit('requirement', req.id);
                      }}
                      className="text-xs text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors min-h-[38px] active:scale-95"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Audit Log</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Inline Director Approval if Submitted */}
                    {req.status === 'Submitted' && currentUser.role === 'director' && (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleQuickReject(req);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold transition-all min-h-[40px] active:scale-95"
                        >
                          Reject
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleQuickApprove(req);
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow min-h-[40px] active:scale-95"
                        >
                          Approve
                        </button>
                      </>
                    )}

                    {/* Purchaser Actions if Approved */}
                    {req.status === 'Approved' && !req.po_id && isDirectorOrPurchaser && (
                      <>
                        {onOpenAdvanceModal && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenAdvanceModal(req);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-700 dark:text-purple-400 border border-purple-500/30 text-xs font-bold transition-all min-h-[40px] flex items-center gap-1 active:scale-95"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            <span>Advance</span>
                          </button>
                        )}
                        {onCreatePO && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onCreatePO(req);
                            }}
                            className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-all shadow min-h-[40px] flex items-center gap-1 active:scale-95"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>{t('create_po')}</span>
                          </button>
                        )}
                      </>
                    )}

                    {req.po_id && (
                      <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-1 rounded-lg border border-amber-500/20">
                        Linked: {req.po_id}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Requirement Lifecycle Modal */}
      {lifecycleReq && (
        <RequirementLifecycleModal
          isOpen={Boolean(lifecycleReq)}
          onClose={() => setLifecycleReq(null)}
          requirement={lifecycleReq}
          onSelectPOForGRN={onSelectPOForGRN}
          onCreatePO={onCreatePO}
          onNavigateToPO={onNavigateToPO}
          onOpenAudit={onOpenAudit}
          onOpenInvoiceUpload={onOpenInvoiceUpload}
          onNavigateToTab={onNavigateToTab}
        />
      )}
    </div>
  );
}

