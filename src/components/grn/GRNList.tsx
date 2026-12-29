'use client';

import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import React, { useState } from 'react';
import { GoodsReceiptNote } from '@/types';
import { isViewOnly } from '@/lib/view-only';
import { poPlaceName } from '@/lib/store-places';
import { dbStore } from '@/lib/db-store';
import { isGRNVisibleToUser } from '@/lib/access-scope';
import { grnVerifierIds, isGRNVerifier, verifiersPending, waitsForVerifier } from '@/lib/grn-verify';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { formatDate, formatDateTime, playChime, toLocalDateKey } from '@/lib/utils';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';
import { receivedDateOf } from '@/lib/step-dates';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import {
  Image as ImageIcon,
  History,
  Scale,
  X,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { NoPhotoTag } from './ReceiptProofTag';
import { dateColumn, numberColumn, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import { formatQty } from '@/lib/amounts';
import { indexBy } from '@/lib/index-by';
import { creditorOwnerLookup } from '@/lib/invoice-queue-export';
import { resolveMaterialCategory } from '@/lib/finance';
import { ListFilterBar, useListFilter } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';

/** A receipt the Director dated before the day it was recorded (QA 1112, K1). */
const backDated = (grn: GoodsReceiptNote) => Boolean(grn.received_date) && grn.received_date !== toLocalDateKey(grn.created_at);
/** When the goods came: the day as dated, or for a receipt made that day the time it was recorded. */
const receivedOnText = (grn: GoodsReceiptNote) => (backDated(grn) ? formatDate(grn.received_date) : formatDateTime(grn.created_at));

/** The filter's name for where a receipt stands, as its row shows it. */
const GRN_STATUS_LABELS: Record<NonNullable<GoodsReceiptNote['site_validation_status']>, string> = {
  Pending: 'Not validated',
  Validated: 'Validated',
  'Discrepancy Reported': 'Flagged',
};

interface GRNListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
  /** Records goods from this receipt going back to the vendor (purchase team only). */
  onReturnGoods?: (poId: string, grnId: string) => void;
}

export function GRNList({ onOpenAudit, selectedSiteId, onReturnGoods }: GRNListProps) {
  const { currentUser } = useAuth();
  const { isDateInRange, presetLabel } = usePeriodFilter();
  const canReturnGoods = Boolean(onReturnGoods) && currentUser.role !== 'site_engineer' && !isViewOnly(currentUser);
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();
  const [toVerifyOnly, setToVerifyOnly] = useState(false);
  const [viewingAttachments, setViewingAttachments] = useState<GoodsReceiptNote | null>(null);
  const [expandedGRNIds, setExpandedGRNIds] = useState<Set<string>>(new Set());
  const toggleGRN = (id: string) => setExpandedGRNIds((prev) => {
    const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s;
  });

  useModalDismiss({
    isOpen: Boolean(viewingAttachments),
    onDismiss: () => setViewingAttachments(null),
    modalId: `grn-attachments-${viewingAttachments?.id || 'modal'}`,
    priority: 15,
  });

  const settings = dbStore.getAppSettings();
  // The two verifiers see every receipt, not only their own materials: each one waits for both
  const verifier = isGRNVerifier(currentUser.id, settings);
  const allUsers = dbStore.getUsers();
  // Each receipt's PO, challans and requirement, looked up once for the whole list and not searched for on every row
  const allPOs = dbStore.getPOs();
  const poById = new Map(allPOs.map((p) => [p.id, p]));
  const poByNumber = new Map(allPOs.map((p) => [p.po_number, p]));
  const poOfGRN = (grn: GoodsReceiptNote) => poById.get(grn.po_id) ?? poByNumber.get(grn.po_number);
  // A store purchase's receipt shows at its store, not at Head Office (Karan, 28 Dec)
  const siteShown = (grn: GoodsReceiptNote) => poPlaceName(poOfGRN(grn)?.stock_store ? poOfGRN(grn)! : grn);
  const allGRNs = dbStore
    .getGRNs(selectedSiteId)
    .filter((grn) => {
      const po = poById.get(grn.po_id);
      return verifier || isGRNVisibleToUser(grn, currentUser, allUsers, po ? [po] : []);
    });
  // Receipts this person is one of the two to verify, whatever the period (Sunny, 22 Dec)
  const waitingForMe = allGRNs.filter((g) => waitsForVerifier(g, currentUser.id, settings));
  const showingToVerify = toVerifyOnly && waitingForMe.length > 0;
  const challansByPO = indexBy(dbStore.getChallans(), (c) => c.po_id);
  const requirementById = new Map(dbStore.getRequirements().map((r) => [r.id, r]));
  const ownerOf = creditorOwnerLookup(dbStore.getVendors());

  // How the receipts can be sorted: newest first unless a header or the phone menu says otherwise
  const grnSortColumns: SortColumn<GoodsReceiptNote>[] = [
    dateColumn('date', 'Date & GRN / Lot', (grn) => `${receivedDateOf(grn)} ${grn.created_at}`),
    textColumn('requirement', 'Requirement', (grn) => grn.requirement_id || poOfGRN(grn)?.requirement_id),
    textColumn('po', 'PO Approved', (grn) => grn.po_number),
    textColumn('challan', 'Challan Created', (grn) => {
      const challan = challansByPO.get(grn.po_id)?.[0];
      return challan ? challan.challan_number : grn.vehicle_number;
    }),
    textColumn('material', 'Material & Site', (grn) => `${grn.item_name} ${siteShown(grn)}`),
    numberColumn('received', 'Received', (grn) => grn.qty_received),
    textColumn('validation', 'Validate Items Received', (grn) => grn.site_validation_status || 'Pending'),
  ];
  const sort = useListSort(grnSortColumns, 'date');

  // The header's period, by the day the goods were received as entered (QA 1112, K2)
  const grnsInPeriod = allGRNs.filter((g) => isDateInRange(receivedDateOf(g)));
  const filter = useListFilter(showingToVerify ? waitingForMe : grnsInPeriod, (g) => {
    const po = poOfGRN(g);
    const line = po?.items.find((i) => i.id === g.po_line_id) ?? po?.items.find((i) => i.item_name === g.item_name);
    return {
      owner: ownerOf(po?.vendor_id, po?.vendor_name),
      party: po?.vendor_name,
      site: siteShown(g),
      materials: [resolveMaterialCategory({ category: line?.category, item_name: g.item_name })],
      status: GRN_STATUS_LABELS[g.site_validation_status || 'Pending'],
      text: [g.id, g.po_number, g.vehicle_number, g.item_name, siteShown(g), po?.vendor_name],
    };
  });
  const filteredGRNs = sort.apply(filter.rows);
  const paged = usePagedRows(filteredGRNs, `${showingToVerify} ${filter.key} ${sort.key} ${sort.direction}`);

  return (
    <div className="space-y-4">
      {/* Attachments Viewer Modal */}
      {viewingAttachments && (
        <div className="fixed inset-0 z-60 bg-black/90 flex flex-col items-center justify-end sm:justify-center p-0 sm:p-4">
          <div className="w-full max-w-3xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100">
            {/* Mobile Sheet Handle */}
            <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-2 sm:hidden shrink-0" />

            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-sm sm:text-base text-amber-400">
                  {viewingAttachments.id} • Attached Site Evidence
                </h3>
                <p className="text-xs text-slate-400">
                  Vehicle: {viewingAttachments.vehicle_number} • Lot {viewingAttachments.lot_number}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewingAttachments(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1 transition-all"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t('back')}</span>
                </button>
                <button
                  onClick={() => setViewingAttachments(null)}
                  className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
                  title="Close (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {Object.entries(viewingAttachments.attachments).map(([key, url]) => {
                if (!url) return null;
                const time =
                  viewingAttachments.attachment_timestamps[
                    key as keyof typeof viewingAttachments.attachment_timestamps
                  ];

                return (
                  <div
                    key={key}
                    onClick={() => {
                      openLightbox({
                        url,
                        title: `${viewingAttachments.id} • ${key.replace(/_/g, ' ').toUpperCase()}`,
                        subtitle: `Vehicle: ${viewingAttachments.vehicle_number} • Lot ${viewingAttachments.lot_number} • ${viewingAttachments.site_name}`,
                        timestamp: time,
                      });
                    }}
                    className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 cursor-pointer hover:border-amber-500/60 transition-all group"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-300 capitalize truncate">
                        {key.replace(/_/g, ' ')}
                      </span>
                      <span className="text-xs text-amber-400 group-hover:underline flex items-center gap-0.5">
                        <ImageIcon className="w-3 h-3" /> Zoom
                      </span>
                    </div>
                    <div className="rounded-lg overflow-hidden border border-slate-800 h-40 bg-black relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt={key} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                      <div className="absolute inset-0 bg-slate-950/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <span className="bg-slate-900/90 text-amber-400 text-xs px-2 py-0.5 rounded-full font-mono">
                          Tap to Inspect
                        </span>
                      </div>
                    </div>
                    {time && (
                      <span className="text-xs text-amber-400 font-mono block truncate">
                        Captured: {time}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Search and filters, the same bar as the PO, Challan and Invoice lists */}
      <div className="bg-surface border border-line rounded-2xl p-3 sm:p-4 shadow-sm">
        <ListFilterBar filter={filter} testId="grn" placeholder="Search GRN, PO, party, site, vehicle or material" />
      </div>

      {waitingForMe.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200" data-testid="grn-to-verify">
          <span className="font-bold">
            {waitingForMe.length} receipt{waitingForMe.length === 1 ? ' waits' : 's wait'} for you to verify. A bill can be paid once both people have.
          </span>
          <button
            type="button"
            onClick={() => setToVerifyOnly((on) => !on)}
            aria-pressed={showingToVerify}
            data-testid="grn-to-verify-only"
            className="px-3 h-9 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
          >
            {showingToVerify ? 'Show all receipts' : 'Show only these'}
          </button>
        </div>
      )}

      {/* GRN List Table */}
      {/* Phones: the table's headers are hidden, so sort from here */}
      {filteredGRNs.length > 0 && <SortMenu sort={sort} className="md:hidden" />}
      {filteredGRNs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-slate-500">
          {allGRNs.length > grnsInPeriod.length && grnsInPeriod.length === 0 ? (
            <PeriodEmptyState message={`No goods received in ${presetLabel}. ${allGRNs.length} received in other periods.`} showAllTime />
          ) : (
            <p className="text-sm font-medium">{grnsInPeriod.length > 0 ? 'No receipts match these filters.' : 'No Goods Receipt Notes found.'}</p>
          )}
        </div>
      ) : (
        <div className="bg-surface border border-line rounded-2xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left max-md:block">
              <thead className="bg-surface-muted text-slate-600 dark:text-slate-300 border-b border-line max-md:hidden">
                <tr>
                  <SortableTh sort={sort} column="date" className="p-3" />
                  <SortableTh sort={sort} column="requirement" className="p-3" />
                  <SortableTh sort={sort} column="po" className="p-3" />
                  <SortableTh sort={sort} column="challan" className="p-3" />
                  <SortableTh sort={sort} column="material" className="p-3" />
                  <SortableTh sort={sort} column="received" className="p-3 text-right" />
                  <SortableTh sort={sort} column="validation" className="p-3 text-center" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 max-md:block">
                {paged.rows.map((grn) => {
                  const hasAttachments = Object.values(grn.attachments).some(Boolean);
                  const isExpanded = expandedGRNIds.has(grn.id);
                  const linkedPO = poOfGRN(grn);
                  const reqId = grn.requirement_id || linkedPO?.requirement_id;
                  const linkedReq = reqId ? requirementById.get(reqId) : undefined;
                  const linkedChallans = challansByPO.get(grn.po_id) ?? [];
                  const challanQty = linkedChallans.reduce(
                    (sum, c) => sum + c.lines.reduce((lSum, l) => lSum + l.qty_sent_site, 0),
                    0
                  );
                  const reqQtyText = linkedReq
                    ? linkedReq.steel_details
                      ? `${linkedReq.steel_details.total_ton} MT`
                      : linkedReq.item_details
                      ? `${linkedReq.item_details.quantity} ${linkedReq.item_details.unit}`
                      : `${linkedReq.items?.length || 1} line(s)`
                    : '—';
                  const validationStatus = grn.site_validation_status || 'Pending';
                  const discrepancyClass =
                    grn.discrepancy_flag === 'exact'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                      : grn.discrepancy_flag === 'short'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30';

                  return (
                    <React.Fragment key={grn.id}>
                      <tr
                        onClick={() => toggleGRN(grn.id)}
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:p-3 max-md:[grid-template-areas:'item_qty'_'item_action'_'ref_action'] ${isExpanded ? 'bg-slate-50/90 dark:bg-slate-800/50' : ''}`}
                      >
                        <td className="p-3 max-md:p-0 max-md:[grid-area:ref] max-md:min-w-0 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-teal-500 shrink-0 max-md:hidden" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 max-md:hidden" />}
                            <div className="min-w-0 max-md:truncate">
                              <span className="font-mono font-bold text-amber-600 dark:text-amber-400 block max-md:inline">{grn.id}</span>
                              <span className="hidden max-md:inline" aria-hidden="true"> • </span>
                              <span className="text-xs text-purple-600 dark:text-purple-400 font-bold">Lot #{grn.lot_number}</span>
                              <span className="md:hidden"> • <span className="font-mono">{grn.po_number}</span></span>
                              <span className="text-xs text-slate-400 block max-md:hidden">{receivedOnText(grn)}</span>
                            </div>
                          </div>
                        </td>
                        <td className="p-3 max-md:hidden whitespace-nowrap">
                          {reqId ? (
                            <>
                              <span className="font-mono font-bold text-amber-600 dark:text-amber-400 block">{reqId}</span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                Req: {reqQtyText} • {linkedReq?.status || 'Approved'}
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-400 italic text-xs">Unlinked</span>
                          )}
                        </td>
                        <td className="p-3 max-md:hidden whitespace-nowrap">
                          <span className="font-mono font-bold text-teal-600 dark:text-teal-400 block">{grn.po_number}</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            PO: {grn.qty_ordered} {grn.unit} • {linkedPO?.status || 'Issued'}
                          </span>
                        </td>
                        <td className="p-3 max-md:hidden whitespace-nowrap">
                          {linkedChallans.length > 0 ? (
                            <>
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 block">
                                {linkedChallans[0].challan_number}
                                {linkedChallans.length > 1 ? ` (+${linkedChallans.length - 1})` : ''}
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                Sent: {challanQty} {grn.unit} • {grn.vehicle_number}
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="font-mono text-slate-500 block">{grn.vehicle_number}</span>
                              <span className="text-xs text-slate-400">Direct GRN</span>
                            </>
                          )}
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:item] max-md:min-w-0 max-w-[160px] max-md:max-w-none">
                          <span className="font-semibold text-slate-900 dark:text-slate-100 block truncate max-md:text-sm">{grn.item_name}</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">
                            {siteShown(grn)}
                            {linkedPO?.vehicle_number && (
                              <span title="Vehicle on the PO"> • <span className="font-mono">{linkedPO.vehicle_number}</span></span>
                            )}
                            <span className="md:hidden"> • {formatDate(receivedDateOf(grn))}</span>
                          </span>
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:qty] text-right whitespace-nowrap">
                          <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 block">
                            {formatQty(grn.qty_received)} {grn.unit}
                          </span>
                          <span className={`inline-block mt-0.5 px-1.5 py-0.2 rounded-full text-xs font-bold capitalize border ${discrepancyClass}`}>
                            {grn.discrepancy_flag}
                          </span>
                          {grn.receipt_proof === 'none' && <span className="block mt-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">No document</span>}
                        </td>
                        <td className="p-3 max-md:p-0 max-md:[grid-area:action] max-md:self-center max-md:justify-self-end text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {validationStatus === 'Validated' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Validated{grn.validated_by_name ? ` (${grn.validated_by_name.split(' ')[0]})` : ''}</span>
                            </span>
                          ) : validationStatus === 'Discrepancy Reported' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Flagged</span>
                            </span>
                          ) : isViewOnly(currentUser) ? (
                            <span className="text-xs text-slate-500">Not validated</span>
                          ) : (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  playChime('approve');
                                  dbStore.validateGRNReceipt(grn.id, 'Validated', currentUser.name, currentUser.role);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow-xs transition-all active:scale-95"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Validate</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  playChime('reject');
                                  dbStore.validateGRNReceipt(grn.id, 'Discrepancy Reported', currentUser.name, currentUser.role);
                                }}
                                className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold transition-all active:scale-95"
                                title="Flag discrepancy in received items"
                              >
                                Flag
                              </button>
                            </div>
                          )}
                          {waitsForVerifier(grn, currentUser.id, settings) ? (
                            <button
                              type="button"
                              onClick={() => {
                                playChime('approve');
                                dbStore.verifyGRN(grn.id, currentUser);
                              }}
                              data-testid={`verify-grn-${grn.id}`}
                              className="mt-1.5 mx-auto px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1 transition-all active:scale-95"
                            >
                              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                              <span>Verify goods</span>
                            </button>
                          ) : verifiersPending(grn, settings).length > 0 ? (
                            <span className="block mt-1 text-xs font-bold text-amber-700 dark:text-amber-300" data-testid={`verify-waits-${grn.id}`}>
                              {(grn.verifications ?? []).length} of {grnVerifierIds(settings).length} verified
                            </span>
                          ) : (grn.verifications ?? []).length > 0 ? (
                            <span className="block mt-1 text-xs font-bold text-emerald-700 dark:text-emerald-400">Verified by both</span>
                          ) : null}
                        </td>
                      </tr>

                      {/* Expandable detail row */}
                      {isExpanded && (
                        <tr className="max-md:block">
                          <td colSpan={7} className="p-4 max-md:p-3 max-md:block bg-slate-50/60 dark:bg-elevated/70 border-b border-line">
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                              {/* On a phone the requirement and challan columns are hidden; show them here */}
                              <dl className="md:hidden col-span-full grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-slate-600 dark:text-slate-300">
                                <dt className="text-slate-400">Requirement</dt>
                                <dd className="truncate"><span className="font-mono">{reqId ?? 'Not linked'}</span>{reqId ? ` • ${reqQtyText}` : ''}</dd>
                                <dt className="text-slate-400">Challan</dt>
                                <dd className="truncate">
                                  {linkedChallans.length > 0
                                    ? `${linkedChallans[0].challan_number}${linkedChallans.length > 1 ? ` (+${linkedChallans.length - 1})` : ''}`
                                    : 'Direct GRN'}
                                  {grn.vehicle_number ? ` • ${grn.vehicle_number}` : ''}
                                </dd>
                                <dt className="text-slate-400">Received on</dt>
                                <dd>
                                  {receivedOnText(grn)}
                                  {backDated(grn) && <span className="block text-slate-400">Recorded {formatDateTime(grn.created_at)}</span>}
                                </dd>
                              </dl>
                              {/* Quantities */}
                              <div>
                                <span className="text-slate-400 block text-xs font-bold mb-1">Quantities</span>
                                <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                                  <div className="flex justify-between"><span className="text-slate-500">Received (This Lot):</span><span className="font-bold text-emerald-600 dark:text-emerald-400">{formatQty(grn.qty_received)} {grn.unit}</span></div>
                                  <div className="flex justify-between text-xs text-slate-500"><span>Cumulative:</span><span>{formatQty(grn.cumulative_received_so_far)} / {formatQty(grn.qty_ordered)} {grn.unit}</span></div>
                                  <div className="flex justify-between text-xs"><span className="text-slate-500">Remaining:</span><span className={`font-bold ${grn.balance_remaining <= 0 ? 'text-emerald-500' : 'text-amber-500'}`}>{formatQty(grn.balance_remaining)} {grn.unit}</span></div>
                                </div>
                                {grn.kata_weight_net && (
                                  <div className="mt-2 p-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
                                    <Scale className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                    <span className="text-slate-500">Kata Net:</span>
                                    <span className="font-bold text-amber-600 dark:text-amber-400">{grn.kata_weight_net} MT (Gross: {grn.kata_weight_gross} - Tare: {grn.kata_weight_tare})</span>
                                  </div>
                                )}
                              </div>

                              {/* Photos */}
                              <div>
                                <span className="text-slate-400 block text-xs font-bold mb-1">Attachments</span>
                                {grn.receipt_proof === 'none' ? (
                                  <NoPhotoTag reason={grn.no_photo_reason || 'No reason given'} />
                                ) : grn.documents_file ? (
                                  <button type="button" onClick={() => openLightbox({ url: grn.documents_file!, title: `${grn.id} documents`, subtitle: grn.site_name })} className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5">
                                    <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
                                    <span>View documents</span>
                                  </button>
                                ) : hasAttachments ? (
                                  <button onClick={() => setViewingAttachments(grn)} className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1.5 transition-all active:scale-95">
                                    <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
                                    <span>View Photos ({Object.values(grn.attachments).filter(Boolean).length})</span>
                                  </button>
                                ) : (
                                  <span className="text-slate-400 italic">No documents attached</span>
                                )}
                              </div>

                              {/* Who has verified the goods, and who is still to */}
                              {(verifiersPending(grn, settings).length > 0 || (grn.verifications ?? []).length > 0) && (
                                <div data-testid={`grn-verifications-${grn.id}`}>
                                  <span className="text-slate-400 block text-xs font-bold mb-1">Goods verified by</span>
                                  {(grn.verifications ?? []).map((v) => (
                                    <span key={v.user_id} className="block text-emerald-700 dark:text-emerald-400 font-semibold">{v.name}, {formatDateTime(v.at)}</span>
                                  ))}
                                  {verifiersPending(grn, settings).map((id) => (
                                    <span key={id} className="block text-amber-700 dark:text-amber-300 font-semibold">
                                      Waiting for {allUsers.find((u) => u.id === id)?.name ?? 'a person no longer on the Users list'}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Audit */}
                              <div>
                                <span className="text-slate-400 block text-xs font-bold mb-1">Actions</span>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button onClick={() => onOpenAudit('grn', grn.id)} className="text-xs text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors active:scale-95">
                                    <History className="w-3.5 h-3.5" /><span>Audit Log</span>
                                  </button>
                                  <DeleteEntryButton kind="grn" record={grn as unknown as { id: string } & Record<string, unknown>} />
                                  {canReturnGoods && grn.po_id && (
                                    <button
                                      onClick={() => onReturnGoods!(grn.po_id, grn.id)}
                                      className="px-2.5 py-1 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/10 text-xs font-semibold flex items-center gap-1 active:scale-95"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" /><span>Return to vendor</span>
                                    </button>
                                  )}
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
      )}
    </div>
  );
}

