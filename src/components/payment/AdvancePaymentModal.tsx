'use client';

import React, { useState } from 'react';
import { SiteRequirement, PaymentMode } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { playChime, compressAndWatermarkImage, formatDate } from '@/lib/utils';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import {
  X,
  ArrowLeft,
  Banknote,
  Upload,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface AdvancePaymentModalProps {
  requirement?: SiteRequirement | null;
  onClose: () => void;
  onSuccess?: () => void;
}

export function AdvancePaymentModal({
  requirement,
  onClose,
  onSuccess,
}: AdvancePaymentModalProps) {
  const { currentUser } = useAuth();

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen: true,
    onDismiss: onClose,
    modalId: 'advance-payment-modal',
    priority: 10,
  });

  const allRequirements = dbStore.getRequirements();
  const vendors = dbStore.getVendors();

  const [selectedReqId, setSelectedReqId] = useState<string>(
    requirement?.id || allRequirements[0]?.id || ''
  );

  const activeRequirement =
    (requirement && requirement.id === selectedReqId
      ? requirement
      : allRequirements.find((r) => r.id === selectedReqId)) || allRequirements[0];

  const [vendorId, setVendorId] = useState<string>(vendors[0]?.id || '');
  const [amount, setAmount] = useState<number>(500000);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utrReference, setUtrReference] = useState<string>(() => `UTR${Date.now().toString().slice(-8)}`);
  const [proofUrl, setProofUrl] = useState<string>('');
  const [notes, setNotes] = useState<string>('Mobilisation advance for initial trailer dispatch.');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!activeRequirement) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
        <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
          <h3 className="font-bold text-white">No Requirements Found</h3>
          <p className="text-xs text-slate-400">
            Please create a material requirement first before recording an advance payment.
          </p>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 text-xs font-bold text-white hover:bg-slate-700"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCompressing(true);
      const compressed = await compressAndWatermarkImage(file, activeRequirement.site_name);
      const uploadedUrl = await uploadDocumentToCloud(compressed, {
        fileName: `advance-${activeRequirement.id}.jpg`,
        folder: 'advance-proofs',
      });
      setProofUrl(uploadedUrl);
    } catch {
      setErrorMsg('Failed to process payment slip.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || amount <= 0) {
      setErrorMsg('Please enter a valid advance amount.');
      return;
    }
    if (!utrReference.trim()) {
      setErrorMsg('Please enter the bank UTR / transaction reference number.');
      return;
    }

    setIsSubmitting(true);
    const selectedVendor = vendors.find((v) => v.id === vendorId);

    try {
      dbStore.createAdvancePayment({
        requirement_id: activeRequirement.id,
        site_id: activeRequirement.site_id,
        site_name: activeRequirement.site_name,
        vendor_id: vendorId,
        vendor_name: selectedVendor?.name,
        amount,
        payment_mode: paymentMode,
        utr_reference: utrReference,
        proof_url: proofUrl || undefined,
        status: 'Paid',
        paid_at: new Date().toISOString(),
        paid_by: `${currentUser.name} (${currentUser.role})`,
        notes,
      });

      playChime('success');
      try {
        confetti({
          particleCount: 50,
          spread: 60,
          origin: { y: 0.7 },
        });
      } catch {
        // ignore
      }

      setTimeout(() => {
        setIsSubmitting(false);
        if (onSuccess) onSuccess();
        onClose();
      }, 500);
    } catch {
      setErrorMsg('Error recording advance payment.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-purple-500/30 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100 flex flex-col max-h-[92vh]">
        {/* Mobile Handle */}
        <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mt-2.5 sm:hidden shrink-0" />

        {/* Header */}
        <div className="bg-gradient-to-r from-purple-900 via-purple-800 to-purple-900 px-5 py-4 flex items-center justify-between border-b border-purple-700/50 mt-1 sm:mt-0 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-400/40 flex items-center justify-center text-purple-300 shadow-md">
              <Banknote className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm sm:text-base text-purple-100">
                Record Advance Payment
              </h3>
              <p className="text-[11px] text-purple-300/80">
                Token mobilisation advance linked to material requirement
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded-lg bg-purple-950/40 hover:bg-purple-950/60 text-purple-200 font-bold text-xs flex items-center gap-1 transition-all border border-purple-400/30"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-purple-800/60 text-purple-300 hover:text-white transition-colors"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Requirement Selector (if not pre-locked, or switchable) */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Select Material Requirement *
            </label>
            <div className="relative">
              <select
                value={activeRequirement.id}
                onChange={(e) => setSelectedReqId(e.target.value)}
                disabled={!!requirement}
                className="w-full h-11 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-purple-500 font-semibold disabled:opacity-80"
              >
                {allRequirements.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} • {r.site_name} • {r.item_category} ({r.status})
                  </option>
                ))}
              </select>
            </div>
            {requirement && (
              <span className="text-[10px] text-purple-600 dark:text-purple-400 mt-1 block">
                Locked to selected requirement from queue
              </span>
            )}
          </div>

          {/* Linked Requisition info badge */}
          <div className="p-3.5 rounded-2xl bg-purple-500/5 dark:bg-purple-950/20 border border-purple-500/20 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Target Site:</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">{activeRequirement.site_name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Category &amp; Qty:</span>
              <span className="font-extrabold text-amber-600 dark:text-amber-400">
                {activeRequirement.item_category}
                {activeRequirement.steel_details ? ` (${activeRequirement.steel_details.total_ton} MT)` : ''}
                {activeRequirement.item_details ? ` (${activeRequirement.item_details.quantity} ${activeRequirement.item_details.unit})` : ''}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-purple-500/10">
              <span className="text-slate-500 dark:text-slate-400">Requested By:</span>
              <span className="text-slate-700 dark:text-slate-300">
                {activeRequirement.requested_by_name} ({formatDate(activeRequirement.required_by_date)})
              </span>
            </div>
          </div>

          {/* Vendor Selector */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Select Vendor / Payee *
            </label>
            <select
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
              className="w-full h-11 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-purple-500 font-semibold"
            >
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} (GST: {v.gstin})
                </option>
              ))}
            </select>
          </div>

          {/* Amount & Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Advance Amount (₹) *
              </label>
              <input
                type="number"
                min="1"
                step="5000"
                value={amount}
                onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
                className="w-full h-11 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-sm text-purple-600 dark:text-purple-300 font-extrabold focus:outline-none focus:border-purple-500"
                required
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Payment Mode *
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                className="w-full h-11 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-purple-500"
              >
                <option value="NEFT/RTGS">NEFT / RTGS</option>
                <option value="UPI">UPI</option>
                <option value="Cheque">Cheque</option>
                <option value="Cash">Cash</option>
              </select>
            </div>
          </div>

          {/* UTR / Bank Reference */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Bank UTR / Transaction Reference *
            </label>
            <input
              type="text"
              value={utrReference}
              onChange={(e) => setUtrReference(e.target.value)}
              placeholder="e.g. HDFCR520261123..."
              className="w-full h-11 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:border-purple-500"
              required
            />
          </div>

          {/* Proof Upload */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Upload Bank Payment Slip / Screenshot
            </label>
            <label className="cursor-pointer block">
              <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-purple-500 rounded-xl p-3 text-center flex items-center justify-center gap-2 text-slate-600 dark:text-slate-300 transition-colors min-h-[44px]">
                {isCompressing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-purple-500" />
                ) : (
                  <Upload className="w-4 h-4 text-purple-500" />
                )}
                <span>{proofUrl ? 'Change Bank Slip Image' : 'Snap / Upload Bank Confirmation Slip'}</span>
              </div>
              <input
                type="file"
                accept="image/*"
                onChange={handleProofUpload}
                className="hidden"
              />
            </label>

            {proofUrl && (
              <div className="mt-2 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 max-h-36">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={proofUrl} alt="Bank Slip" className="w-full h-full object-cover" />
              </div>
            )}
          </div>

          {/* Notes */}
          <div>
            <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Remarks / Mobilisation Purpose
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Mobilisation advance for transport dispatch"
              className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-purple-500"
            />
          </div>

          {/* Action Buttons */}
          <div className="pt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold min-h-[44px] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isCompressing}
              className="flex-1 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-extrabold shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2 min-h-[44px] active:scale-95 transition-all"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>Record &amp; Mark Advance Paid</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
