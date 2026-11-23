'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { PurchaseOrder, GRNDiscrepancy, GRNAttachments, AttachmentTimestamps } from '@/types';
import {
  validateIndianVehicleNumber,
  formatVehicleNumber,
  compressAndWatermarkImage,
  playChime,
} from '@/lib/utils';
import { offlineSyncManager } from '@/lib/offline-sync';
import {
  Truck,
  Camera,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Upload,
  Calendar,
  Building,
  Scale,
  FileCheck,
  X,
  Loader2,
  Clock,
  Sparkles,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface GRNCreateFormProps {
  preselectedPO?: PurchaseOrder | null;
  onSuccess?: () => void;
  onCancel?: () => void;
}

export function GRNCreateForm({ preselectedPO, onSuccess, onCancel }: GRNCreateFormProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const sites = dbStore.getSites();
  const allPOs = dbStore.getPOs().filter((p) => p.status !== 'Received' && p.status !== 'Cancelled');
  const allGRNs = dbStore.getGRNs();

  // Active PO
  const [selectedPOId, setSelectedPOId] = useState<string>(
    preselectedPO?.id || (allPOs[0]?.id || '')
  );

  const activePO =
    allPOs.find((p) => p.id === selectedPOId) || preselectedPO || allPOs[0];

  // Previous lots received calculation for this PO
  const existingLotsForPO = allGRNs.filter((g) => g.po_id === activePO?.id);
  const currentLotNumber = existingLotsForPO.length + 1;
  const previousReceivedTotal = existingLotsForPO.reduce((acc, g) => acc + g.qty_received, 0);

  const poTotalOrdered = activePO?.items[0]?.quantity || 100;
  const poUnit = activePO?.items[0]?.unit || 'MT';
  const initialBalance = Math.max(0, poTotalOrdered - previousReceivedTotal);

  // Form States
  const [vehicleNumber, setVehicleNumber] = useState<string>('CG-04-JB-8821');
  const [vehicleError, setVehicleError] = useState<string>('');
  const [qtyReceived, setQtyReceived] = useState<number>(initialBalance);
  const [kataGross, setKataGross] = useState<number>(42.5);
  const [kataTare, setKataTare] = useState<number>(14.2);
  const [remarks, setRemarks] = useState<string>('Unloaded at site bay. Quality inspection verified.');

  // Attachments
  const [attachments, setAttachments] = useState<GRNAttachments>({});
  const [timestamps, setTimestamps] = useState<AttachmentTimestamps>({});
  const [activeUploadingSlot, setActiveUploadingSlot] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Live calculations
  const cumulativeReceived = previousReceivedTotal + (isNaN(qtyReceived) ? 0 : qtyReceived);
  const balanceRemaining = Number((poTotalOrdered - cumulativeReceived).toFixed(2));
  const kataNet = Number(Math.max(0, kataGross - kataTare).toFixed(2));

  let discrepancyFlag: GRNDiscrepancy = 'exact';
  if (balanceRemaining > 0 && cumulativeReceived < poTotalOrdered) {
    discrepancyFlag = 'short';
  } else if (cumulativeReceived > poTotalOrdered) {
    discrepancyFlag = 'excess';
  }

  // Handle vehicle number validation
  const handleVehicleChange = (val: string) => {
    setVehicleNumber(val);
    if (val.trim().length > 4) {
      const isValid = validateIndianVehicleNumber(val);
      if (!isValid) {
        setVehicleError(t('vehicle_invalid'));
      } else {
        setVehicleError('');
      }
    } else {
      setVehicleError('');
    }
  };

  // Upload image handler
  const handleUploadSlot = async (
    slotKey: keyof GRNAttachments,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setActiveUploadingSlot(slotKey);
      const compressed = await compressAndWatermarkImage(file, activePO?.site_name || 'SiteProcure');
      const timeStr = new Date().toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'medium',
      });

      setAttachments((prev) => ({ ...prev, [slotKey]: compressed }));
      setTimestamps((prev) => ({ ...prev, [slotKey]: timeStr }));
    } catch {
      setErrorMsg('Failed to process attachment photo.');
    } finally {
      setActiveUploadingSlot(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!activePO) {
      setErrorMsg('No active Purchase Order selected.');
      return;
    }

    if (!vehicleNumber.trim()) {
      setErrorMsg('Please enter vehicle number.');
      return;
    }

    if (!qtyReceived || qtyReceived <= 0) {
      setErrorMsg('Please enter a valid received quantity.');
      return;
    }

    setIsSubmitting(true);

    const payload = {
      po_id: activePO.id,
      po_number: activePO.po_number,
      requirement_id: activePO.requirement_id,
      site_id: activePO.site_id,
      site_name: activePO.site_name,
      item_name: activePO.items[0]?.item_name || 'Material Item',
      unit: poUnit,
      lot_number: currentLotNumber,
      vehicle_number: vehicleNumber.toUpperCase().trim(),
      qty_ordered: poTotalOrdered,
      qty_received: qtyReceived,
      cumulative_received_so_far: cumulativeReceived,
      balance_remaining: balanceRemaining,
      discrepancy_flag: discrepancyFlag,
      discrepancy_notes:
        discrepancyFlag === 'short'
          ? `Short delivery: ${balanceRemaining} ${poUnit} remaining to be supplied.`
          : discrepancyFlag === 'excess'
          ? `Excess material: ${Math.abs(balanceRemaining)} ${poUnit} received over PO.`
          : 'Exact delivery matches PO expectation.',
      kata_weight_gross: kataGross,
      kata_weight_tare: kataTare,
      kata_weight_net: kataNet,
      attachments,
      attachment_timestamps: timestamps,
      remarks,
      received_by_id: currentUser.id,
      received_by_name: currentUser.name,
    };

    try {
      if (!offlineSyncManager.isOnline()) {
        offlineSyncManager.enqueue('CREATE_GRN', payload);
        playChime('success');
      } else {
        dbStore.createGRN(payload, currentUser.name, currentUser.role);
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
      }

      setTimeout(() => {
        setIsSubmitting(false);
        if (onSuccess) onSuccess();
      }, 700);
    } catch {
      setErrorMsg('Error recording GRN.');
      setIsSubmitting(false);
    }
  };

  const attachmentSlots: {
    key: keyof GRNAttachments;
    label: string;
    required: boolean;
  }[] = [
    { key: 'site_slip', label: t('grn_slip'), required: true },
    { key: 'bill', label: t('vendor_bill'), required: true },
    { key: 'vehicle_photo_front', label: t('vehicle_photo_front'), required: true },
    { key: 'vehicle_photo_back', label: t('vehicle_photo_back'), required: false },
    { key: 'weighbridge_parchi', label: t('weighbridge_parchi'), required: false },
    { key: 'receipt_register', label: t('receipt_register'), required: false },
  ];

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xl space-y-5 text-slate-100">
      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-100">{t('create_grn')}</h2>
            <p className="text-[11px] text-slate-400">
              Site Material Delivery Inspection • Lot & Vehicle Tracking
            </p>
          </div>
        </div>
        {onCancel && (
          <button
            onClick={onCancel}
            className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Cross-reference PO Selector */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
          <label className="block font-bold text-amber-400 text-xs">
            1. {t('cross_reference_po')} *
          </label>
          <select
            value={selectedPOId}
            onChange={(e) => setSelectedPOId(e.target.value)}
            className="w-full h-11 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold focus:outline-none focus:border-amber-500"
          >
            {allPOs.map((po) => (
              <option key={po.id} value={po.id}>
                {po.po_number} • {po.site_name} • {po.vendor_name} ({po.items[0]?.item_name})
              </option>
            ))}
          </select>

          {activePO && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] text-slate-300">
              <div className="bg-slate-900 p-2 rounded-xl">
                <span className="text-slate-500 block text-[10px]">Site:</span>
                <span className="font-semibold truncate block">{activePO.site_name}</span>
              </div>
              <div className="bg-slate-900 p-2 rounded-xl">
                <span className="text-slate-500 block text-[10px]">Vendor:</span>
                <span className="font-semibold truncate block">{activePO.vendor_name}</span>
              </div>
              <div className="bg-slate-900 p-2 rounded-xl">
                <span className="text-slate-500 block text-[10px]">Total Ordered:</span>
                <span className="font-bold text-amber-400">
                  {poTotalOrdered} {poUnit}
                </span>
              </div>
              <div className="bg-slate-900 p-2 rounded-xl">
                <span className="text-slate-500 block text-[10px]">Current Lot:</span>
                <span className="font-bold text-purple-400">Lot #{currentLotNumber}</span>
              </div>
            </div>
          )}
        </div>

        {/* Vehicle & Lot Quantity Grid */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <span className="font-bold text-amber-400 text-xs block">
            2. Delivery Vehicle & Lot Quantities
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Vehicle Number */}
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">
                {t('vehicle_number')} *
              </label>
              <input
                type="text"
                value={vehicleNumber}
                onChange={(e) => handleVehicleChange(e.target.value)}
                placeholder={t('vehicle_placeholder')}
                className={`w-full h-11 rounded-xl bg-slate-900 border px-3 text-slate-100 font-mono font-bold tracking-wider ${
                  vehicleError ? 'border-rose-500 text-rose-300' : 'border-slate-800'
                }`}
                required
              />
              {vehicleError ? (
                <span className="text-[10px] text-rose-400 mt-1 block">{vehicleError}</span>
              ) : (
                <span className="text-[10px] text-slate-500 mt-1 block">
                  e.g. CG-04-AB-1234 or OD-15-B-9988
                </span>
              )}
            </div>

            {/* Qty Received */}
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">
                {t('qty_received')} ({poUnit}) *
              </label>
              <input
                type="number"
                step="any"
                min="0.1"
                value={qtyReceived}
                onChange={(e) => setQtyReceived(parseFloat(e.target.value) || 0)}
                className="w-full h-11 rounded-xl bg-slate-900 border border-slate-800 px-3 text-sm text-amber-400 font-extrabold"
                required
              />
            </div>
          </div>

          {/* Lot Tracking Progress Bar & Discrepancy Flag */}
          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Delivery Status Check:</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  discrepancyFlag === 'exact'
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : discrepancyFlag === 'short'
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                }`}
              >
                {discrepancyFlag === 'exact'
                  ? t('exact_match')
                  : discrepancyFlag === 'short'
                  ? t('short_delivery')
                  : t('excess_delivery')}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-[11px] pt-1">
              <div>
                <span className="text-slate-500 block text-[9px]">Received So Far:</span>
                <span className="font-bold text-slate-200">
                  {cumulativeReceived} {poUnit}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[9px]">PO Total:</span>
                <span className="font-bold text-slate-200">
                  {poTotalOrdered} {poUnit}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[9px]">Balance:</span>
                <span
                  className={`font-bold ${
                    balanceRemaining <= 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {balanceRemaining} {poUnit}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Weighbridge / Kata Weights (Optional) */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
          <span className="font-bold text-amber-400 text-xs block flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-amber-500" />
            3. {t('weighbridge_kata')}
          </span>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">{t('gross_weight')}</label>
              <input
                type="number"
                step="any"
                value={kataGross}
                onChange={(e) => setKataGross(parseFloat(e.target.value) || 0)}
                className="w-full h-9 rounded-lg bg-slate-900 border border-slate-800 px-2 text-slate-100 font-bold"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">{t('tare_weight')}</label>
              <input
                type="number"
                step="any"
                value={kataTare}
                onChange={(e) => setKataTare(parseFloat(e.target.value) || 0)}
                className="w-full h-9 rounded-lg bg-slate-900 border border-slate-800 px-2 text-slate-100 font-bold"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">{t('net_weight')}</label>
              <div className="w-full h-9 rounded-lg bg-slate-900 border border-slate-800 px-2 text-emerald-400 font-extrabold flex items-center">
                {kataNet} MT
              </div>
            </div>
          </div>
        </div>

        {/* 6 Required Site Attachments with Camera / Upload */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-400 text-xs block">
              4. {t('attachments')} (With Live Timestamp)
            </span>
            <span className="text-[10px] text-slate-500">6 Slots</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
            {attachmentSlots.map((slot) => {
              const fileData = attachments[slot.key];
              const timeStr = timestamps[slot.key];
              const isUploading = activeUploadingSlot === slot.key;

              return (
                <div
                  key={slot.key}
                  className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300 text-[11px] truncate">
                      {slot.label} {slot.required && <span className="text-amber-500">*</span>}
                    </span>
                    {fileData && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </div>

                  {fileData ? (
                    <div className="relative rounded-lg overflow-hidden border border-slate-800 h-24 bg-black">
                      <img src={fileData} alt={slot.label} className="w-full h-full object-cover" />
                      {timeStr && (
                        <div className="absolute bottom-0 inset-x-0 bg-slate-950/80 px-1 py-0.5 text-[8px] text-amber-400 font-mono truncate">
                          {timeStr}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => ({ ...prev, [slot.key]: undefined }))
                        }
                        className="absolute top-1 right-1 p-0.5 rounded bg-black/70 text-rose-400 text-[9px]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <label className="cursor-pointer block">
                      <div className="border border-dashed border-slate-700 hover:border-amber-500 rounded-lg p-3 text-center flex flex-col items-center justify-center gap-1 text-[11px] text-slate-400 transition-colors min-h-[96px]">
                        {isUploading ? (
                          <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                        ) : (
                          <Camera className="w-5 h-5 text-amber-500" />
                        )}
                        <span>{isUploading ? 'Compressing...' : 'Capture / Upload'}</span>
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={(e) => handleUploadSlot(slot.key, e)}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Remarks */}
        <div>
          <label className="block text-slate-400 mb-1">Site Receipt Remarks</label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
          />
        </div>

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isSubmitting || !!vehicleError}
          className="w-full py-3.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm uppercase tracking-wider shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center gap-2 min-h-[48px]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Recording Goods Receipt Note...</span>
            </>
          ) : (
            <>
              <FileCheck className="w-5 h-5 stroke-[2.5]" />
              <span>Save GRN & Update PO Status</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}
