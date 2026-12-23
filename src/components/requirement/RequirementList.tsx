'use client';

import { isViewOnly } from '@/lib/view-only';
import type { VehicleRestLine } from '@/lib/stock-issue';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import React, { useEffect, useState } from 'react';
import { SiteRequirement, PurchaseOrder } from '@/types';
import { dbStore } from '@/lib/db-store';
import { canCreatePOForRequirement, isRequirementVisibleToUser } from '@/lib/access-scope';
import { requirementStage, servedStage } from '@/lib/lifecycle';
import { StageBadge, getLifecycleRecords } from '@/components/common/StageBadge';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useLightbox } from '@/context/LightboxContext';
import { formatDate, todayDateKey } from '@/lib/utils';
import { StepDateField, useStepDate } from '@/components/common/StepDateField';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { stepBeforeApproval } from '@/lib/step-dates';
import { requirementQuantityText } from '@/lib/requirement-quantity';
import { RequirementLifecycleModal } from './RequirementLifecycleModal';
import { DirectorSelect } from './DirectorSelect';
import { defaultDirectorKey } from '@/lib/directors';
import { useToast } from '@/context/ToastContext';
import {
  CheckCircle2,
  XCircle,
  FileSpreadsheet,
  Search,
  History,
  ZoomIn,
  MapPin,
  ChevronRight,
  ChevronDown,
  GitBranch,
  MessageCircleQuestion,
} from 'lucide-react';
import { requirementDateOf } from '@/lib/requirement-date';
import { dateColumn, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import { requirementPersonNote, requirementSubject } from '@/lib/purchase-person';
import { posOfRequirement } from '@/lib/requirement-pos';
import { hasFullRights, isTDOwnRequirement } from '@/lib/transport-dept';
import { TransportRequirementPanel } from './TransportRequirementPanel';

interface RequirementListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  onCreatePO?: (req: SiteRequirement, vehicleRest?: VehicleRestLine[]) => void;
  onSelectPOForGRN?: (po: PurchaseOrder) => void;
  onNavigateToPO?: (poId: string) => void;
  onOpenInvoiceUpload?: (poId?: string) => void;
  onNavigateToTab?: (tab: string) => void;
  selectedSiteId?: string;
  /** A requirement to open as soon as the list shows (from a notification or the dashboard); cleared via onFocusHandled. */
  focusRequirementId?: string | null;
  onFocusHandled?: () => void;
}


/** How the requirements list can be sorted: by its date (newest first) unless a header or the phone menu says otherwise. */
const REQUIREMENT_SORT_COLUMNS: SortColumn<SiteRequirement>[] = [
  // The requirement's own date, then the moment it was entered, so the same day keeps the latest on top
  dateColumn('date', 'Date', (req) => `${requirementDateOf(req)} ${req.created_at ?? ''}`),
  textColumn('id', 'ID', (req) => req.id),
  textColumn('material', 'Material / Category', (req) => requirementSubject(req)),
  textColumn('site', 'Site', (req) => req.site_name),
  textColumn('qty', 'Qty', (req) => requirementQuantityText(req)),
  textColumn('requestedBy', 'Requested By', (req) => req.requested_by_name),
  textColumn('status', 'Status', (req) => req.status),
];

export function RequirementList({
  onOpenAudit,
  onCreatePO,
  onSelectPOForGRN,
  onNavigateToPO,
  onOpenInvoiceUpload,
  onNavigateToTab,
  selectedSiteId,
  focusRequirementId,
  onFocusHandled,
}: RequirementListProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();
  const { showToast } = useToast();

  // A Purchase Head must name the director who confirmed before approving a requirement.
  const [queryingReqId, setQueryingReqId] = useState<string | null>(null);
  const [queryComment, setQueryComment] = useState('');
  const [approvingReqId, setApprovingReqId] = useState<string | null>(null);
  const [approvalDirectorId, setApprovalDirectorId] = useState('');
  // The Director entering an old purchase dates the approval (QA 1112, K1)
  const approvalDate = useStepDate();
  const { isDateInRange, presetLabel } = usePeriodFilter();
  // Which Director approved, asked on every Approve, the Director's own login too (Changes.pdf 2.0)
  const directors = dbStore.getDirectorChoices();

  const [replyingReqId, setReplyingReqId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const replyToQuery = (req: SiteRequirement) => {
    try {
      dbStore.replyToRequirementQuery(req.id, replyText, { id: currentUser.id, name: currentUser.name, role: currentUser.role });
      setReplyingReqId(null);
      setReplyText('');
      showToast('Answer sent. The requirement waits for approval again.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send the answer.', 'warning');
    }
  };

  // A rejection says why (QA 1313): the engineer is told the reason
  const [rejectingReqId, setRejectingReqId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const rejectRequirement = (req: SiteRequirement) => {
    try {
      dbStore.updateRequirementStatus(req.id, 'Rejected', rejectReason.trim(), currentUser.name, currentUser.role);
      setRejectingReqId(null);
      setRejectReason('');
      showToast(`Rejected. ${req.requested_by_name} is told why.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reject the requirement.', 'warning');
    }
  };

  const raiseQuery = (req: SiteRequirement) => {
    try {
      dbStore.updateRequirementStatus(req.id, 'Query', queryComment.trim(), currentUser.name, currentUser.role);
      setQueryingReqId(null);
      setQueryComment('');
      showToast(`Query sent to ${req.requested_by_name}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send the query.', 'warning');
    }
  };

  const approveRequirement = (req: SiteRequirement, directorKey: string) => {
    const director = directors.find((d) => d.key === directorKey);
    if (!director) {
      showToast('Select the director who approved this requirement first.', 'warning');
      return;
    }
    const note =
      currentUser.role === 'director'
        ? director.userId === currentUser.id
          ? `Approved by Director ${director.name}`
          : `Approved by Director ${director.name}, recorded by ${currentUser.name}`
        : `Approved by ${currentUser.name}, confirmed with Director ${director.name}`;
    try {
      dbStore.updateRequirementStatus(req.id, 'Approved', note, currentUser.name, currentUser.role, { id: director.userId, name: director.name }, currentUser.id, {
        date: approvalDate.dateFor(),
      });
      setApprovingReqId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not approve the requirement.', 'warning');
    }
  };

  const [activeStatusFilter, setActiveStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [lifecycleReq, setLifecycleReq] = useState<SiteRequirement | null>(null);

  useEffect(() => {
    if (!focusRequirementId) return;
    const t = setTimeout(() => {
      const req = dbStore.getRequirements().find((r) => r.id === focusRequirementId);
      if (req) setLifecycleReq(req);
      onFocusHandled?.();
    }, 0);
    return () => clearTimeout(t);
  }, [focusRequirementId, onFocusHandled]);
  const [expandedReqIds, setExpandedReqIds] = useState<Set<string>>(new Set());
  const toggleReq = (id: string) => setExpandedReqIds((prev) => {
    const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s;
  });

  // Re-read requirements from dbStore (segregated by user's site & material ownership)
  const allUsers = dbStore.getUsers();
  const sites = dbStore.getSites();
  const stagePOs = dbStore.getPOs();
  const lifecycleRecords = getLifecycleRecords();
  const allRequirements = dbStore
    .getRequirements(selectedSiteId)
    .filter((req) => isRequirementVisibleToUser(req, currentUser, allUsers));

  // A requirement served from stock (T.D, or a store such as Piyush's) shows that until a PO says more (T.D note,
  // cases 1 and 3; Karan, 17 Dec)
  const rowStage = (req: SiteRequirement) =>
    (req.status === 'Approved' ? servedStage(dbStore.getServing(req)) : undefined) ??
    requirementStage(req, posOfRequirement(req, stagePOs)[0], lifecycleRecords);

  // `layout` keeps element ids unique, because the table and the phone cards are both in the DOM.
  const renderDetail = (req: SiteRequirement, layout: 'table' | 'card') => {
    const isDirectorOrPurchaser = currentUser.role === 'director' || currentUser.role === 'purchase_head' || currentUser.role === 'purchaser';
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
          {/* Lifecycle */}
          <div>
            <span className="text-slate-400 block text-xs font-bold mb-1">Lifecycle Stage</span>
            <button type="button" onClick={() => setLifecycleReq(req)} className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-400 border border-teal-500/30 font-bold transition-all active:scale-95">
              <GitBranch className="w-3.5 h-3.5" /><span>View Lifecycle</span>
            </button>
          </div>

          {/* Meta */}
          <div>
            {/* A requirement sent to a person had no Required By typed (Changes.pdf 1.1, 1.2): it shows the person instead */}
            {req.purchase_person_name ? (
              <>
                <span className="text-slate-400 block text-xs font-bold mb-1">Purchase person</span>
                <span className="font-semibold text-slate-700 dark:text-slate-300" data-testid="requirement-purchase-person">{req.purchase_person_name}</span>
              </>
            ) : (
              <>
                <span className="text-slate-400 block text-xs font-bold mb-1">Required By</span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">{formatDate(req.required_by_date)}</span>
              </>
            )}
            {req.confirmed_with_director_name && req.status !== 'Submitted' && req.status !== 'Rejected' && (
              <span className="block mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400" data-testid="approving-director">
                Approved by Director {req.confirmed_with_director_name}
              </span>
            )}
            {req.approval_comment && (
              <p className="text-slate-500 italic mt-1 line-clamp-2">&quot;{req.approval_comment}&quot;</p>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2 items-center">
            <button onClick={() => onOpenAudit('requirement', req.id)} className="text-xs text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors active:scale-95 min-h-[36px]">
              <History className="w-3.5 h-3.5" /><span>Audit Log</span>
            </button>
            {/* T.D's own requirement is approved in its T.D panel, by T.D's approver, with no Director question */}
            {/* The question, and its answer, for whoever raised it (QA 1313): it goes back for approval */}
            {req.status === 'Query' && req.requested_by_id === currentUser.id && (
              replyingReqId === req.id ? (
                <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl border border-purple-500/40 bg-purple-500/5 w-full">
                  <label className="text-xs font-bold text-slate-500 w-full" htmlFor={`reply-${layout}-${req.id}`}>
                    Your answer{req.reviewed_by ? ` to ${req.reviewed_by}` : ''}
                  </label>
                  <input
                    id={`reply-${layout}-${req.id}`}
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Answer the question"
                    className="flex-1 min-w-[160px] h-9 px-3 rounded-xl border border-purple-500/30 bg-white dark:bg-slate-900 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!replyText.trim()}
                    onClick={() => replyToQuery(req)}
                    className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold active:scale-95"
                  >
                    Send answer
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplyingReqId(null)}
                    className="px-2 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>
              ) : isViewOnly(currentUser) ? null : (
                <button
                  type="button"
                  onClick={() => {
                    setReplyText('');
                    setReplyingReqId(req.id);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95"
                >
                  <MessageCircleQuestion className="w-3.5 h-3.5" /><span>Answer query</span>
                </button>
              )
            )}
            {/* A queried requirement can still be decided straight away (QA 1313) */}
            {(req.status === 'Submitted' || req.status === 'Query') && (currentUser.role === 'purchase_head' || currentUser.role === 'director' || hasFullRights(currentUser)) && !isTDOwnRequirement(req, sites) && (
              <>
                {approvingReqId === req.id ? (
                  <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/5">
                    <label className="text-xs font-bold text-slate-500" htmlFor={`director-${layout}-${req.id}`}>
                      Approved by Director
                    </label>
                    <DirectorSelect
                      id={`director-${layout}-${req.id}`}
                      directors={directors}
                      value={approvalDirectorId}
                      onChange={setApprovalDirectorId}
                    />
                    {approvalDate.show && (
                      <StepDateField
                        id={`approval-date-${layout}-${req.id}`}
                        label="Approval date"
                        value={approvalDate.date}
                        onChange={approvalDate.setDate}
                        before={stepBeforeApproval(req)}
                        className="w-full sm:w-56"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => approveRequirement(req, approvalDirectorId)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold active:scale-95"
                    >
                      Confirm approval
                    </button>
                    <button
                      type="button"
                      onClick={() => setApprovingReqId(null)}
                      className="px-2 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setApprovalDirectorId(defaultDirectorKey(directors, currentUser));
                      approvalDate.setDate(todayDateKey());
                      setApprovingReqId(req.id);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /><span>Approve</span>
                  </button>
                )}
                {rejectingReqId === req.id ? (
                  <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl border border-rose-500/40 bg-rose-500/5 w-full">
                    <label className="sr-only" htmlFor={`reject-${layout}-${req.id}`}>
                      Reason for rejecting
                    </label>
                    <input
                      id={`reject-${layout}-${req.id}`}
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Why is it rejected?"
                      className="flex-1 min-w-[160px] h-9 px-3 rounded-xl border border-rose-500/30 bg-white dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!rejectReason.trim()}
                      onClick={() => rejectRequirement(req)}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold active:scale-95"
                    >
                      Confirm reject
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectingReqId(null)}
                      className="px-2 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setRejectReason('');
                      setRejectingReqId(req.id);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1 active:scale-95"
                  >
                    <XCircle className="w-3.5 h-3.5" /><span>Reject</span>
                  </button>
                )}
                {req.status !== 'Submitted' ? null : queryingReqId === req.id ? (
                  <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl border border-purple-500/40 bg-purple-500/5 w-full">
                    <label className="sr-only" htmlFor={`query-${layout}-${req.id}`}>
                      Question for {req.requested_by_name}
                    </label>
                    <input
                      id={`query-${layout}-${req.id}`}
                      type="text"
                      value={queryComment}
                      onChange={(e) => setQueryComment(e.target.value)}
                      placeholder="What needs clarifying?"
                      className="flex-1 min-w-[160px] h-9 px-3 rounded-xl border border-purple-500/30 bg-white dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!queryComment.trim()}
                      onClick={() => raiseQuery(req)}
                      className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold active:scale-95"
                    >
                      Send query
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQueryingReqId(null);
                        setQueryComment('');
                      }}
                      className="px-2 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setQueryComment('');
                      setQueryingReqId(req.id);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-700 dark:text-purple-300 border border-purple-500/30 text-xs font-bold flex items-center gap-1 active:scale-95"
                  >
                    <MessageCircleQuestion className="w-3.5 h-3.5" /><span>Query</span>
                  </button>
                )}
              </>
            )}
            {/* Every PO of the requirement with its own stage; it can still take another PO later (Changes.pdf 2.1) */}
            {posOfRequirement(req, stagePOs).length > 0 && (
              <ul className="w-full space-y-1" aria-label={`POs of ${req.id}`} data-testid={`requirement-pos-${layout}-${req.id}`}>
                {posOfRequirement(req, stagePOs).map((po) => (
                  <li key={po.id} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                    <span className="min-w-0">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{po.po_number}</span>
                      <span className="text-slate-500 dark:text-slate-400"> {po.vendor_name}{po.material ? `, ${po.material}` : ''}</span>
                    </span>
                    <StageBadge stage={requirementStage(req, po, lifecycleRecords)} />
                  </li>
                ))}
              </ul>
            )}
            {req.status === 'Approved' && isDirectorOrPurchaser && onCreatePO && canCreatePOForRequirement(req, currentUser) && (
              <button onClick={() => onCreatePO(req)} className={posOfRequirement(req, stagePOs).length > 0
                ? 'px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center gap-1 active:scale-95'
                : 'px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1 shadow active:scale-95'}>
                <FileSpreadsheet className="w-3.5 h-3.5" /><span>{posOfRequirement(req, stagePOs).length > 0 ? '+ Add another PO' : t('create_po')}</span>
              </button>
            )}
            {req.media_url && (
              <button onClick={() => openLightbox({ url: req.media_url!, title: `${req.id} • ${requirementSubject(req)}`, subtitle: req.site_name })} className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1 active:scale-95">
                <ZoomIn className="w-3.5 h-3.5 text-amber-500" /><span>Photo</span>
              </button>
            )}
            <TransportRequirementPanel
              req={req}
              onRaisePO={req.status === 'Approved' && isDirectorOrPurchaser && onCreatePO && canCreatePOForRequirement(req, currentUser) ? onCreatePO : undefined}
            />
            <DeleteEntryButton kind="requirement" record={req as unknown as { id: string } & Record<string, unknown>} />
          </div>
        </div>
    );
  };

  const sort = useListSort(REQUIREMENT_SORT_COLUMNS, 'date');
  // The header's period, by the requirement's own date (QA 1112, K2)
  const requirementsInPeriod = allRequirements.filter((req) => isDateInRange(requirementDateOf(req)));
  const filteredRequirements = sort.apply(requirementsInPeriod).filter((req) => {
    const matchStatus = activeStatusFilter === 'all' || req.status === activeStatusFilter;
    const matchSearch =
      searchQuery === '' ||
      req.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.item_category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (req.purchase_person_name ?? '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.site_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      req.requested_by_name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchStatus && matchSearch;
  });

  return (
    <div className="space-y-4">
      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-sm">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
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
          <div className="flex items-center overflow-x-auto gap-1 pb-1 sm:pb-0 scrollbar-none">
            {['all', 'Submitted', 'Approved', 'Query', 'Rejected'].map((status) => (
              <button
                key={status}
                onClick={() => setActiveStatusFilter(status)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all min-h-[36px] active:scale-95 ${activeStatusFilter === status ? 'bg-teal-600 text-white font-bold shadow-xs' : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-800'}`}
              >
                {status === 'all' ? 'All' : status === 'Submitted' ? 'Pending Approval' : status}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* List Table */}
      {filteredRequirements.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-slate-500">
          {requirementsInPeriod.length === 0 && allRequirements.length > 0 ? (
            <PeriodEmptyState message={`No requirements in ${presetLabel}. ${allRequirements.length} in other periods.`} showAllTime />
          ) : (
            <p className="text-sm font-medium">No material requirements match the criteria.</p>
          )}
        </div>
      ) : (
        <>
        {/* The table from 1024px; a tablet gets the cards, which keep the date, ID and actions in view (QA 1313) */}
        <div className="hidden lg:block bg-surface border border-line rounded-2xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-surface-muted text-slate-600 dark:text-slate-300 border-b border-line">
                <tr>
                  <SortableTh sort={sort} column="date" className="p-3" />
                  <SortableTh sort={sort} column="id" className="p-3" />
                  <SortableTh sort={sort} column="material" className="p-3" />
                  <SortableTh sort={sort} column="site" className="p-3" />
                  <SortableTh sort={sort} column="qty" className="p-3" />
                  <SortableTh sort={sort} column="requestedBy" className="p-3" />
                  <SortableTh sort={sort} column="status" className="p-3 text-center" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredRequirements.map((req) => {
                  const isExpanded = expandedReqIds.has(req.id);
                  const qty = requirementQuantityText(req);

                  return (
                    <React.Fragment key={req.id}>
                      <tr
                        onClick={() => toggleReq(req.id)}
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors ${isExpanded ? 'bg-slate-50/90 dark:bg-slate-800/50' : ''}`}
                      >
                        <td className="p-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-teal-500 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                            <span>{requirementDateOf(req) ? formatDate(requirementDateOf(req)) : '—'}</span>
                          </div>
                        </td>
                        <td className="p-3 font-mono font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                          {req.id}
                          {req.priority === 'urgent' && <span className="ml-1 text-xs font-bold text-rose-500">Urgent</span>}
                        </td>
                        <td className="p-3 font-semibold text-slate-900 dark:text-slate-100 max-w-[180px]">
                          <span className="block truncate">{requirementSubject(req)}</span>
                          {requirementPersonNote(req) && <span className="block truncate text-xs font-semibold text-slate-600 dark:text-slate-300" data-testid="requirement-for">{requirementPersonNote(req)}</span>}
                        </td>
                        <td className="p-3 text-slate-600 dark:text-slate-400 max-w-[140px] truncate">
                          <div className="flex items-center gap-1"><MapPin className="w-3 h-3 text-amber-500 shrink-0" />{req.site_name}</div>
                        </td>
                        <td className="p-3 font-mono font-bold text-amber-600 dark:text-amber-400 max-w-[160px] truncate" title={qty}>{qty}</td>
                        <td className="p-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">{req.requested_by_name}</td>
                        <td className="p-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <StageBadge stage={rowStage(req)} />
                        </td>
                      </tr>

                      {/* Expandable detail row */}
                      {isExpanded && (
                        <tr>
                          <td colSpan={7} className="p-4 bg-slate-50/60 dark:bg-elevated/70 border-b border-line">
                            {renderDetail(req, 'table')}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Phone layout: one card per requirement instead of a wide table */}
        <SortMenu sort={sort} className="lg:hidden" />
        <ul className="lg:hidden space-y-2.5" aria-label="Material requirements">
          {filteredRequirements.map((req) => {
            const isExpanded = expandedReqIds.has(req.id);
            const qty = requirementQuantityText(req);
            return (
              <li
                key={req.id}
                className="bg-surface border border-line rounded-2xl shadow-sm overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleReq(req.id)}
                  aria-expanded={isExpanded}
                  className="w-full text-left p-3.5 space-y-1 active:bg-slate-50 dark:active:bg-slate-800/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                      {requirementSubject(req)}
                      {req.priority === 'urgent' && <span className="ml-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">Urgent</span>}
                    </p>
                    <StageBadge stage={rowStage(req)} />
                  </div>
                  <p className="flex items-center gap-1 min-w-0 text-xs text-slate-600 dark:text-slate-300">
                    <MapPin className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate">{req.site_name}</span>
                    <span className="shrink-0 max-w-[55%] truncate font-semibold text-amber-700 dark:text-amber-400">• {qty}</span>
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{req.id}</span>{requirementPersonNote(req) ? ` • ${requirementPersonNote(req)}` : ''} • {req.requested_by_name} • {requirementDateOf(req) ? formatDate(requirementDateOf(req)) : '—'}
                  </p>
                </button>
                {isExpanded && (
                  <div className="p-3.5 border-t border-line bg-slate-50/60 dark:bg-elevated/70">
                    {renderDetail(req, 'card')}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        </>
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

