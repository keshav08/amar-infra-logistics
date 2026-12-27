'use client';

import { POQuotesView } from './POQuotesEditor';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import React, { useState } from 'react';
import { PurchaseOrder, SiteRequirement } from '@/types';
import { isViewOnly } from '@/lib/view-only';
import { dbStore } from '@/lib/db-store';
import { canCreatePO as roleCanCreatePO, isPOVisibleToUser, isRequirementVisibleToUser } from '@/lib/access-scope';
import { poStageLookup } from '@/lib/lifecycle';
import { indexBy } from '@/lib/index-by';
import { creditorOwnerLookup } from '@/lib/invoice-queue-export';
import { poMaterials } from '@/lib/purchase-trail';
import { ListFilterBar, useListFilter } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { poBalancePayable, poReturnState, vendorOwesBackOnPO } from '@/lib/finance';
import { poChargesWithGst } from '@/lib/po-charges';
import { StageBadge, getLifecycleRecords } from '@/components/common/StageBadge';
import { useAuth } from '@/context/AuthContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';
import { formatINR, formatRate, formatDate, validateIndianGSTIN, playChime } from '@/lib/utils';
import { typedSpecification } from '@/lib/po-lines';
import { generatePOPDF } from '@/lib/pdf-generator';
import { POEditModal } from './POEditModal';
import { POCheckButton } from '@/components/challan/POCheckModal';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import {
  Download,
  Share2,
  CheckCircle2,
  History,
  Edit,
  Truck,
  FileUp,
  RotateCcw,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { POAdvanceSection } from './POAdvanceSection';
import { PORevisionHistory } from './PORevisionHistory';
import { requirementDateOf } from '@/lib/requirement-date';
import { dateColumn, numberColumn, textColumn, useListSort, waitingColumn, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import { requirementSubject } from '@/lib/purchase-person';
import { ReceiveIntoStockButton } from './ReceiveIntoStockButton';
import { StoreApprovals } from './StoreApprovals';
import { inchargeText, isStorePurchase, poDestination, storeNameOf } from '@/lib/store-purchase';
import { poDateOf } from '@/lib/step-dates';
import { formatQty } from '@/lib/amounts';
import { lineLotTracking } from '@/lib/lot-tracking';

/** How the approved requirements awaiting a PO can be sorted: by the requirement's date, newest first. */
const AWAITING_PO_SORT_COLUMNS: SortColumn<SiteRequirement>[] = [
  // The requirement's own date, then the moment it was entered, so the same day keeps the latest on top
  dateColumn('date', 'Date', (req) => `${requirementDateOf(req)} ${req.created_at ?? ''}`),
  textColumn('id', 'ID', (req) => req.id),
  textColumn('material', 'Material / Category', (req) => requirementSubject(req)),
  textColumn('site', 'Site', (req) => req.site_name),
  waitingColumn((req) => `${requirementDateOf(req)} ${req.created_at ?? ''}`),
];

interface POListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
  onSelectPOForGRN?: (po: PurchaseOrder) => void;
  /** Starts a PO for an approved requirement that has none yet. */
  onCreatePO?: (req: SiteRequirement) => void;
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
  onCreatePO,
  onOpenInvoiceUpload,
  onOpenPurchaseReturn,
  onOpenOutstandingView,
  highlightedPOId,
  onClearHighlight,
}: POListProps) {
  const { currentUser } = useAuth();
  const { isDateInRange, presetLabel } = usePeriodFilter();
  const [poSection, setPoSection] = useState<'pos' | 'approve'>('pos');
  const [activeEditPO, setActiveEditPO] = useState<PurchaseOrder | null>(null);
  const [newlyApprovedId, setNewlyApprovedId] = useState<string | null>(null);
  const [expandedPOIds, setExpandedPOIds] = useState<Set<string>>(new Set());
  const togglePO = (id: string) => setExpandedPOIds((prev) => {
    const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s;
  });

  // The PO opened from a notification, drawn however far down the list it is, also once its highlight is gone
  const [focusedPOId, setFocusedPOId] = useState<string | null>(null);
  const clearFilters = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    if (!highlightedPOId) return;
    // A PO waiting for approval is listed under "Approve PO", every other PO under the POs list
    // (a store purchase waiting for the Director has its own card above the list)
    const opened = dbStore.getPOs().find((po) => po.id === highlightedPOId);
    const waitingApproval = opened?.status === 'Pending Approval' && !isStorePurchase(opened);
    const sectionTimer = setTimeout(() => {
      setPoSection(waitingApproval ? 'approve' : 'pos');
      clearFilters.current();
      setFocusedPOId(highlightedPOId);
    }, 0);
    const timer = setTimeout(() => {
      const el = document.getElementById(`po-card-${highlightedPOId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    const clearTimer = setTimeout(() => {
      onClearHighlight?.();
    }, 4500);
    return () => {
      clearTimeout(sectionTimer);
      clearTimeout(timer);
      clearTimeout(clearTimer);
    };
  }, [highlightedPOId, onClearHighlight]);

  const allUsers = dbStore.getUsers();
  const stageOf = poStageLookup(getLifecycleRecords());
  const canCreatePO = roleCanCreatePO(currentUser.role);
  const allPOs = dbStore
    .getPOs(selectedSiteId)
    .filter((po) => isPOVisibleToUser(po, currentUser, allUsers));
  const allChallans = dbStore.getChallans();
  const allPayments = dbStore.getPayments();
  const paymentsByPO = indexBy(allPayments, (p) => p.po_id);
  const balanceOf = (po: PurchaseOrder) => poBalancePayable(po, paymentsByPO.get(po.id) ?? []);
  const ownerOf = creditorOwnerLookup(dbStore.getVendors());

  /** How the PO list can be sorted: by the PO's date (newest first) unless a header or the phone menu says otherwise. */
  const poSortColumns: SortColumn<PurchaseOrder>[] = [
    dateColumn('date', 'Date', (po) => `${poDateOf(po)} ${po.created_at}`),
    textColumn('poNumber', 'PO Number', (po) => po.po_number),
    textColumn('vendor', 'Vendor', (po) => po.vendor_name),
    textColumn('site', 'Site', (po) => po.site_name),
    textColumn('items', 'Items', (po) => po.items.map((i) => i.item_name).join(', ')),
    numberColumn('grandTotal', 'Grand Total', (po) => po.grand_total),
    numberColumn('balance', 'Balance Payable', balanceOf),
    textColumn('status', 'Status', stageOf),
  ];
  const sort = useListSort(poSortColumns, 'date');
  const awaitingSort = useListSort(AWAITING_PO_SORT_COLUMNS, 'date');

  // Purchases for our own store wait whatever the period, so none is out of the Director's sight
  const storeApprovals = allPOs.filter((po) => po.status === 'Pending Approval' && isStorePurchase(po));
  const pendingApprovalPOs = allPOs.filter(
    (po) => po.status === 'Pending Approval' && !isStorePurchase(po) && isDateInRange(poDateOf(po))
  );
  // Requirements the Purchase Head approved that still need a PO: they wait here for the Purchase Associate
  // (A requirement for T.D waits until it is served, from stock, on POs or both: T.D note, cases 1–3)
  const requirementsAwaitingPO = awaitingSort.apply(dbStore.getRequirements())
    .filter((req) => dbStore.awaitsOrder(req))
    .filter((req) => dbStore.isForTD(req) || !allPOs.some((po) => po.requirement_id === req.id && po.status !== 'Cancelled'))
    .filter((req) => isRequirementVisibleToUser(req, currentUser, dbStore.getUsers()));
  const approvedPOs = allPOs.filter(
    (po) => po.status !== 'Pending Approval' && isDateInRange(poDateOf(po))
  );
  const canApprovePO = currentUser.role === 'director' || currentUser.role === 'purchase_head';
  /** Editing, invoicing and returning a PO is the purchase team's work; a Site Engineer only receives against it. */
  const canManagePO = currentUser.role !== 'site_engineer' && !isViewOnly(currentUser);

  // Both sections keep the same chosen sort
  const sectionPOs = poSection === 'approve' ? pendingApprovalPOs : approvedPOs;
  const filter = useListFilter(sectionPOs, (po) => ({
    owner: ownerOf(po.vendor_id, po.vendor_name),
    party: po.vendor_name,
    site: po.site_name,
    materials: poMaterials(po),
    status: stageOf(po),
    text: [po.po_number, po.vendor_name, po.site_name, storeNameOf(po), ...po.items.map((i) => i.item_name)],
  }));
  React.useEffect(() => {
    clearFilters.current = filter.clear;
  });
  const filteredPOs = sort.apply(filter.rows);
  const paged = usePagedRows(filteredPOs, `${poSection} ${filter.key} ${sort.key} ${sort.direction}`, focusedPOId ? (po) => po.id === focusedPOId : undefined);

  // POs in this section across all periods, so the empty state can offer to widen the period
  const sectionTotal = allPOs.filter((po) =>
    poSection === 'approve' ? po.status === 'Pending Approval' && !isStorePurchase(po) : po.status !== 'Pending Approval'
  ).length;

  const handleApprovePO = (po: PurchaseOrder) => {
    playChime('approve');
    dbStore.approvePO(po.id, currentUser.name, currentUser.role);
    setNewlyApprovedId(po.id);
    setPoSection('pos');
    filter.clear();
    setFocusedPOId(po.id);
  };

  const allGRNs = dbStore.getGRNs();

  const handleDownloadPDF = (po: PurchaseOrder) => {
    try {
      const doc = generatePOPDF(po, { directorName: dbStore.getRequirementById(po.requirement_id)?.confirmed_with_director_name });
      doc.save(`${po.po_number}.pdf`);
    } catch (err) {
      console.error('PDF download error:', err);
    }
  };

  const handleShareWhatsApp = (po: PurchaseOrder) => {
    const text = encodeURIComponent(
      `*AMAR INFRA - PURCHASE ORDER ${po.po_number}*\n` +
      `${isStorePurchase(po) ? 'Store' : 'Site'}: ${poDestination(po)}\n` +
      `Vendor: ${po.vendor_name}\n` +
      `Material: ${po.items.map((i) => `${i.item_name} (${i.quantity} ${i.unit})`).join(', ')}\n` +
      `Grand Total: ${formatINR(po.grand_total)}\n` +
      `Expected Delivery: ${formatDate(po.delivery_date)}\n` +
      `Incharge: ${inchargeText(po)}\n` +
      (po.vehicle_number ? `Vehicle: ${po.vehicle_number}\n` : '') +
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

      <StoreApprovals
        pos={storeApprovals}
        highlightedPOId={highlightedPOId}
        onEdit={setActiveEditPO}
        onApproved={(po) => {
          setNewlyApprovedId(po.id);
          setPoSection('pos');
          filter.clear();
          setFocusedPOId(po.id);
          setExpandedPOIds((prev) => new Set(prev).add(po.id));
        }}
      />

      {/* POs vs Approve PO Queue Switcher (only shown if legacy Pending Approval POs exist) */}
      {pendingApprovalPOs.length > 0 && (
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
              POs ({poSection === 'pos' ? filteredPOs.length : approvedPOs.length})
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
              <span
                className={`px-1.5 py-0.2 rounded-full text-xs font-black ${
                  poSection === 'approve'
                    ? 'bg-slate-950 text-amber-400'
                    : 'bg-amber-500 text-slate-950'
                }`}
              >
                {pendingApprovalPOs.length}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Approved requirements waiting for a PO */}
      {poSection === 'pos' && requirementsAwaitingPO.length > 0 && (
        <section
          aria-label="Approved requirements awaiting PO"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3.5 space-y-2"
        >
          <h2 className="text-xs font-black text-amber-700 dark:text-amber-300">
            Approved Requirements — PO Pending ({requirementsAwaitingPO.length})
          </h2>
          <SortMenu sort={awaitingSort} />
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {requirementsAwaitingPO.map((req) => (
              <li
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface border border-line p-2.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{req.id}</span>
                  <span className="text-slate-700 dark:text-slate-200 font-semibold"> • {requirementSubject(req)}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                    {req.site_name} •{' '}
                    {req.confirmed_with_director_name
                      ? `Approved by Director ${req.confirmed_with_director_name}${
                          req.reviewed_by && req.reviewed_by !== req.confirmed_with_director_name ? `, recorded by ${req.reviewed_by}` : ''
                        }`
                      : `Approved by ${req.reviewed_by ?? 'Purchase Head'}`}
                  </span>
                </div>
                {canCreatePO && onCreatePO && (
                  <button
                    type="button"
                    onClick={() => onCreatePO(req)}
                    className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs active:scale-95"
                  >
                    Create PO
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Search and filters, the same bar as the Challan, GRN and Invoice lists */}
      <div className="bg-surface border border-line rounded-2xl p-3 sm:p-4 shadow-sm">
        <ListFilterBar filter={filter} testId="po" placeholder="Search PO, party, site or material">
          {onOpenOutstandingView && (
            <button
              type="button"
              onClick={onOpenOutstandingView}
              className="max-sm:hidden h-10 px-3 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30 font-bold flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95"
            >
              <Truck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>Outstanding Deliveries</span>
            </button>
          )}
        </ListFilterBar>
      </div>

      {/* PO List Table */}
      {filteredPOs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl">
          <PeriodEmptyState
            message={
              sectionPOs.length > 0
                ? 'No purchase orders match these filters.'
                : sectionTotal > 0
                ? `No purchase orders in ${presetLabel}. ${sectionTotal} exist in other periods.`
                : 'No purchase orders found.'
            }
            showAllTime={sectionPOs.length === 0 && sectionTotal > 0}
          />
        </div>
      ) : (
        <>
        <SortMenu sort={sort} className="md:hidden" />
        <div className="bg-surface border border-line rounded-2xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left max-md:block">
              <thead className="bg-surface-muted text-slate-600 dark:text-slate-300 border-b border-line max-md:hidden">
                <tr>
                  <SortableTh sort={sort} column="date" className="p-3" />
                  <SortableTh sort={sort} column="poNumber" className="p-3" />
                  <SortableTh sort={sort} column="vendor" className="p-3" />
                  <SortableTh sort={sort} column="site" className="p-3" />
                  <SortableTh sort={sort} column="items" className="p-3" />
                  <SortableTh sort={sort} column="grandTotal" className="p-3 text-right" />
                  <SortableTh sort={sort} column="balance" className="p-3 text-right" />
                  <SortableTh sort={sort} column="status" className="p-3 text-center">
                    Status / Action
                  </SortableTh>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 max-md:block">
                {paged.rows.map((po) => {
                  const isHighlighted = highlightedPOId === po.id || newlyApprovedId === po.id;
                  const isExpanded = expandedPOIds.has(po.id);
                  const isGstinValid = validateIndianGSTIN(po.vendor_gstin);
                  const net = isExpanded ? dbStore.getPONetPosition(po.id) : null;
                  // Goods returned after the bills were paid: the vendor owes that back (Changes.pdf 3.2)
                  const owedBack = isExpanded ? vendorOwesBackOnPO(po.id, dbStore.getPurchaseReturns(), allPayments) : null;

                  return (
                    <React.Fragment key={po.id}>
                      <tr
                        id={`po-card-${po.id}`}
                        onClick={() => togglePO(po.id)}
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:p-3 max-md:[grid-template-areas:'po_stage'_'vendor_balance'_'items_date'] ${
                          isExpanded ? 'bg-slate-50/90 dark:bg-slate-800/50' : ''
                        } ${isHighlighted ? 'ring-2 ring-inset ring-teal-500/50' : ''}`}
                      >
                        <td className="p-3 max-md:p-0 max-md:[grid-area:date] max-md:justify-self-end text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-teal-500 shrink-0 max-md:hidden" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 max-md:hidden" />}
                            <span>{formatDate(poDateOf(po))}</span>
                          </div>
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:po] max-md:min-w-0 max-md:truncate">
                          <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{po.po_number}</span>
                          <span className={`block text-xs text-teal-600 dark:text-teal-400 font-mono ${po.revision_number ? 'max-md:inline max-md:ml-1.5' : 'max-md:hidden'}`}>Rev.{po.revision_number || 0}</span>
                          {po.requirement_id && <span className="text-xs text-slate-400 font-mono max-md:hidden">←{po.requirement_id}</span>}
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:vendor] max-md:min-w-0 font-semibold text-slate-900 dark:text-slate-100 max-w-[160px] max-md:max-w-none">
                          <span className="truncate block">{po.vendor_name}</span>
                          <span className={`text-xs font-mono px-1 py-0.5 rounded border max-md:hidden ${isGstinValid ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30' : 'bg-amber-500/10 text-amber-400 border-amber-500/30'}`}>
                            {isGstinValid ? 'GST ✓' : 'GST?'}
                          </span>
                        </td>
                        <td className="p-3 max-md:hidden text-slate-600 dark:text-slate-400 max-w-[130px] truncate">{poDestination(po)}</td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:items] max-md:min-w-0 text-slate-700 dark:text-slate-300 max-w-[160px] max-md:max-w-none max-md:text-slate-500 max-md:dark:text-slate-400">
                          <span className="truncate block">
                            <span className="md:hidden">{poDestination(po)}{' • '}</span>
                            {po.items.map(i => i.item_name).join(', ')}
                            {po.vehicle_number && <span className="font-mono">{' • '}{po.vehicle_number}</span>}
                          </span>
                          <span className="text-xs text-slate-400 max-md:hidden">Delivery: {formatDate(po.delivery_date)}</span>
                        </td>
                        <td className="p-3 max-md:hidden text-right font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {formatINR(po.grand_total)}
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:balance] text-right font-mono font-bold text-amber-500 whitespace-nowrap max-md:text-sm">
                          {po.status === 'Cancelled' ? (
                            <span className="text-xs font-sans font-semibold text-slate-500 dark:text-slate-400">Nothing to pay</span>
                          ) : (
                            <>
                              {formatINR(balanceOf(po))}
                              <span className="md:hidden text-xs font-sans font-semibold text-slate-500 dark:text-slate-400"> to pay</span>
                            </>
                          )}
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:stage] max-md:justify-self-end text-center" onClick={(e) => e.stopPropagation()}>
                          <StageBadge stage={stageOf(po)} />
                        </td>
                      </tr>

                      {/* Expandable detail row */}
                      {isExpanded && (
                        <tr className="max-md:block">
                          <td colSpan={8} className="p-4 max-md:p-3 max-md:block bg-slate-50/60 dark:bg-elevated/70 border-b border-line">
                            <div>
                            {(() => {
                              // The Director who approved its requirement (Changes.pdf 2.0)
                              const director = po.approving_director_name || (po.requirement_id ? dbStore.getRequirementById(po.requirement_id)?.confirmed_with_director_name : undefined);
                              if (po.td_approver_name) {
                                return (
                                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-2" data-testid="po-td-approver">
                                    Requirement approved by {po.td_approver_name} (T.D approver)
                                  </p>
                                );
                              }
                              return director ? (
                                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-2" data-testid="po-approving-director">
                                  {isStorePurchase(po) ? 'Approved by' : 'Requirement approved by'} Director {director}
                                </p>
                              ) : null;
                            })()}
                            {isStorePurchase(po) && (
                              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2" data-testid="po-store">
                                For our own {storeNameOf(po)}. Store incharge: {inchargeText(po)}
                              </p>
                            )}
                            {po.rejected_at && (
                              <p className="mb-3 p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs font-semibold text-rose-700 dark:text-rose-300" data-testid="po-rejected">
                                Rejected by {po.rejected_by_name}, {formatDate(po.rejected_at)}: {po.rejection_reason}
                              </p>
                            )}
                            {/* Deliveries the site refused on a PO with no challan (client 11 Dec, item 8) */}
                            {(po.delivery_rejections?.length ?? 0) > 0 && (
                              <div className="mb-3 p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs space-y-1" data-testid={`po-delivery-rejections-${po.id}`}>
                                <span className="font-bold text-rose-700 dark:text-rose-300 block">Delivery refused at site: nothing received</span>
                                {po.delivery_rejections!.map((r) => (
                                  <p key={r.id} className="text-slate-700 dark:text-slate-300">
                                    {formatDate(r.rejected_at)}, {r.rejected_by_name}
                                    {r.vehicle_number ? `, vehicle ${r.vehicle_number}` : ''}: {r.reason}
                                  </p>
                                ))}
                              </div>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs mb-3">
                              {/* Items lot tracking */}
                              <div className="space-y-1.5">
                                <span className="text-slate-400 block text-xs font-bold">Items & Lot Tracking</span>
                                {po.items.map((it) => {
                                  const lot = lineLotTracking(po, it, allChallans, allGRNs);
                                  const directBill = dbStore.isDirectBill(po);
                                  const netLine = net?.lines.find((l) => l.lineId === it.id);
                                  return (
                                    <div key={it.id} className="p-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                      <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-200 mb-1">
                                        <span>{it.item_name}</span>
                                        <span>{formatINR(it.amount)}</span>
                                      </div>
                                      <span className="text-xs text-slate-500 block mb-1.5">Rate: {formatRate(it.rate)}/{it.unit}{it.rate_incl_gst ? ` (${formatRate(it.rate_incl_gst)} incl. GST)` : ''}{typedSpecification(it) ? ` • ${typedSpecification(it)}` : ''}</span>
                                      {directBill ? (
                                        <p className="text-xs text-slate-600 dark:text-slate-300" data-testid="po-direct-bill">
                                          Ordered <strong>{formatQty(it.quantity)} {it.unit}</strong>. Diesel: upload the invoice next.
                                        </p>
                                      ) : (
                                      <div className={`grid ${isStorePurchase(po) ? 'grid-cols-3' : 'grid-cols-4'} gap-1 text-xs text-center`}>
                                        {[['Ordered', lot.ordered, 'text-slate-600 dark:text-slate-300'], [lot.movedLabel, lot.moved, 'text-blue-500'], ['Outstanding', lot.outstanding, lot.outstanding > 0 ? 'text-amber-500' : 'text-emerald-500'], ...(isStorePurchase(po) ? [] : [['Stock', lot.stock, 'text-teal-500'] as const])].map(([label, val, cls]) => (
                                          <div key={String(label)} className="bg-white dark:bg-slate-950 rounded p-1 border border-slate-200 dark:border-slate-800">
                                            <span className="text-slate-400 block">{label}</span>
                                            <span className={`font-bold ${cls}`}>{formatQty(Number(val))} {it.unit}</span>
                                          </div>
                                        ))}
                                      </div>
                                      )}
                                      {netLine && netLine.delivered > 0 && (
                                        <div className="grid grid-cols-3 gap-1 text-xs text-center mt-1" aria-label={`Net position of ${it.item_name}`}>
                                          {[['Delivered', netLine.delivered, 'text-emerald-600 dark:text-emerald-400'], ['Returned', netLine.returned, netLine.returned > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'], ['Net kept', netLine.net, 'text-slate-900 dark:text-slate-100']].map(([label, val, cls]) => (
                                            <div key={String(label)} className="bg-white dark:bg-slate-950 rounded p-1 border border-slate-200 dark:border-slate-800">
                                              <span className="text-slate-400 block">{label}</span>
                                              <span className={`font-bold ${cls}`}>{formatQty(Number(val))} {it.unit}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Financial + Actions */}
                              <div className="space-y-3">
                                <div>
                                  <span className="text-slate-400 block text-xs font-bold mb-1">Financials</span>
                                  <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400"><span>Grand Total:</span><span className="font-bold text-amber-500">{formatINR(po.grand_total)}</span></div>
                                    {poChargesWithGst(po) > 0 && <div className="flex justify-between text-slate-500 dark:text-slate-400"><span>of which freight &amp; charges:</span><span>{formatINR(poChargesWithGst(po))}</span></div>}
                                    {po.advance_amount_paid > 0 && <div className="flex justify-between text-emerald-500"><span>Advance Adj.:</span><span>-{formatINR(po.advance_amount_paid)}</span></div>}
                                    <div className="flex justify-between font-bold text-slate-800 dark:text-slate-200 border-t border-slate-200 dark:border-slate-800 pt-1"><span>Balance Payable:</span><span>{formatINR(balanceOf(po))}</span></div>
                                    {owedBack && owedBack.amount > 0 && (
                                      <div className="flex justify-between font-semibold text-emerald-700 dark:text-emerald-400" data-testid={`po-owed-back-${po.id}`}>
                                        <span>Vendor owes back{owedBack.debitNotes.length ? ` (${owedBack.debitNotes.join(', ')})` : ''}:</span>
                                        <span>{formatINR(owedBack.amount)}</span>
                                      </div>
                                    )}
                                    {net && (net.deliveredValue > 0 || net.returnCount > 0) && (
                                      <div className="border-t border-slate-200 dark:border-slate-800 pt-1 mt-1 space-y-1">
                                        <div className="flex justify-between text-slate-600 dark:text-slate-400"><span>Delivered value:</span><span>{formatINR(net.deliveredValue)}</span></div>
                                        {net.returnedValue > 0 && <div className="flex justify-between text-rose-600 dark:text-rose-400"><span>Returned (debit notes):</span><span>-{formatINR(net.returnedValue)}</span></div>}
                                        <div className="flex justify-between font-bold text-slate-800 dark:text-slate-200"><span>Net value kept:</span><span>{formatINR(net.netValue)}</span></div>
                                        {net.creditOwedByVendor > 0 && (
                                          <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold"><span>Credit owed by vendor:</span><span>{formatINR(net.creditOwedByVendor)}</span></div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <POAdvanceSection po={po} />

                                <POQuotesView po={po} />

                                <PORevisionHistory po={po} />

                                {net && net.returns.length > 0 && (
                                  <div>
                                    <span className="text-slate-400 block text-xs font-bold mb-1">Returns to vendor ({net.returns.length})</span>
                                    <ul className="space-y-1">
                                      {net.returns.map((r) => (
                                        <li key={r.id} className="p-2 rounded-xl bg-rose-500/5 border border-rose-500/20 text-xs">
                                          <div className="flex justify-between gap-2 font-semibold text-slate-800 dark:text-slate-200">
                                            <span className="font-mono">{r.debit_note_number ?? r.return_number}</span>
                                            <span className="text-rose-600 dark:text-rose-400">-{formatINR(r.debit_note_amount)}</span>
                                          </div>
                                          <span className="text-slate-500 dark:text-slate-400 block">
                                            {formatDate(r.date)} • {r.lines.map((l) => `${l.item_name} ${l.qty_returned} ${l.unit}`).join(', ')}
                                            {r.vendor_return_challan_number ? ` • Return challan ${r.vendor_return_challan_number}` : ''}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                <div>
                                  <span className="text-slate-400 block text-xs font-bold mb-1.5">Actions</span>
                                  <div className="flex flex-wrap gap-2">
                                    <button onClick={() => onOpenAudit('po', po.id)} className="text-xs text-slate-500 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors active:scale-95">
                                      <History className="w-3.5 h-3.5" /><span>Audit</span>
                                    </button>
                                    <DeleteEntryButton kind="po" record={po as unknown as { id: string } & Record<string, unknown>} />
                                    {po.status === 'Pending Approval' ? (
                                      <>
                                        {canApprovePO ? (
                                          <button onClick={() => handleApprovePO(po)} className="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95">
                                            <CheckCircle2 className="w-3.5 h-3.5" /><span>Approve PO</span>
                                          </button>
                                        ) : (
                                          <span className="px-2.5 py-1 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/30 text-xs font-bold">Awaiting Approval</span>
                                        )}
                                        {canManagePO && (
                                          <button onClick={() => setActiveEditPO(po)} className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-semibold flex items-center gap-1 active:scale-95">
                                            <Edit className="w-3.5 h-3.5" /><span>Edit</span>
                                          </button>
                                        )}
                                      </>
                                    ) : po.rejected_at ? null : (
                                      <>
                                        <button onClick={() => handleShareWhatsApp(po)} className="p-1.5 rounded-xl bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 active:scale-95" title="Share WhatsApp"><Share2 className="w-3.5 h-3.5" /></button>
                                        <button onClick={() => handleDownloadPDF(po)} className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1 active:scale-95">
                                          <Download className="w-3.5 h-3.5" /><span>PDF</span>
                                        </button>
                                        {canManagePO && onOpenInvoiceUpload && (
                                          <button onClick={() => onOpenInvoiceUpload!(po.id)} className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-semibold flex items-center gap-1 active:scale-95">
                                            <FileUp className="w-3.5 h-3.5" /><span>Invoice</span>
                                          </button>
                                        )}
                                        {canManagePO && onOpenPurchaseReturn && poReturnState(po, { grns: dbStore.getGRNs(), challans: allChallans, priorReturns: dbStore.getPurchaseReturns() }) === 'returnable' && (
                                          <button onClick={() => onOpenPurchaseReturn!(po.id)} className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 active:scale-95">
                                            <RotateCcw className="w-3.5 h-3.5" /><span>Return to vendor</span>
                                          </button>
                                        )}
                                        {po.requires_director_reapproval && currentUser.role === 'director' && (
                                          <button onClick={() => { playChime('approve'); dbStore.reapproveRevisedPO(po.id, currentUser.name, undefined, currentUser.role); }} className="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95">
                                            <CheckCircle2 className="w-3.5 h-3.5" /><span>Approve Revision</span>
                                          </button>
                                        )}
                                        {canManagePO && po.status !== 'Received' && (
                                          <button onClick={() => setActiveEditPO(po)} className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-semibold flex items-center gap-1 active:scale-95">
                                            <Edit className="w-3.5 h-3.5" /><span>Edit</span>
                                          </button>
                                        )}
                                        {po.status !== 'Received' && po.challan_required !== false && !dbStore.isDirectBill(po) && onSelectPOForGRN && (
                                          <button onClick={() => onSelectPOForGRN(po)} className="px-3 py-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1 shadow active:scale-95">
                                            <span>Receive (GRN)</span>
                                          </button>
                                        )}
                                        <ReceiveIntoStockButton po={po} />
                                        <POCheckButton po={po} className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1 active:scale-95" />
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ShowMore paged={paged} className="border-t border-line" />
        </div>
        </>
      )}
      {/* Edit PO Revision Modal */}
      {activeEditPO && (
        <POEditModal
          po={activeEditPO}
          isOpen={Boolean(activeEditPO)}
          onClose={() => setActiveEditPO(null)}
          onSuccess={() => setActiveEditPO(null)}
          onAddChallan={
            onSelectPOForGRN
              ? (p) => {
                  setActiveEditPO(null);
                  onSelectPOForGRN(p);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

