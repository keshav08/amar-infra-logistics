'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import {
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Download,
  Lock,
  Unlock,
  X,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import { motion } from 'framer-motion';
import type { PaymentRecord } from '@/types';
import { isStorePurchase } from '@/lib/store-purchase';
import { billRefOf } from '@/lib/finance';
import { grnVerifierIds } from '@/lib/grn-verify';
import { paymentDifferenceText } from '@/lib/invoice-difference';

interface FinalChecklistModalProps {
  poId: string;
  /** The bill being paid: its invoice, and any difference from the PO amount with the reason (Changes.pdf 5.2). */
  payment?: PaymentRecord;
  isOpen: boolean;
  onClose: () => void;
  onProceedToPayment: () => void;
}

export function FinalChecklistModal({
  poId,
  payment,
  isOpen,
  onClose,
  onProceedToPayment,
}: FinalChecklistModalProps) {
  const { currentUser } = useAuth();

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen,
    onDismiss: onClose,
    modalId: `final-checklist-modal-${poId}`,
    priority: 15,
  });

  const [overrideReason, setOverrideReason] = useState('');
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideError, setOverrideError] = useState('');

  if (!isOpen) return null;

  const status = dbStore.getFinalChecklistStatus(poId);
  const po = dbStore.getPOs().find((p) => p.id === poId);
  const requirement = po?.requirement_id ? dbStore.getRequirements().find((r) => r.id === po.requirement_id) : undefined;

  // The two people named in Settings verify the goods first (Sunny, 22 Dec); no override skips it
  const verifyOn = grnVerifierIds(dbStore.getAppSettings()).length > 0;
  const verifyHold = payment ? dbStore.paymentVerifyHold(payment) : null;
  const mayPay = status.is_all_passed && !verifyHold;

  // A purchase for our own store rests on the Director's approval of the PO, not on a requirement (Sunny, 27 Dec)
  const forStore = Boolean(po && isStorePurchase(po));
  const directBill = Boolean(po && dbStore.isDirectBill(po));
  // A diesel PO has no challan or GRN step; the steps are numbered as shown (Karan, 25 Dec)
  const checklistItems = [
    {
      id: 'req',
      title: 'Site Requirement Raised',
      description: forStore ? 'Bought for our own store: no site asked for it' : po?.without_requirement ? 'This PO was raised without a requirement' : 'Requisition submitted by site incharge with material specifications',
      passed: status.has_requirement,
      refId: po?.requirement_id || (po?.without_requirement || forStore ? 'Not needed' : 'REQ'),
    },
    {
      id: 'approval',
      title: forStore ? 'Approved by the Director' : 'Requirement Approved',
      description: forStore ? 'A Director approves a purchase for our own store before it is issued' : 'Approved by the Purchase Head, or by a Director',
      passed: status.has_approval,
      refId: forStore ? `Approved by ${po?.approving_director_name}` : po?.without_requirement ? 'Not needed' : requirement?.reviewed_by ? `Approved by ${requirement.reviewed_by}` : status.has_approval ? 'Approved' : 'Not approved',
    },
    {
      id: 'po',
      title: 'Official PO Issued',
      description: 'Purchase Order generated with legal clauses and delivery deadlines',
      passed: status.has_po,
      refId: po?.po_number || poId,
    },
    {
      id: 'challan',
      title: 'Delivery Challan & GRN Kata Uploaded',
      description:
        directBill
          ? 'A diesel PO needs no challan or GRN: its invoice is held against the PO amount'
          : po?.challan_required === false
          ? 'Challan waived on PO (Direct Invoice / Service PO)'
          : 'Physical material received at site with weighbridge Kata parchi',
      passed: status.has_challan,
      refId: directBill ? 'Not needed for diesel' : po?.challan_required === false ? 'Challan Not Required' : 'Challan / GRN Uploaded',
    },
    {
      id: 'invoice',
      title: 'Vendor Tax Invoice Uploaded',
      description: 'Vendor tax invoice scanned and bundled with procurement package',
      passed: status.has_invoice,
      refId: payment && billRefOf(payment) ? `Invoice ${billRefOf(payment)}` : 'Invoice Uploaded',
      // A bill that differs from the PO amount says by how much and why
      note: payment ? paymentDifferenceText(payment) : '',
    },
    ...(verifyOn && payment
      ? [
          {
            id: 'verified',
            title: 'Goods Verified by Both People',
            description: 'The two people named in Settings have each verified the receipt',
            passed: !verifyHold,
            refId: verifyHold ?? 'Verified',
          },
        ]
      : []),
  ]
    .filter((item) => !(directBill && item.id === 'challan'))
    .map((item, i) => ({ ...item, title: `${i + 1}. ${item.title}` }));

  const handleDirectorOverride = (e: React.FormEvent) => {
    e.preventDefault();
    setOverrideError('');
    if (!overrideReason.trim()) {
      setOverrideError('Please provide a mandatory justification for overriding checklist gates.');
      return;
    }

    dbStore.overrideFinalChecklist(poId, overrideReason.trim(), currentUser.name);
    setShowOverrideForm(false);
  };

  const handleDownloadChecklistPDF = async () => {
    try {
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();

      // Header Navy
      doc.setFillColor(11, 27, 51);
      doc.rect(0, 0, pageWidth, 28, 'F');
      doc.setFillColor(15, 118, 110);
      doc.rect(0, 27, pageWidth, 2, 'F');

      // Title
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.text('AMAR INFRASTRUCTURE & LOGISTICS', 14, 12);
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(203, 213, 225);
      doc.text('Procurement Compliance & Final 5-Gate Checklist Certificate', 14, 18);
      doc.text(`PO Ref: ${po?.po_number || poId} | Generated: ${new Date().toLocaleDateString('en-IN')}`, 14, 23);

      let y = 38;
      doc.setTextColor(11, 27, 51);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('AUTOMATED 5-POINT PRE-PAYMENT AUDIT VERIFICATION', 14, y);
      y += 8;

      checklistItems.forEach((it) => {
        doc.setFillColor(it.passed ? 220 : 254, it.passed ? 252 : 226, it.passed ? 231 : 226);
        doc.roundedRect(14, y, pageWidth - 28, 14, 2, 2, 'F');
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(it.passed ? 21 : 185, it.passed ? 128 : 28, it.passed ? 61 : 28);
        doc.text(`${it.passed ? '[PASSED]' : '[PENDING]'} ${it.title}`, 18, y + 6);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text(`${it.description} (${it.refId})`, 18, y + 11);
        y += 18;
      });

      if (status.is_director_override) {
        y += 4;
        doc.setFillColor(254, 243, 199);
        doc.roundedRect(14, y, pageWidth - 28, 16, 2, 2, 'F');
        doc.setTextColor(180, 83, 9);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.text(`DIRECTOR OVERRIDE AUTHORIZED: ${status.director_override_by}`, 18, y + 6);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.text(`Reason: ${status.director_override_reason || 'Discretionary Release'}`, 18, y + 12);
      }

      doc.save(`Checklist_${po?.po_number || poId}.pdf`);
    } catch (err) {
      console.error('Checklist PDF error:', err);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center-safe justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-xl bg-surface border border-line rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8">
        <div className="flex items-center justify-between pb-3 border-b border-line">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base flex items-center gap-2">
                <span>Final Pre-Payment Checklist</span>
                <span className="text-xs px-2 py-0.5 rounded bg-teal-500/20 text-teal-700 dark:text-teal-300 font-mono">
                  Auto-Generated
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                PO: {po?.po_number || poId} • Payment release locked until all {checklistItems.length} pass
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 5-Item Gate Checklist */}
        <div className="mt-4 space-y-2.5">
          {checklistItems.map((item, idx) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: idx * 0.08 }}
              className={`p-3 rounded-xl border transition-colors ${
                item.passed
                  ? 'border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-500/10'
                  : 'border-rose-500/30 bg-rose-500/5 dark:bg-rose-500/10'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="mt-0.5 shrink-0">
                  {item.passed ? (
                    <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ type: 'spring', damping: 15 }}
                    >
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 stroke-[2.5]" />
                    </motion.div>
                  ) : (
                    <XCircle className="w-5 h-5 text-rose-500 stroke-[2.5]" />
                  )}
                </div>
                <div className="min-w-0">
                  <h4
                    className={`font-bold text-xs leading-snug ${
                      item.passed ? 'text-emerald-900 dark:text-emerald-300' : 'text-rose-900 dark:text-rose-300'
                    }`}
                  >
                    {item.title}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                    {item.description}
                  </p>
                  <p className="mt-0.5 text-xs font-mono font-semibold text-slate-600 dark:text-slate-300 break-words">
                    {item.refId}
                  </p>
                  {'note' in item && item.note && (
                    <p className="mt-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200 break-words" data-testid="checklist-invoice-difference">
                      Invoice differs: {item.note}
                    </p>
                  )}
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* Director Override Indicator */}
        {status.is_director_override && (
          <div className="mt-3 p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-bold">
              <Unlock className="w-4 h-4 text-amber-500" />
              <span>Director Override Authorized by {status.director_override_by}</span>
            </div>
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Justification: {status.director_override_reason}
            </p>
          </div>
        )}

        {/* No payment without the vendor's invoice, override or not (Karan, 7 Dec voice note) */}
        {!status.has_invoice && (
          <p className="mt-3 text-xs font-bold text-rose-600 dark:text-rose-400" data-testid="checklist-needs-invoice">
            Upload the vendor&apos;s invoice first: no payment is released without it.
          </p>
        )}

        {verifyHold && (
          <p className="mt-3 text-xs font-bold text-rose-600 dark:text-rose-400" data-testid="checklist-needs-verify">
            Goods first: {verifyHold}
          </p>
        )}

        {/* Director Override Form Toggle (Available to Director Role): for the other gates, never a missing invoice */}
        {!status.is_all_passed && status.has_invoice && currentUser.role === 'director' && (
          <div className="mt-3 pt-3 border-t border-line">
            {!showOverrideForm ? (
              <button
                type="button"
                onClick={() => setShowOverrideForm(true)}
                className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Executive Command: Authorize Director Override</span>
              </button>
            ) : (
              <form onSubmit={handleDirectorOverride} className="space-y-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
                <span className="font-bold text-amber-700 dark:text-amber-300 block">
                  Director Override Form (Logged in Permanent Audit Trail)
                </span>
                <input
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Mandatory reason (e.g. Critical bridge pour scheduled tomorrow; vendor invoice delayed)"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                  required
                />
                {overrideError && <p className="text-xs text-rose-500">{overrideError}</p>}
                <div className="flex items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setShowOverrideForm(false)}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-500"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
                  >
                    Confirm Override
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 mt-5 pt-3 border-t border-line">
          <button
            type="button"
            onClick={handleDownloadChecklistPDF}
            className="px-3 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Checklist PDF</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!mayPay}
              onClick={() => {
                onProceedToPayment();
                onClose();
              }}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-all active:scale-95 ${
                mayPay
                  ? 'bg-teal-600 hover:bg-teal-700 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
              }`}
            >
              {mayPay ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{mayPay ? 'Proceed to Payment Release' : 'Payment Locked (Gates Pending)'}</span>
              {mayPay && <ArrowRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

