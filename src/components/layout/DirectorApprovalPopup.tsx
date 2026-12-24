'use client';

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence, useMotionValue } from 'framer-motion';
import { SiteRequirement, PaymentRecord, SEED_DIRECTORS } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { playChime, formatINR, formatDateTime } from '@/lib/utils';
import { billRefOf, paymentApprovalSettled } from '@/lib/finance';
import { paymentAgainstPO } from '@/lib/invoice-difference';
import { sumMoney } from '@/lib/amounts';
import { THREE_WAY_MATCH_TOLERANCE_PCT } from '@/lib/match-tolerance';
import {
  Check,
  X,
  ZoomIn,
  MapPin,
  User,
  ArrowRight,
  ArrowLeft,
  Crown,
  HardHat,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { requirementQuantityText } from '@/lib/requirement-quantity';
import { NoPhotoTag } from '@/components/grn/ReceiptProofTag';
import { requirementSubject } from '@/lib/purchase-person';

interface DirectorApprovalPopupProps {
  item: SiteRequirement | PaymentRecord | null;
  type: 'requirement' | 'payment' | null;
  onDismiss: () => void;
}

export function DirectorApprovalPopup({ item, type, onDismiss }: DirectorApprovalPopupProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [approvedByDirector, setApprovedByDirector] = useState<string>(() => {
    if (currentUser.role === 'director') {
      const match = SEED_DIRECTORS.find((d) => currentUser.name.includes(d));
      return match || SEED_DIRECTORS[0];
    }
    return SEED_DIRECTORS[0];
  });

  // Swipe gesture motion values
  const x = useMotionValue(0);

  const isRequirement = type === 'requirement';
  const req = isRequirement ? (item as SiteRequirement) : null;
  const pay = !isRequirement ? (item as PaymentRecord) : null;

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen: Boolean(item && type),
    onDismiss,
    modalId: `director-approval-popup-${req?.id || pay?.id || 'alert'}`,
    priority: 15,
  });

  // Auto-dismiss popup once the PO is created for this requirement
  useEffect(() => {
    if (!isRequirement || !req) return;
    const unsub = dbStore.subscribe(() => {
      const allPOs = dbStore.getPOs();
      const poFound = allPOs.some((p) => p.requirement_id === req.id);
      if (poFound) {
        onDismiss();
      }
    });
    return unsub;
  }, [isRequirement, req, onDismiss]);

  // Approved from the Payments tab, or on another phone, while this was open: nothing is left to ask
  useEffect(() => {
    if (!pay) return;
    return dbStore.subscribe(() => {
      const now = dbStore.getPayments().find((p) => p.id === pay.id);
      const settled = pay.bill_group_id
        ? !dbStore.getBillGroupRows(pay.bill_group_id).some((p) => p.status === 'Pending')
        : !now || paymentApprovalSettled(now);
      if (!isSubmitting && settled) onDismiss();
    });
  }, [pay, isSubmitting, onDismiss]);

  if (!item || type !== 'payment') return null;

  // One vendor invoice for several POs is asked about, and approved, whole (demo test, 23 Dec: the pop-up showed and
  // approved one PO's share of it, without saying there was more)
  const groupRows = pay?.bill_group_id ? dbStore.getBillGroupRows(pay.bill_group_id) : [];
  const groupInvoice = pay?.bill_group_id ? dbStore.getInvoices().find((i) => i.bill_group_id === pay.bill_group_id) : undefined;
  const isGroup = groupRows.length > 1 || (groupInvoice?.group_po_numbers?.length ?? 0) > 1;
  const groupPending = groupRows.filter((r) => r.status === 'Pending');
  // A PO of the bill with no row here (deleted, or not on this phone yet) is named: approving does not cover it
  const groupMissing = (groupInvoice?.group_po_numbers ?? []).filter((n) => !groupRows.some((r) => r.po_number === n));

  const handleApprove = () => {
    setIsSubmitting(true);
    playChime('approve');

    try {
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.8 },
      });
    } catch {
      // ignore
    }

    if (isRequirement && req) {
      const approvalNote = `Approved by Director ${approvedByDirector}`;
      dbStore.updateRequirementStatus(req.id, 'Approved', approvalNote, currentUser.name, currentUser.role);
    } else if (pay) {
      if (isGroup) {
        if (groupPending.length > 0) dbStore.approveBillGroup(pay.bill_group_id!, currentUser.name, currentUser.role);
      } else {
        dbStore.approvePayment(pay.id, currentUser.name, currentUser.role);
      }
    }

    setTimeout(() => {
      setIsSubmitting(false);
      onDismiss();
    }, 400);
  };

  const handleDragEnd = (_: unknown, info: { offset: { x: number } }) => {
    if (info.offset.x > 100) {
      handleApprove();
    } else if (info.offset.x < -100) {
      onDismiss();
    }
  };

  return (
    <AnimatePresence>
      {/* Above the on-screen alerts (z-90), so none covers its buttons; below the photo viewer it opens (z-100). A see-through
          scrim, so the page shows behind it: the light theme paints bg-slate-950/70 as the solid page colour, which left the
          pop-up over a blank page (QA 1312) */}
      <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/40 backdrop-blur-[2px]" data-testid="director-popup-scrim">
        <motion.div
          initial={{ y: 80, opacity: 0, scale: 0.95 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 80, opacity: 0, scale: 0.95 }}
          transition={{ type: 'spring', damping: 24, stiffness: 300 }}
          className="w-full max-w-lg rounded-3xl bg-slate-900 border border-amber-500/40 shadow-2xl shadow-amber-500/10 overflow-hidden text-slate-100 flex flex-col max-h-[90vh]"
        >
          {/* Top Glowing Accent Header */}
          <div className="bg-gradient-to-r from-amber-600 via-amber-500 to-amber-600 px-4 py-2.5 flex items-center justify-between text-slate-950 font-bold">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-950 animate-ping" />
              <span className="text-xs font-extrabold">
                {isRequirement ? 'Live Requirement Approval' : 'Payment Approval Due'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onDismiss}
                className="px-2 py-0.5 rounded-lg bg-slate-950/20 hover:bg-slate-950/40 text-xs font-black text-slate-950 flex items-center gap-1 transition-colors"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="w-6 h-6 rounded-full bg-slate-950/20 hover:bg-slate-950/40 flex items-center justify-center text-slate-950 transition-colors"
                title="Dismiss (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Card Content with Swipe Support */}
          <motion.div
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.6}
            onDragEnd={handleDragEnd}
            style={{ x }}
            className="p-4 sm:p-5 overflow-y-auto space-y-4 touch-pan-y"
          >
            {/* Target Header */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  {isRequirement ? req?.id : pay?.id}
                </span>

                {isRequirement && req && (
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full border ${
                      req.priority === 'urgent'
                        ? 'bg-rose-500/20 text-rose-400 border-rose-500/30 animate-pulse'
                        : 'bg-blue-500/20 text-blue-400 border-blue-500/30'
                    }`}
                  >
                    {req.priority === 'urgent' ? t('urgent') : t('normal')}
                  </span>
                )}

                {pay && (
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-400 border border-purple-500/30">
                    {isGroup ? `One bill, ${groupRows.length} PO${groupRows.length === 1 ? '' : 's'}` : `PO: ${pay.po_number}`}
                  </span>
                )}
              </div>

              {/* Title / Category */}
              <h3 className="text-lg font-bold text-slate-100 mt-2">
                {isRequirement ? (req ? requirementSubject(req) : '') : `Vendor Payment: ${pay?.vendor_name}`}
              </h3>

              {/* Site & Incharge Details */}
              <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-400">
                <div className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-amber-500" />
                  <span>{isRequirement ? req?.site_name : pay?.site_name}</span>
                </div>
                <div className="flex items-center gap-1">
                  <User className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {isRequirement
                      ? `${req?.requested_by_name} (${req?.requested_by_phone})`
                      : `3-Way Match Verified`}
                  </span>
                </div>
                {isRequirement && req?.project_manager_name && (
                  <div className="flex items-center gap-1 text-teal-400 font-semibold">
                    <HardHat className="w-3.5 h-3.5 text-teal-400" />
                    <span>PM: {req.project_manager_name}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Quantity or Financial Breakdown */}
            {isRequirement && req && (
              <div className="rounded-2xl bg-slate-950/70 p-3.5 border border-slate-800 space-y-2">
                {req.items && req.items.length > 1 ? (
                  /* MULTI-ITEM / MULTI-CATEGORY BREAKDOWN */
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-300 border-b border-slate-800 pb-1.5">
                      <span>Multi-Item Requisition Package ({req.items.length} Materials)</span>
                      <span className="text-amber-400 font-bold">
                        {req.categories?.length ? req.categories.join(' • ') : requirementSubject(req)}
                      </span>
                    </div>
                    <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                      {req.items.map((it, idx) => (
                        <div
                          key={idx}
                          className="p-2 rounded-xl bg-slate-900/90 border border-slate-800/80 flex items-center justify-between text-xs"
                        >
                          <div className="min-w-0 pr-2">
                            <div className="font-bold text-slate-200 truncate">
                              {it.item_name || it.category}
                            </div>
                            <div className="text-xs text-slate-400 truncate">
                              Category: <span className="text-amber-400 font-medium">{it.category}</span>
                              {it.specs_or_description ? ` • ${it.specs_or_description}` : ''}
                            </div>
                          </div>
                          <div className="font-mono font-bold text-amber-400 text-xs shrink-0 text-right">
                            {it.category === 'Steel' && it.steel_details
                              ? `${it.steel_details.total_ton} MT`
                              : `${it.quantity} ${it.unit}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : req.steel_details ? (
                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-300 border-b border-slate-800 pb-1.5 mb-2">
                      <span>Steel TMT Grid (10/12/16/20mm)</span>
                      <span className="text-amber-400 font-bold">
                        {req.steel_details.total_ton} Tons Total
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center text-xs">
                      <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-xs text-slate-500">10 mm</div>
                        <div className="font-bold text-slate-200">{req.steel_details.tmt_10mm} T</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-xs text-slate-500">12 mm</div>
                        <div className="font-bold text-slate-200">{req.steel_details.tmt_12mm} T</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-xs text-slate-500">16 mm</div>
                        <div className="font-bold text-slate-200">{req.steel_details.tmt_16mm} T</div>
                      </div>
                      <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-xs text-slate-500">20 mm</div>
                        <div className="font-bold text-slate-200">{req.steel_details.tmt_20mm} T</div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">{t('quantity')}:</span>
                      <span className="font-bold text-amber-400 text-sm">
                        {requirementQuantityText(req)}
                      </span>
                    </div>
                    {req.item_details?.description && (
                      <p className="text-xs text-slate-300 mt-1 italic">
                        &quot;{req.item_details.description}&quot;
                      </p>
                    )}
                  </div>
                )}

                {/* Voice Note Transcript if voice input */}
                {req.voice_transcript && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300">
                    <span className="font-bold block text-xs text-amber-400">
                      Voice Recording Transcript:
                    </span>
                    {req.voice_transcript}
                  </div>
                )}

                {/* Attached Image with Tap-to-Zoom */}
                {req.media_url && (
                  <div className="mt-2">
                    <span className="text-xs text-slate-400 font-medium block mb-1">
                      Attached Requisition Slip (Tap to zoom):
                    </span>
                    <div
                      onClick={() => {
                        if (req.media_url) {
                          openLightbox({
                            url: req.media_url,
                            title: `${req.id} • ${requirementSubject(req)} Requisition Slip`,
                            subtitle: `${req.site_name} • Requested by ${req.requested_by_name}`,
                            timestamp: req.created_at ? formatDateTime(req.created_at) : undefined,
                          });
                        }
                      }}
                      className="relative rounded-xl overflow-hidden border border-slate-700 h-32 bg-black cursor-pointer group"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={req.media_url}
                        alt="Requisition photo"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <div className="absolute inset-0 bg-slate-950/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <div className="bg-slate-900/90 text-amber-400 px-2.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1 shadow-lg">
                          <ZoomIn className="w-3.5 h-3.5" /> Tap to zoom &amp; inspect
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Payment Details if Payment item */}
            {pay && (
              <div className="rounded-2xl bg-slate-950/70 p-3.5 border border-slate-800 space-y-2 text-xs">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-slate-400">Net Payable for Release:</span>
                  <span className="text-lg font-bold text-emerald-400">
                    {formatINR(isGroup ? sumMoney(groupPending.map((r) => r.amount_to_pay)) : pay.amount_to_pay)}
                  </span>
                </div>
                {isGroup && (
                  <div className="space-y-1.5 text-slate-300" data-testid="approval-bill-group">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Invoice {groupInvoice?.invoice_number ?? billRefOf(pay) ?? ''}</span>
                      <span className="font-semibold">{formatINR(groupInvoice?.group_amount ?? sumMoney(groupRows.map((r) => r.bill_amount)))}</span>
                    </div>
                    {groupRows.map((r) => {
                      const against = paymentAgainstPO(r);
                      return (
                        <div key={r.id} className="rounded-xl bg-slate-900 border border-slate-800 p-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold">{r.po_number}</span>
                            <span className="font-semibold">{formatINR(r.amount_to_pay)}</span>
                          </div>
                          {r.advance_adjusted > 0 && <span className="block text-amber-400">Advance adjusted: -{formatINR(r.advance_adjusted)}</span>}
                          {r.status !== 'Pending' && <span className="block text-emerald-400">Already approved</span>}
                          {against && <span className={`block ${against.overTolerance ? 'text-amber-400' : 'text-slate-400'}`}>{against.text}</span>}
                          {r.receipt_without_photo && <NoPhotoTag reason={r.receipt_without_photo} />}
                        </div>
                      );
                    })}
                    <p className="text-slate-400">
                      {groupMissing.length === 0
                        ? 'Approving covers the whole bill, every PO above.'
                        : `Approving covers the POs above, not ${groupMissing.join(', ')}, which this bill also names.`}
                    </p>
                  </div>
                )}
                {!isGroup && (
                <div className="grid grid-cols-2 gap-2 text-slate-300 pt-1">
                  <div>
                    <span className="text-slate-500 block text-xs">PO Total:</span>
                    <span className="font-semibold">{formatINR(pay.po_value)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-xs">Advance Adjusted:</span>
                    <span className="font-semibold text-amber-400">
                      -{formatINR(pay.advance_adjusted)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-xs">Bill Ref:</span>
                    <span className="font-semibold">{billRefOf(pay) ?? 'No invoice yet'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-xs">Invoice amount:</span>
                    <span className="font-semibold">{pay.bill_amount > 0 ? formatINR(pay.bill_amount) : '—'}</span>
                  </div>
                  {(() => {
                    // What the invoice says against the PO amount, with its reason (QA 1112, D5)
                    const against = paymentAgainstPO(pay);
                    return (
                      <div className="col-span-2" data-testid="approval-invoice-against-po">
                        <span className="text-slate-500 block text-xs">Invoice against the PO amount:</span>
                        {against ? (
                          <span className={`font-semibold ${against.overTolerance ? 'text-amber-400' : against.differs ? 'text-slate-200' : 'text-emerald-400'}`}>
                            {against.text}
                          </span>
                        ) : (
                          <span className="font-semibold text-slate-400">Not compared: the invoice was logged before the PO amount was shown</span>
                        )}
                        {against?.overTolerance && (
                          <span className="block text-amber-300 mt-0.5">
                            More than {THREE_WAY_MATCH_TOLERANCE_PCT}% above the PO amount: it waits for your approval.
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>
                )}
                {!isGroup && pay.receipt_without_photo && <NoPhotoTag reason={pay.receipt_without_photo} />}
              </div>
            )}

            {/* Approved by Director Selection (Mandatory) */}
            {isRequirement && (
              <div className="space-y-1.5 p-3 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs">
                <label className="text-xs font-bold text-slate-200 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Crown className="w-3.5 h-3.5 text-amber-400" />
                    <span>Approved by Director *</span>
                  </span>
                  {currentUser.role === 'director' ? (
                    <span className="text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                      Auto-filled (You)
                    </span>
                  ) : (
                    <span className="text-xs text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                      Purchaser Recording
                    </span>
                  )}
                </label>
                <select
                  value={approvedByDirector}
                  onChange={(e) => setApprovedByDirector(e.target.value)}
                  className="w-full h-10 rounded-xl bg-slate-900 border border-slate-700 px-3 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                  required
                >
                  {SEED_DIRECTORS.map((d) => (
                    <option key={d} value={d}>
                      Director {d}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-slate-400">
                  Select which director sanctioned this procurement (CBR, MR, NR, SR, Sushil B., Raghav B.).
                </p>
              </div>
            )}

            {/* Mobile Swipe Guide Banner */}
            <div className="sm:hidden text-center py-1 border-t border-b border-slate-800 text-xs text-slate-400 flex items-center justify-between px-2">
              <span className="flex items-center gap-1">
                <ArrowLeft className="w-3 h-3" /> Swipe Left (Not now)
              </span>
              <span className="flex items-center gap-1 text-emerald-400">
                Swipe Right (Approve) <ArrowRight className="w-3 h-3" />
              </span>
            </div>

            {/* A payment is approved or left waiting: there is no reject or query on one, so none is offered (demo test, 23 Dec) */}
            <p className="text-xs text-slate-400">If you leave it, the bill stays on the Payments tab, waiting for your approval.</p>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onDismiss}
                data-testid="payment-popup-later"
                className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-all min-h-[44px]"
              >
                <span>Not now</span>
              </button>

              <button
                disabled={isSubmitting}
                onClick={handleApprove}
                className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-600/30 transition-all min-h-[44px]"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                <span>{t('approve_request')}</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

