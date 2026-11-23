'use client';

import React, { useState } from 'react';
import { PaymentRecord, PaymentStatus, PaymentMode } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { formatINR, formatDate, playChime, compressAndWatermarkImage } from '@/lib/utils';
import { ThreeWayMatchCard } from './ThreeWayMatchCard';
import {
  CreditCard,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Upload,
  Calendar,
  Building,
  User,
  History,
  X,
  Loader2,
  DollarSign,
  ArrowRight,
  ShieldCheck,
  Search,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface PaymentTaskQueueProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
}

export function PaymentTaskQueue({ onOpenAudit, selectedSiteId }: PaymentTaskQueueProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const [activePaymentForModal, setActivePaymentForModal] = useState<PaymentRecord | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Modal Inputs for marking payment done
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMode, setPayMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utrNumber, setUtrNumber] = useState<string>('');
  const [proofUrl, setProofUrl] = useState<string>('');
  const [isPartial, setIsPartial] = useState<boolean>(false);
  const [remarks, setRemarks] = useState<string>('Final payment released after QC approval.');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const allPayments = dbStore.getPayments(selectedSiteId);

  const filteredPayments = allPayments.filter((p) => {
    const matchStatus = statusFilter === 'all' || p.status === statusFilter;
    const matchSearch =
      searchQuery === '' ||
      p.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.po_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.vendor_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.site_name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchStatus && matchSearch;
  });

  const getStatusBadge = (status: PaymentStatus) => {
    switch (status) {
      case 'Pending':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse">
            Pending Approval
          </span>
        );
      case 'Approved':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-400 border border-blue-500/30">
            Director Approved (Ready to Pay)
          </span>
        );
      case 'Paid':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
            Paid & Closed
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-700 text-slate-300">
            {status}
          </span>
        );
    }
  };

  const handleOpenPayModal = (payment: PaymentRecord) => {
    setActivePaymentForModal(payment);
    setPayAmount(payment.amount_to_pay);
    setUtrNumber(`UTR${Date.now().toString().slice(-8)}`);
    setProofUrl('');
    setIsPartial(false);
    setErrorMsg('');
  };

  const handleDirectorApprove = (payment: PaymentRecord) => {
    playChime('approve');
    dbStore.approvePayment(payment.id, currentUser.name, currentUser.role);
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activePaymentForModal) return;

    try {
      setIsCompressing(true);
      const compressed = await compressAndWatermarkImage(
        file,
        activePaymentForModal.site_name
      );
      setProofUrl(compressed);
    } catch {
      setErrorMsg('Failed to process payment receipt image.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleConfirmPaymentDone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePaymentForModal) return;

    if (!payAmount || payAmount <= 0) {
      setErrorMsg('Please enter a valid payment amount.');
      return;
    }

    if (!utrNumber.trim()) {
      setErrorMsg('Bank UTR number is required for accounting verification.');
      return;
    }

    setIsSubmitting(true);

    try {
      dbStore.recordPaymentDone(activePaymentForModal.id, {
        amountPaid: payAmount,
        mode: payMode,
        utr: utrNumber.trim(),
        proofUrl: proofUrl || undefined,
        paidBy: `${currentUser.name} (${currentUser.role})`,
        remarks,
      });

      playChime('success');
      try {
        confetti({
          particleCount: 60,
          spread: 70,
          origin: { y: 0.7 },
        });
      } catch {
        // ignore
      }

      setTimeout(() => {
        setIsSubmitting(false);
        setActivePaymentForModal(null);
      }, 500);
    } catch {
      setErrorMsg('Failed to record payment.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Payment Action Modal */}
      {activePaymentForModal && (
        <div className="fixed inset-0 z-60 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100">
            {/* Mobile Sheet Handle */}
            <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-2 sm:hidden shrink-0" />

            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center">
                  <CreditCard className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-100">
                    Disburse & Mark Payment as Paid
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    PO: {activePaymentForModal.po_number} • {activePaymentForModal.vendor_name}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setActivePaymentForModal(null)}
                className="p-1 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmPaymentDone} className="space-y-3.5 text-xs">
              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Amount to pay */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">
                    Amount to Disburse (₹) *
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="100"
                    value={payAmount}
                    onChange={(e) => setPayAmount(parseFloat(e.target.value) || 0)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-sm text-amber-400 font-extrabold"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">
                    Payment Mode *
                  </label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 font-semibold"
                  >
                    <option value="NEFT/RTGS">NEFT / RTGS (Direct Bank)</option>
                    <option value="UPI">UPI Transaction</option>
                    <option value="Cheque">Bank Cheque</option>
                    <option value="Cash">Petty Cash</option>
                  </select>
                </div>
              </div>

              {/* Bank Details of Vendor */}
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">
                  Beneficiary Bank Account
                </span>
                <div className="flex justify-between text-slate-300">
                  <span>A/c: 50200012345678 (HDFC Bank)</span>
                  <span className="font-mono text-amber-400">IFSC: HDFC0000123</span>
                </div>
              </div>

              {/* UTR / Bank Reference Number */}
              <div>
                <label className="block text-slate-300 mb-1 font-semibold">
                  Bank UTR / Transaction Ref *
                </label>
                <input
                  type="text"
                  value={utrNumber}
                  onChange={(e) => setUtrNumber(e.target.value)}
                  placeholder="e.g. HDFCR52026112399812..."
                  className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 font-mono text-slate-100 font-bold"
                  required
                />
              </div>

              {/* Proof Slip Upload */}
              <div>
                <label className="block text-slate-300 mb-1 font-semibold">
                  Upload Payment Confirmation Receipt / Slip
                </label>
                <label className="cursor-pointer block">
                  <div className="border border-dashed border-slate-700 hover:border-amber-500 rounded-xl p-3 text-center flex items-center justify-center gap-2 text-slate-300 transition-colors min-h-[44px]">
                    {isCompressing ? (
                      <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                    ) : (
                      <Upload className="w-4 h-4 text-amber-400" />
                    )}
                    <span>{proofUrl ? 'Replace Payment Slip' : 'Upload Bank Transfer Slip'}</span>
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleProofUpload}
                    className="hidden"
                  />
                </label>
                {proofUrl && (
                  <div className="mt-2 rounded-xl overflow-hidden border border-slate-800 max-h-32">
                    <img src={proofUrl} alt="Bank UTR Slip" className="w-full h-full object-cover" />
                  </div>
                )}
              </div>

              {/* Partial Payment Toggle */}
              <div className="flex items-center gap-2 p-2 bg-slate-950 rounded-xl border border-slate-800">
                <input
                  type="checkbox"
                  id="partialCheck"
                  checked={isPartial}
                  onChange={(e) => setIsPartial(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 rounded"
                />
                <label htmlFor="partialCheck" className="text-slate-300 cursor-pointer">
                  This is a Partial / Running Account Payment (further lots pending)
                </label>
              </div>

              {/* Remarks */}
              <div>
                <label className="block text-slate-400 mb-1">Remarks</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActivePaymentForModal(null)}
                  className="flex-1 py-3 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || isCompressing}
                  className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Confirm Paid</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Header and Filter */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shadow-sm">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search Payments, PO, Vendor, Site..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-11 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
          />
        </div>

        <div className="flex items-center overflow-x-auto gap-1 pb-1 sm:pb-0 scrollbar-none">
          {['all', 'Pending', 'Approved', 'Paid'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all min-h-[38px] active:scale-95 ${
                statusFilter === st
                  ? 'bg-amber-500 text-slate-950 font-bold shadow'
                  : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-800'
              }`}
            >
              {st === 'all' ? 'All Payments' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Payment Cards Grid */}
      {filteredPayments.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center text-slate-500">
          <p className="text-sm font-medium">No payment records found.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPayments.map((pay) => (
            <div
              key={pay.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-3xl p-4 sm:p-5 shadow-sm hover:shadow-md space-y-4 transition-all text-slate-900 dark:text-slate-100"
            >
              {/* Header: Payment ID & Status */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800/80 pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400">{pay.id}</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">PO: {pay.po_number}</span>
                    <span className="text-[10px] text-slate-500 bg-slate-100 dark:bg-slate-950 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-800">
                      Bill: {pay.bill_number}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 block">
                    {pay.site_name} • Vendor: <strong className="text-slate-800 dark:text-slate-200">{pay.vendor_name}</strong>
                  </span>
                </div>
                <div>{getStatusBadge(pay.status)}</div>
              </div>

              {/* 3-Way Match Visual Card */}
              <ThreeWayMatchCard
                match={pay.three_way_match}
                poValue={pay.po_value}
                billAmount={pay.bill_amount}
                grnQuantityVerified={pay.grn_quantity_verified}
              />

              {/* Financial Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block text-[10px]">PO Grand Total:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">{formatINR(pay.po_value)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block text-[10px]">Advance Adjusted:</span>
                  <span className="font-bold text-amber-600 dark:text-amber-400">-{formatINR(pay.advance_adjusted)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block text-[10px]">Net Payable Balance:</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatINR(pay.net_payable)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block text-[10px]">Payment Status:</span>
                  <span className="font-extrabold text-slate-900 dark:text-slate-100">
                    {pay.status === 'Paid' ? `Paid (${formatINR(pay.amount_paid)})` : 'Due for Release'}
                  </span>
                </div>
              </div>

              {/* UTR if Paid */}
              {pay.status === 'Paid' && (
                <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800/60 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-emerald-800 dark:text-emerald-300 block">
                      Disbursed via {pay.payment_mode} • UTR: {pay.utr_number}
                    </span>
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400/80">
                      Paid on {pay.payment_date} by {pay.paid_by}
                    </span>
                  </div>
                  {pay.payment_proof_url && (
                    <span className="text-emerald-600 dark:text-emerald-400 text-xs font-semibold underline">
                      View Bank Slip
                    </span>
                  )}
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  onClick={() => onOpenAudit('payment', pay.id)}
                  className="text-xs text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors min-h-[38px] active:scale-95"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Audit Log</span>
                </button>

                <div className="flex items-center gap-2">
                  {/* Step 1: Director Approval if Pending */}
                  {pay.status === 'Pending' && currentUser.role === 'director' && (
                    <button
                      onClick={() => handleDirectorApprove(pay)}
                      className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow min-h-[40px] active:scale-95"
                    >
                      {t('director_approved')}
                    </button>
                  )}

                  {/* Step 2: Purchaser or Accounts Pays if Approved */}
                  {pay.status === 'Approved' && (currentUser.role === 'purchaser' || currentUser.role === 'director' || currentUser.role === 'store_accounts') && (
                    <button
                      onClick={() => handleOpenPayModal(pay)}
                      className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-all shadow-lg min-h-[40px] flex items-center gap-1 active:scale-95"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>{t('pay_and_mark_done')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
