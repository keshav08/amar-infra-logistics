'use client';

import React, { useEffect, useRef, useState } from 'react';
import { PurchaseOrder, PurchaseReturnLine } from '@/types';
import { dbStore } from '@/lib/db-store';
import { sortAZ } from '@/lib/sort-az';
import { useAuth } from '@/context/AuthContext';
import { useDiscardGuard, useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatRate, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { generateDebitNotePDF } from '@/lib/pdf-generator';
import { computeReturnCredit, findPOLine, isDeliveredChallan, poReturnState, returnableQty } from '@/lib/finance';
import { formatQty, roundQty, subtractQty, sumMoney, sumQty } from '@/lib/amounts';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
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

/** The delivery the goods came on: `challan:<id>`, `grn:<id>`, or empty when not tied to one. */
type ReturnSource = string;

/**
 * One draft line per PO item, capped at what was received minus earlier returns. When the goods came on a
 * particular challan or GRN, also capped at what that delivery brought less what was already sent back from it.
 */
function buildReturnLines(po: PurchaseOrder | undefined, source: ReturnSource): ReturnLineDraft[] {
  if (!po) return [];
  const grns = dbStore.getGRNs();
  const challans = dbStore.getChallans();
  const priorReturns = dbStore.getPurchaseReturns();
  const [kind, sourceId] = source.split(':');
  const sameItem = (a: string, b: string) => findPOLine(po.items, a)?.id === findPOLine(po.items, b)?.id;
  const broughtBySource = (itemName: string): number | undefined => {
    if (kind === 'challan') {
      const challan = challans.find((c) => c.id === sourceId);
      if (!challan) return undefined;
      return challan.lines
        .filter((l) => sameItem(l.item_name, itemName))
        .reduce((sum, l) => sum + (l.qty_received_site ?? l.qty_sent_site), 0);
    }
    if (kind === 'grn') {
      const grn = grns.find((g) => g.id === sourceId);
      return grn ? (sameItem(grn.item_name, itemName) ? grn.qty_received : 0) : undefined;
    }
    return undefined;
  };
  const returnedFromSource = (itemName: string) =>
    priorReturns
      .filter((r) => (kind === 'challan' ? r.challan_id === sourceId : kind === 'grn' ? r.grn_id === sourceId : false))
      .flatMap((r) => r.lines)
      .filter((l) => sameItem(l.item_name, itemName))
      .reduce((sum, l) => sumQty([sum, l.qty_returned]), 0);

  return po.items.map((it) => {
    const overall = returnableQty({ poId: po.id, itemName: it.item_name, grns, challans, priorReturns });
    const brought = broughtBySource(it.item_name);
    const fromSource = brought === undefined ? overall : Math.max(0, subtractQty(brought, returnedFromSource(it.item_name)));
    return {
      item_name: it.item_name,
      unit: it.unit,
      unit_rate: it.rate,
      qty_returned: 0,
      max_qty: Math.min(overall, fromSource),
    };
  });
}

interface PurchaseReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  preselectedPOId?: string;
  /** Opened from a delivered challan or a GRN: the goods came on that delivery. */
  preselectedChallanId?: string;
  preselectedGrnId?: string;
}

export function PurchaseReturnModal({
  isOpen,
  onClose,
  onSuccess,
  preselectedPOId,
  preselectedChallanId,
  preselectedGrnId,
}: PurchaseReturnModalProps) {
  const { currentUser } = useAuth();

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen,
    onDismiss: onClose,
    modalId: 'purchase-return-modal',
    priority: 10,
  });

  // Records arriving from other devices (a receipt just saved elsewhere) refresh what can be returned
  const [storeTick, setStoreTick] = useState(0);
  useEffect(() => dbStore.subscribe(() => setStoreTick((v) => v + 1)), []);

  const allPOs = dbStore.getPOs().filter((p) => p.status !== 'Cancelled');
  const allChallans = dbStore.getChallans();
  const returnRecords = { grns: dbStore.getGRNs(), challans: allChallans, priorReturns: dbStore.getPurchaseReturns() };
  // Only POs with goods that can still go back are offered (client 11 Dec, item 7)
  const returnablePOs = allPOs.filter((p) => poReturnState(p, returnRecords) === 'returnable');

  const [selectedPOId, setSelectedPOId] = useState<string>(preselectedPOId || (returnablePOs[0]?.id || ''));
  const activePO = allPOs.find((p) => p.id === selectedPOId) || returnablePOs[0];
  const returnState = activePO ? poReturnState(activePO, returnRecords) : 'nothing-received';
  const poOptions = activePO && !returnablePOs.includes(activePO) ? [activePO, ...returnablePOs] : returnablePOs;
  const deliveredChallans = allChallans.filter((c) => c.po_id === activePO?.id && isDeliveredChallan(c));
  const poGrns = dbStore.getGRNs().filter((g) => g.po_id === activePO?.id);
  const [source, setSource] = useState<ReturnSource>(
    preselectedChallanId ? `challan:${preselectedChallanId}` : preselectedGrnId ? `grn:${preselectedGrnId}` : ''
  );
  const [vendorReturnChallan, setVendorReturnChallan] = useState('');

  // No reason is picked for the person (QA 1313: it started on "Damaged in Transit / Crushed")
  const [returnReason, setReturnReason] = useState<'damaged' | 'wrong_spec' | 'excess' | ''>('');
  const [returnDate, setReturnDate] = useState(todayDateKey());
  const [remarks, setRemarks] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Selected lines for return
  const [returnLines, setReturnLines] = useState<ReturnLineDraft[]>(() => buildReturnLines(activePO, source));

  // Rebuilt when the PO or delivery changes, and when new records arrive; a refresh keeps what was already typed
  const builtFor = useRef(`${activePO?.id}|${source}`);
  useEffect(() => {
    if (!activePO) return;
    const key = `${activePO.id}|${source}`;
    const t = setTimeout(() => {
      const fresh = buildReturnLines(activePO, source);
      setReturnLines((prev) =>
        builtFor.current === key
          ? fresh.map((line) => ({ ...line, qty_returned: prev.find((p) => p.item_name === line.item_name)?.qty_returned ?? 0 }))
          : fresh
      );
      builtFor.current = key;
    }, 0);
    return () => clearTimeout(t);
  }, [activePO, source, storeTick]);

  // Escape, Back, the X and Cancel ask before throwing away a typed return (client 15 Dec, item 5)
  const typedSomething = Boolean(
    vendorReturnChallan.trim() || returnReason || remarks.trim() || photos.length > 0 || returnLines.some((l) => (l.qty_returned || 0) > 0)
  );
  const askThenClose = useDiscardGuard(['purchase-return-modal', 'return-modal'], isOpen && typedSomething ? 'Discard this return?' : null);
  const requestClose = () => askThenClose(onClose);

  if (!isOpen) return null;

  const handleQtyChange = (index: number, val: number) => {
    setReturnLines((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], qty_returned: Math.max(0, val) };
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
        const photoUrl = await uploadDocumentToCloud(compressed, { fileName: `return-${Date.now()}.jpg`, folder: 'return-evidence' });
        setPhotos((prev) => [...prev, photoUrl]);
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
  const totalDeduction = sumMoney(returnLines.map(lineCredit));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!returnReason) {
      setErrorMsg('Pick the reason for the return.');
      return;
    }
    const linesToReturn = returnLines.filter((l) => l.qty_returned > 0);
    if (linesToReturn.length === 0) {
      setErrorMsg('Please specify return quantity for at least one item line.');
      return;
    }
    const tooMuch = linesToReturn.find((l) => l.qty_returned > l.max_qty);
    if (tooMuch) {
      setErrorMsg(`${tooMuch.item_name}: only ${formatQty(tooMuch.max_qty)} ${tooMuch.unit} can be returned.`);
      return;
    }
    const tooPrecise = linesToReturn.find((l) => roundQty(l.qty_returned) !== l.qty_returned);
    if (tooPrecise) {
      setErrorMsg(`${tooPrecise.item_name}: the quantity can have up to 3 decimals.`);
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
          challan_id: source.startsWith('challan:') ? source.slice(8) : undefined,
          grn_id: source.startsWith('grn:') ? source.slice(4) : undefined,
          vendor_return_challan_number: vendorReturnChallan.trim() || undefined,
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
    <div className="fixed inset-0 z-50 flex items-center-safe justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-2xl bg-surface border border-line rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8">
        <div className="flex items-center justify-between pb-3 border-b border-line">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base flex items-center gap-2">
                <span>Return goods to vendor</span>
                <span className="text-xs px-2 py-0.5 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 font-mono">
                  Deducts Ledger &amp; Stock
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Raises a debit note. The PO&apos;s bills, its net position and site stock are reduced automatically.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestClose}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <button
              onClick={requestClose}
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
          <div className="p-3.5 rounded-xl bg-surface-muted border border-line space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target PO Reference *
                </label>
                <select
                  value={selectedPOId}
                  onChange={(e) => {
                    setSelectedPOId(e.target.value);
                    setSource('');
                  }}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                  required
                >
                  {sortAZ(poOptions, (p) => p.po_number).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.po_number} ({p.vendor_name})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Return Reason *
                </label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value as 'damaged' | 'wrong_spec' | 'excess' | '')}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                  aria-label="Return reason"
                >
                  <option value="" disabled>
                    Select the reason
                  </option>
                  <option value="damaged">Damaged in Transit / Crushed</option>
                  <option value="wrong_spec">Wrong Specification / Grade</option>
                  <option value="excess">Excess Delivery beyond PO</option>
                </select>
              </div>

              <div>
                <label htmlFor="return-date" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Return Date *
                </label>
                <DateField
                  id="return-date"
                  value={returnDate}
                  onChange={setReturnDate}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                  required
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="return-source" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Goods came on
                </label>
                <select
                  id="return-source"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                >
                  <option value="">Any delivery on this PO</option>
                  {deliveredChallans.map((c) => (
                    <option key={c.id} value={`challan:${c.id}`}>
                      Challan {c.challan_number} ({c.date})
                    </option>
                  ))}
                  {poGrns.map((g) => (
                    <option key={g.id} value={`grn:${g.id}`}>
                      {g.id} ({g.item_name} {formatQty(g.qty_received)} {g.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="vendor-return-challan" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Vendor return challan no.
                </label>
                <input
                  id="vendor-return-challan"
                  type="text"
                  value={vendorReturnChallan}
                  onChange={(e) => setVendorReturnChallan(e.target.value)}
                  placeholder="Challan the goods went back on"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Lines Table */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-slate-500 block">
              Specify Return Quantities Per Line
            </span>
            {returnState !== 'returnable' && (
              <p role="status" data-testid="return-nothing-to-return" className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 font-semibold">
                {returnState === 'nothing-received'
                  ? `Nothing has been received on ${activePO?.po_number ?? 'this PO'} yet. Goods can be sent back once they arrive at site.`
                  : `Everything received on ${activePO?.po_number ?? 'this PO'} has already gone back to the vendor.`}
              </p>
            )}
            <div className={`space-y-2 max-h-48 overflow-y-auto pr-1 ${returnState !== 'returnable' ? 'hidden' : ''}`}>
              {returnLines.map((line, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-surface-muted border border-line grid grid-cols-1 sm:grid-cols-4 gap-2 items-center text-xs"
                >
                  <div className="sm:col-span-2">
                    <span className="font-bold block truncate">{line.item_name}</span>
                    <span className="text-xs text-slate-400">
                      Rate: {formatRate(line.unit_rate)}/{line.unit} • Returnable (received − returned): {formatQty(line.max_qty)} {line.unit}
                    </span>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400">Return Qty ({line.unit})</label>
                    {line.max_qty > 0 ? (
                      <NumberField
                        decimals={3}
                        max={line.max_qty}
                        value={line.qty_returned}
                        onValueChange={(v) => handleQtyChange(idx, v ?? 0)}
                        placeholder="Quantity going back"
                        aria-label={`${line.item_name} quantity to return`}
                        className="w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-rose-500"
                      />
                    ) : (
                      <span className="block text-xs font-semibold text-slate-500">Nothing of this line to return</span>
                    )}
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-slate-400 block">Deduction</span>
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
              <span className="text-xs font-bold text-slate-500 block">
                Evidence / Damage Photos
              </span>
              <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-1 shadow-sm">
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

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              onClick={requestClose}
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

