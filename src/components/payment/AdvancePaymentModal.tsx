'use client';

import React, { useState } from 'react';
import { SiteRequirement, PaymentMode } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { playChime, compressAndWatermarkImage } from '@/lib/utils';
import {
  X,
  Banknote,
  Upload,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Building,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface AdvancePaymentModalProps {
  requirement: SiteRequirement | null;
  onClose: () => void;
  onSuccess?: () => void;
}

export function AdvancePaymentModal({ requirement, onClose, onSuccess }: AdvancePaymentModalProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const vendors = dbStore.getVendors();

  const [vendorId, setVendorId] = useState<string>(vendors[0]?.id || '');
  const [amount, setAmount] = useState<number>(500000);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utrReference, setUtrReference] = useState<string>('UTR88921102');
  const [proofUrl, setProofUrl] = useState<string>('');
  const [notes, setNotes] = useState<string>('Mobilisation advance for initial trailer dispatch.');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!requirement) return null;

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCompressing(true);
      const compressed = await compressAndWatermarkImage(file, requirement.site_name);
      setProofUrl(compressed);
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
        requirement_id: requirement.id,
        site_id: requirement.site_id,
        site_name: requirement.site_name,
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
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-purple-500/30 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100 flex flex-col max-h-[92vh]">
        {/* Mobile Handle */}
        <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mt-2.5 sm:hidden shrink-0" />

        {/* Header */}
        <div className="bg-gradient-to-r from-purple-900 via-purple-800 to-purple-900 px-5 py-4 flex items-center justify-between border-b border-purple-700/50 mt-1 sm:mt-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-400/40 flex items-center justify-center text-purple-300">
              <Banknote className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base text-purple-100">
                {t('advance_payment')}
              </h3>
              <p className="text-[11px] text-purple-300/80">
                Linked to {requirement.id} • {requirement.item_category}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-purple-800/60 text-purple-300 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Linked Requisition info */}
          <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
            <div className="flex items-center justify-between text-slate-400">
              <span>Site:</span>
              <span className="font-semibold text-slate-200">{requirement.site_name}</span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>Required Item:</span>
              <span className="font-bold text-amber-400">{requirement.item_category}</span>
            </div>
          </div>

          {/* Vendor Selector */}
          <div>
            <label className="block font-semibold text-slate-300 mb-1.5">
              Select Vendor / Payee *
            </label>
            <select
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
              className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-purple-500 font-semibold"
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
              <label className="block font-semibold text-slate-300 mb-1.5">
                {t('advance_amount')} *
              </label>
              <input
                type="number"
                min="1"
                step="1000"
                value={amount}
                onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
                className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-sm text-purple-300 font-extrabold focus:outline-none focus:border-purple-500"
                required
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-300 mb-1.5">
                {t('payment_mode')} *
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-purple-500"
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
            <label className="block font-semibold text-slate-300 mb-1.5">
              {t('utr_reference')} *
            </label>
            <input
              type="text"
              value={utrReference}
              onChange={(e) => setUtrReference(e.target.value)}
              placeholder="e.g. HDFCR520261123..."
              className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 font-mono focus:outline-none focus:border-purple-500"
              required
            />
          </div>

          {/* Proof Upload */}
          <div>
            <label className="block font-semibold text-slate-300 mb-1.5">
              {t('upload_proof')}
            </label>
            <label className="cursor-pointer block">
              <div className="border border-dashed border-slate-700 hover:border-purple-400 rounded-xl p-3 text-center flex items-center justify-center gap-2 text-slate-300 transition-colors min-h-[44px]">
                {isCompressing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                ) : (
                  <Upload className="w-4 h-4 text-purple-400" />
                )}
                <span>{proofUrl ? 'Change Proof Image' : 'Snap / Upload Bank Confirmation Slip'}</span>
              </div>
              <input
                type="file"
                accept="image/*"
                onChange={handleProofUpload}
                className="hidden"
              />
            </label>

            {proofUrl && (
              <div className="mt-2 rounded-xl overflow-hidden border border-slate-800 max-h-36">
                <img src={proofUrl} alt="Bank Slip" className="w-full h-full object-cover" />
              </div>
            )}
          </div>

          {/* Notes */}
          <div>
            <label className="block font-semibold text-slate-300 mb-1.5">Remarks / Reason</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-purple-500"
            />
          </div>

          {/* Action Buttons */}
          <div className="pt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold min-h-[44px]"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isCompressing}
              className="flex-1 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2 min-h-[44px]"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{t('mark_advance_paid')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
