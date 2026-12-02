'use client';

import React, { useMemo, useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { isChallanVisibleToUser } from '@/lib/access-scope';
import { isRequiredGrnPhoto, missingRequiredGrnPhotos } from '@/lib/grn-rules';
import { offlineSyncManager } from '@/lib/offline-sync';
import { compressAndWatermarkImage, formatDate, playChime } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import type { AttachmentTimestamps, Challan, GRNAttachments } from '@/types';
import { AlertTriangle, Camera, CheckCircle2, Loader2, PackageCheck, Truck, X } from 'lucide-react';

const SLOT_KEYS: (keyof GRNAttachments)[] = [
  'site_slip',
  'bill',
  'vehicle_photo_front',
  'vehicle_photo_back',
  'weighbridge_parchi',
  'receipt_register',
];

/** Only the Site Engineer (and the Director) receive goods at site. */
function canReceiveAtSite(role: string): boolean {
  return role === 'site_engineer' || role === 'director';
}

interface ReceivePanelProps {
  challan: Challan;
  onDone: () => void;
  onCancel: () => void;
}

function ReceivePanel({ challan, onDone, onCancel }: ReceivePanelProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const matrix = dbStore.getPODeliveryMatrix(challan.po_id);
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>(() =>
    Object.fromEntries(challan.lines.map((line) => [line.id, String(line.qty_sent_site)]))
  );
  const [attachments, setAttachments] = useState<GRNAttachments>({});
  const [timestamps, setTimestamps] = useState<AttachmentTimestamps>({});
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [remarks, setRemarks] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showPhotoErrors, setShowPhotoErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const slotLabels: Record<keyof GRNAttachments, string> = {
    site_slip: t('grn_slip'),
    bill: t('vendor_bill'),
    vehicle_photo_front: t('vehicle_photo_front'),
    vehicle_photo_back: t('vehicle_photo_back'),
    weighbridge_parchi: t('weighbridge_parchi'),
    receipt_register: t('receipt_register'),
  };
  const missingPhotoKeys = showPhotoErrors ? missingRequiredGrnPhotos(attachments) : [];

  const handleUpload = async (slot: keyof GRNAttachments, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploadingSlot(slot);
      const compressed = await compressAndWatermarkImage(file, challan.site_to_name || 'Amar Infra');
      const stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });
      setAttachments((prev) => ({ ...prev, [slot]: compressed }));
      setTimestamps((prev) => ({ ...prev, [slot]: stamp }));
    } catch {
      setErrorMsg('Failed to process the photo. Please try again.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleReceive = () => {
    setErrorMsg('');
    const missing = missingRequiredGrnPhotos(attachments);
    if (missing.length > 0) {
      setShowPhotoErrors(true);
      setErrorMsg(`Please upload the required photos: ${missing.map((key) => slotLabels[key]).join(', ')}.`);
      return;
    }

    setIsSaving(true);
    try {
      dbStore.receiveChallan(challan.id, {
        lines: challan.lines.map((line) => ({ line_id: line.id, qty_received: Number(qtyByLine[line.id]) })),
        attachments,
        attachment_timestamps: timestamps,
        remarks: remarks.trim() || undefined,
        receivedById: currentUser.id,
        receivedByName: currentUser.name,
        actorRole: currentUser.role,
      });
      if (!offlineSyncManager.isOnline()) {
        offlineSyncManager.enqueue('CREATE_GRN', { challan_id: challan.id });
      }
      playChime('success');
      showToast(`Challan ${challan.challan_number} received. GRN recorded.`, 'success');
      onDone();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not record the receipt.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleReject = () => {
    setErrorMsg('');
    try {
      dbStore.rejectChallan(challan.id, {
        reason: rejectReason,
        rejectedById: currentUser.id,
        rejectedByName: currentUser.name,
        actorRole: currentUser.role,
      });
      playChime('reject');
      showToast(`Challan ${challan.challan_number} rejected. The quantity is outstanding again.`, 'warning');
      onDone();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reject the challan.');
    }
  };

  return (
    <div className="rounded-2xl border border-teal-500/40 bg-white dark:bg-[#0F1D33] p-4 space-y-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            Verify &amp; receive {challan.challan_number}
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {challan.po_number} • {challan.vendor_name} • Vehicle {challan.vehicle_number} • Sent {formatDate(challan.date)}
          </p>
        </div>
        <button type="button" onClick={onCancel} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      {errorMsg && (
        <div role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Quantity tally: one card per line so it reads the same on a phone and on a desktop */}
      <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2.5" aria-label="Quantity tally">
        {challan.lines.map((line) => {
          const matrixLine = matrix.find((row) => row.itemName === line.item_name || row.lineId === line.po_line_id);
          const entered = Number(qtyByLine[line.id]);
          const difference = entered - line.qty_sent_site;
          const isInvalid = !Number.isFinite(entered) || entered < 0;
          return (
            <li
              key={line.id}
              className="rounded-xl border border-slate-200 dark:border-[#22365A] bg-slate-50/70 dark:bg-[#162744]/40 p-3 space-y-2.5"
            >
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{line.item_name}</p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Ordered</dt>
                  <dd className="font-mono text-xs font-semibold">{matrixLine ? `${matrixLine.ordered} ${matrixLine.unit}` : '—'}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Received so far</dt>
                  <dd className="font-mono text-xs font-semibold">{matrixLine ? matrixLine.received : '—'}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">On this challan</dt>
                  <dd className="font-mono text-xs font-bold">{line.qty_sent_site}</dd>
                </div>
              </dl>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={`received-${line.id}`} className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  Received now
                </label>
                <div className="text-right">
                  <input
                    id={`received-${line.id}`}
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    aria-label={`Received quantity for ${line.item_name}`}
                    value={qtyByLine[line.id]}
                    onChange={(e) => setQtyByLine((prev) => ({ ...prev, [line.id]: e.target.value }))}
                    className={`w-28 h-10 px-2 rounded-lg border text-right font-mono font-bold bg-white dark:bg-slate-900 ${
                      isInvalid ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {!isInvalid && Math.abs(difference) >= 0.001 && (
                    <span className={`block text-[10px] font-bold mt-0.5 ${difference < 0 ? 'text-amber-600' : 'text-rose-600'}`}>
                      {difference < 0 ? `Short by ${Math.abs(difference)}` : `Excess by ${difference}`}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Photos */}
      <div className="space-y-2">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          {t('attachments')} <span className="text-amber-500">*</span>
        </span>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
          {SLOT_KEYS.map((slot) => {
            const fileData = attachments[slot];
            const isUploading = uploadingSlot === slot;
            return (
              <div
                key={slot}
                className={`p-2.5 rounded-xl border space-y-1.5 bg-slate-50 dark:bg-slate-900 ${
                  missingPhotoKeys.includes(slot) ? 'border-rose-500' : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  <span className="leading-tight">
                    {slotLabels[slot]} {isRequiredGrnPhoto(slot) && <span className="text-amber-500">*</span>}
                  </span>
                  {fileData && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                </div>
                {fileData ? (
                  <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 h-20 sm:h-24 bg-black">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fileData} alt={slotLabels[slot]} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      aria-label={`Remove ${slotLabels[slot]}`}
                      onClick={() => setAttachments((prev) => ({ ...prev, [slot]: undefined }))}
                      className="absolute top-1 right-1 p-0.5 rounded bg-black/70 text-rose-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <label className="cursor-pointer block">
                    <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 rounded-lg p-3 text-center flex flex-col items-center justify-center gap-1 text-[11px] text-slate-500 min-h-[80px] sm:min-h-[96px]">
                      {isUploading ? <Loader2 className="w-5 h-5 animate-spin text-teal-500" /> : <Camera className="w-5 h-5 text-teal-600" />}
                      <span>{isUploading ? 'Compressing...' : 'Capture / Upload'}</span>
                    </div>
                    <input type="file" accept="image/*" onChange={(e) => handleUpload(slot, e)} className="hidden" />
                  </label>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Receiving remarks (optional)</label>
        <input
          type="text"
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          placeholder="Condition of material, shortage reason, gate notes"
          className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
        />
      </div>

      {isRejecting && (
        <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/5 space-y-2">
          <label htmlFor={`reject-${challan.id}`} className="block text-xs font-bold text-rose-700 dark:text-rose-300">
            Why is this delivery being rejected? *
          </label>
          <input
            id={`reject-${challan.id}`}
            type="text"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Wrong material, damaged lot, wrong site..."
            className="w-full h-10 px-3 rounded-xl border border-rose-500/40 bg-white dark:bg-slate-900 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setIsRejecting(false)} className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300">
              Back
            </button>
            <button type="button" onClick={handleReject} className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 active:scale-95">
              Confirm rejection
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#22365A]">
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => setIsRejecting(true)}
          className="px-4 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 border border-rose-500/40 hover:bg-rose-500/10"
        >
          Reject challan
        </button>
        <button
          type="button"
          onClick={handleReceive}
          disabled={isSaving}
          className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 shadow-md active:scale-95 flex items-center gap-1.5"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>Mark as received</span>
        </button>
      </div>
    </div>
  );
}

/** Challans dispatched to the user's sites that are waiting to be verified and received. */
export function ChallanReceiveView() {
  const { currentUser } = useAuth();
  const [activeChallanId, setActiveChallanId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const awaiting = useMemo(
    () =>
      dbStore
        .getChallans()
        .filter((challan) => challan.status === 'Dispatched' && isChallanVisibleToUser(challan, currentUser)),
    // `version` is bumped after a receipt so the list refreshes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentUser, version]
  );
  const activeChallan = awaiting.find((challan) => challan.id === activeChallanId);
  const canReceive = canReceiveAtSite(currentUser.role);

  return (
    <section aria-label="Challans awaiting receipt" className="space-y-3">
      <div className="flex items-center gap-2">
        <Truck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
        <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">Challans awaiting receipt at site</h2>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
          {awaiting.length}
        </span>
      </div>

      {activeChallan ? (
        <ReceivePanel
          challan={activeChallan}
          onCancel={() => setActiveChallanId(null)}
          onDone={() => {
            setActiveChallanId(null);
            setVersion((v) => v + 1);
          }}
        />
      ) : awaiting.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          No challans are waiting to be received.
        </p>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {awaiting.map((challan) => (
            <li key={challan.id} className="rounded-2xl border border-slate-200 dark:border-[#22365A] bg-white dark:bg-[#0F1D33] p-3.5 space-y-2 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-xs block">{challan.challan_number}</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                    {challan.po_number} • {challan.vendor_name}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                    {challan.site_to_name} • {challan.vehicle_number} • {formatDate(challan.date)}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 shrink-0">
                  In Transit
                </span>
              </div>
              <ul className="text-[11px] text-slate-700 dark:text-slate-300 space-y-0.5">
                {challan.lines.map((line) => (
                  <li key={line.id} className="flex justify-between gap-2">
                    <span className="truncate">{line.item_name}</span>
                    <span className="font-mono font-bold shrink-0">{line.qty_sent_site}</span>
                  </li>
                ))}
              </ul>
              {canReceive ? (
                <button
                  type="button"
                  onClick={() => setActiveChallanId(challan.id)}
                  className="w-full py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold active:scale-95"
                >
                  Verify &amp; receive
                </button>
              ) : (
                <p className="text-[11px] italic text-slate-400">Waiting for the Site Engineer to receive it.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
