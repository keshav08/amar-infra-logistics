'use client';

import React, { useState } from 'react';
import { PurchaseOrder, PurchaseReturnLine } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { generateDebitNotePDF } from '@/lib/pdf-generator';
import { computeReturnCredit, returnableQty } from '@/lib/finance';
import {
  RotateCcw,
  X,
  ArrowLeft,
  AlertTriangle,
  Camera,
  ArrowRight,
} from 'lucide-react';
import confetti from 'canvas-confetti';

function buildReturnLineId(idx: number): string {
  return `rtl-${Date.now()}-${idx}`;
}

function buildReturnNumber(): string {
  return `RET-2026-${String(Date.now()).slice(-8)}`;
}

interface ReturnLineDraft {
  item_name: string;
  unit: string;
  unit_rate: number;
  qty_returned: number;
  max_qty: number;
}

/** One draft line per PO item, capped at what was received minus earlier returns. */
function buildReturnLines(po: PurchaseOrder | undefined): ReturnLineDraft[] {
  if (!po) return [];
  const grns = dbStore.getGRNs();
  const challans = dbStore.getChallans();
  const priorReturns = dbStore.getPurchaseReturns();
  return po.items.map((it) => ({
    item_name: it.item_name,
    unit: it.unit,
    unit_rate: it.rate,
    qty_returned: 0,
    max_qty: returnableQty({ poId: po.id, itemName: it.item_name, grns, challans, priorReturns }),
  }));
}

interface PurchaseReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  preselectedPOId?: string;
}

export function PurchaseReturnModal({
  isOpen,
  onClose,
  onSuccess,
  preselectedPOId,
}: PurchaseReturnModalProps) {
  const { currentUser } = useAuth();

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen,
    onDismiss: onClose,
    modalId: 'purchase-return-modal',
    priority: 10,
  });

  const allPOs = dbStore.getPOs().filter((p) => p.status !== 'Cancelled');
  const allChallans = dbStore.getChallans();

  const [selectedPOId, setSelectedPOId] = useState<string>(preselectedPOId || (allPOs[0]?.id || ''));
  const activePO = allPOs.find((p) => p.id === selectedPOId) || allPOs[0];
  const activeChallans = allChallans.filter((c) => c.po_id === activePO?.id);

  const [returnReason, setReturnReason] = useState<'damaged' | 'wrong_spec' | 'excess'>('damaged');
  const [returnDate, setReturnDate] = useState(todayDateKey());
  const [remarks, setRemarks] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Selected lines for return
  const [returnLines, setReturnLines] = useState<ReturnLineDraft[]>(() => buildReturnLines(activePO));

  React.useEffect(() => {
    if (!activePO) return;
    const t = setTimeout(() => {
      setReturnLines(buildReturnLines(activePO));
    }, 0);
    return () => clearTimeout(t);
  }, [activePO]);

  if (!isOpen) return null;

  const handleQtyChange = (index: number, val: number) => {
    setReturnLines((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], qty_returned: Math.min(copy[index].max_qty, Math.max(0, val)) };
      return copy;
    });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setIsUploading(true);
      try {
        const file = e.target.files[0];
        const compressed = await compressAndWatermarkImage(
          file,
          activePO?.site_name || 'SITE',
          activePO?.site_id || 'RETURN',
          'REJECTED-LOT'
        );
        setPhotos((prev) => [...prev, compressed]);
      } catch (err) {
        console.error('Photo compression error:', err);
      } finally {
        setIsUploading(false);
      }
    }
  };

  // Debit note per line = goods value + GST, rounded per line so the lines add up to the total.
  const lineCredit = (line: ReturnLineDraft): number =>
    activePO ? computeReturnCredit(activePO, line.item_name, line.qty_returned) : 0;
  const totalDeduction = returnLines.reduce((sum, line) => sum + lineCredit(line), 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const linesToReturn = returnLines.filter((l) => l.qty_returned > 0);
    if (linesToReturn.length === 0) {
      setErrorMsg('Please specify return quantity for at least one item line.');
      return;
    }

    setIsSubmitting(true);
    try {
      const formattedLines: PurchaseReturnLine[] = linesToReturn.map((l, idx) => ({
        id: buildReturnLineId(idx),
        return_id: '',
        item_name: l.item_name,
        qty_returned: l.qty_returned,
        unit: l.unit,
        unit_rate: l.unit_rate,
        total_deduction: lineCredit(l),
      }));

      const returnNumber = buildReturnNumber();

      const newReturn = dbStore.addPurchaseReturn(
        {
          return_number: returnNumber,
          po_id: activePO.id,
          po_number: activePO.po_number,
          challan_id: activeChallans[0]?.id,
          vendor_id: activePO.vendor_id,
          vendor_name: activePO.vendor_name,
          site_id: activePO.site_id,
          site_name: activePO.site_name,
          date: returnDate,
          reason: returnReason,
          status: 'Raised',
          photos,
          debit_note_amount: totalDeduction,
          lines: formattedLines,
          remarks: remarks.trim() || undefined,
          created_by_id: currentUser.id,
          created_by_name: currentUser.name,
        },
        currentUser.name,
        currentUser.role
      );

      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
      } catch {}

      // Prompt to download debit note PDF
      const doc = generateDebitNotePDF(newReturn);
      doc.save(`DebitNote_${newReturn.debit_note_number}.pdf`);

      setIsSubmitting(false);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit purchase return.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#22365A]">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base flex items-center gap-2">
                <span>Raise Purchase Return &amp; Debit Note</span>
                <span className="text-xs px-2 py-0.5 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 font-mono">
                  Deducts Ledger &amp; Stock
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Reduces site stock and vendor payable ledger balance automatically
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

        {errorMsg && (
          <div className="mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          {/* Header Info */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target PO Reference *
                </label>
                <select
                  value={selectedPOId}
                  onChange={(e) => setSelectedPOId(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                  required
                >
                  {allPOs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.po_number} ({p.vendor_name})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Return Reason *
                </label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value as 'damaged' | 'wrong_spec' | 'excess')}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                >
                  <option value="damaged">Damaged in Transit / Crushed</option>
                  <option value="wrong_spec">Wrong Specification / Grade</option>
                  <option value="excess">Excess Delivery beyond PO</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Return Date *
                </label>
                <input
                  type="date"
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                  required
                />
              </div>
            </div>
          </div>

          {/* Lines Table */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
              Specify Return Quantities Per Line
            </span>
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {returnLines.map((line, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] grid grid-cols-1 sm:grid-cols-4 gap-2 items-center text-xs"
                >
                  <div className="sm:col-span-2">
                    <span className="font-bold block truncate">{line.item_name}</span>
                    <span className="text-[10px] text-slate-400">
                      Rate: ₹{line.unit_rate}/{line.unit} • Returnable (received − returned): {line.max_qty} {line.unit}
                    </span>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400">Return Qty ({line.unit})</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max={line.max_qty}
                      disabled={line.max_qty <= 0}
                      value={line.qty_returned}
                      onChange={(e) => handleQtyChange(idx, parseFloat(e.target.value) || 0)}
                      className="w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-rose-500"
                    />
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 block">Deduction</span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                      {formatINR(lineCredit(line))}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Photo Evidence */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
                Evidence / Damage Photos
              </span>
              <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] flex items-center gap-1 shadow-sm">
                <Camera className="w-3 h-3" />
                <span>Snap / Upload Photo</span>
                <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
              </label>
            </div>
            {photos.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto py-1">
                {photos.map((p, idx) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={idx}
                    src={p}
                    alt="Damage proof"
                    className="w-14 h-14 rounded-lg object-cover border border-rose-500/40"
                  />
                ))}
              </div>
            )}
          </div>

          {/* Remarks */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Remarks / Damage Notes
            </label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. 12 bundles rusted due to open trailer rain exposure; rejected at Kata"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>

          {/* Financial Summary */}
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-between text-xs">
            <span className="font-bold text-rose-800 dark:text-rose-300">Total Debit Note Amount:</span>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 font-mono">
              {formatINR(totalDeduction)}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#22365A]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || totalDeduction <= 0}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold text-white shadow-md transition-all active:scale-95 flex items-center gap-1.5 ${
                totalDeduction > 0
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-slate-400 cursor-not-allowed'
              }`}
            >
              <span>Generate Debit Note &amp; Return</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

