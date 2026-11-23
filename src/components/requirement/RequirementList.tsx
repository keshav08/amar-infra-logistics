'use client';

import React, { useState } from 'react';
import { SiteRequirement, RequirementStatus } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { formatDate, formatDateTime, playChime } from '@/lib/utils';
import {
  Clock,
  CheckCircle2,
  XCircle,
  HelpCircle,
  FileSpreadsheet,
  Banknote,
  Search,
  Filter,
  History,
  ZoomIn,
  MapPin,
  ChevronRight,
  AlertTriangle,
} from 'lucide-react';

interface RequirementListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  onCreatePO?: (req: SiteRequirement) => void;
  onOpenAdvanceModal?: (req: SiteRequirement) => void;
  selectedSiteId?: string;
}

export function RequirementList({
  onOpenAudit,
  onCreatePO,
  onOpenAdvanceModal,
  selectedSiteId,
}: RequirementListProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const [activeStatusFilter, setActiveStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  // Re-read requirements from dbStore
  const allRequirements = dbStore.getRequirements(selectedSiteId);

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
      {/* Zoom Image Modal */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-60 bg-black/90 flex flex-col items-center justify-center p-4 cursor-zoom-out"
          onClick={() => setZoomedImage(null)}
        >
          <img
            src={zoomedImage}
            alt="Requisition Evidence"
            className="max-w-full max-h-[85vh] object-contain rounded-xl border border-slate-700 shadow-2xl"
          />
          <p className="text-xs text-slate-300 mt-3 font-medium">Tap anywhere to close preview</p>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3 shadow-sm">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder={t('search_placeholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-11 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Status Tabs */}
          <div className="flex items-center overflow-x-auto gap-1 pb-1 sm:pb-0 scrollbar-none">
            {['all', 'Submitted', 'Approved', 'Query', 'Rejected'].map((status) => (
              <button
                key={status}
                onClick={() => setActiveStatusFilter(status)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all min-h-[38px] active:scale-95 ${
                  activeStatusFilter === status
                    ? 'bg-amber-500 text-slate-950 font-bold shadow'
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
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-3xl p-4 sm:p-5 shadow-sm hover:shadow-md transition-all space-y-3.5 relative overflow-hidden"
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
                  <div>{getStatusBadge(req.status)}</div>
                </div>

                {/* Category & Site */}
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{req.item_category}</h3>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{req.site_name}</span>
                  </div>
                </div>

                {/* Quantity or Steel Grid Details */}
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800/80">
                  {req.steel_details ? (
                    <div>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 pb-1 mb-1.5 border-b border-slate-200 dark:border-slate-800">
                        <span>Steel TMT Grid (Fe 550D)</span>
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
                    onClick={() => setZoomedImage(req.media_url || null)}
                    className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 h-24 bg-slate-950 cursor-pointer group flex items-center justify-center"
                  >
                    <img
                      src={req.media_url}
                      alt="Requisition slip"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                    <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <span className="bg-slate-900 text-amber-400 text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 shadow">
                        <ZoomIn className="w-3 h-3" /> Zoom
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
                  <button
                    onClick={() => onOpenAudit('requirement', req.id)}
                    className="text-xs text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors min-h-[38px] active:scale-95"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>Audit Log</span>
                  </button>

                  <div className="flex items-center gap-2">
                    {/* Inline Director Approval if Submitted */}
                    {req.status === 'Submitted' && currentUser.role === 'director' && (
                      <>
                        <button
                          onClick={() => handleQuickReject(req)}
                          className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold transition-all min-h-[40px] active:scale-95"
                        >
                          Reject
                        </button>
                        <button
                          onClick={() => handleQuickApprove(req)}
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
                            onClick={() => onOpenAdvanceModal(req)}
                            className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-700 dark:text-purple-400 border border-purple-500/30 text-xs font-bold transition-all min-h-[40px] flex items-center gap-1 active:scale-95"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            <span>Advance</span>
                          </button>
                        )}
                        {onCreatePO && (
                          <button
                            onClick={() => onCreatePO(req)}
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
    </div>
  );
}

