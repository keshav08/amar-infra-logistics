'use client';

import React, { useEffect, useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { isChallanVisibleToUser, isPOVisibleToUser } from '@/lib/access-scope';
import { grnPhotosRequired, isRequiredGrnPhoto, missingRequiredGrnPhotos, receiptProofProblem } from '@/lib/grn-rules';
import { offlineSyncManager } from '@/lib/offline-sync';
import { compressAndWatermarkImage, formatDate, playChime, validateIndianVehicleNumber } from '@/lib/utils';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import type { AttachmentTimestamps, Challan, GRNAttachments, PurchaseOrder, ReceiptProof } from '@/types';
import { AlertTriangle, Camera, CheckCircle2, ClipboardCheck, FileText, Loader2, PackageCheck, Truck, X } from 'lucide-react';

const SLOT_KEYS: (keyof GRNAttachments)[] = [
  'site_slip',
  'bill',
  'vehicle_photo_front',
  'vehicle_photo_back',
  'weighbridge_parchi',
  'receipt_register',
];

/** Only the Site Engineer (and the Director) receive goods at site. */
/** For a diesel PO: the vehicle (gaadi) the diesel is for, so the site fills the right one. */
function DieselVehicleNote({ poId }: { poId?: string }) {
  const vehicle = poId ? dbStore.getPOs().find((p) => p.id === poId)?.vehicle_number : undefined;
  if (!vehicle) return null;
  return (
    <span className="text-xs text-slate-600 dark:text-slate-300 block">
      Diesel for vehicle <span className="font-mono font-bold">{vehicle}</span>
    </span>
  );
}

function canReceiveAtSite(role: string): boolean {
  return role === 'site_engineer' || role === 'director';
}

interface ReceivePanelProps {
  challan: Challan;
  onDone: () => void;
  onCancel: () => void;
}

/** The receipt photos (site slip, bill, vehicle, ...): state and upload handling shared by both kinds of receipt. */
function useReceiptPhotos(siteName: string) {
  const { t } = useLanguage();
  // The Director's setting: off makes the separate photos optional
  const photosRequired = grnPhotosRequired(dbStore.getAppSettings());
  const [attachments, setAttachments] = useState<GRNAttachments>({});
  const [timestamps, setTimestamps] = useState<AttachmentTimestamps>({});
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const slotLabels: Record<keyof GRNAttachments, string> = {
    site_slip: t('grn_slip'),
    bill: t('vendor_bill'),
    vehicle_photo_front: t('vehicle_photo_front'),
    vehicle_photo_back: t('vehicle_photo_back'),
    weighbridge_parchi: t('weighbridge_parchi'),
    receipt_register: t('receipt_register'),
  };
  const upload = async (slot: keyof GRNAttachments, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploadingSlot(slot);
      setPhotoError('');
      const compressed = await compressAndWatermarkImage(file, siteName || 'Amar Infra');
      // Stored as a file, with only its link on the GRN; offline it stays on the phone until it can be uploaded
      const photoUrl = await uploadDocumentToCloud(compressed, { fileName: `grn-${slot}-${Date.now()}.jpg`, folder: 'grn-evidence' });
      const stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });
      setAttachments((prev) => ({ ...prev, [slot]: photoUrl }));
      setTimestamps((prev) => ({ ...prev, [slot]: stamp }));
    } catch {
      setPhotoError('Failed to process the photo. Please try again.');
    } finally {
      setUploadingSlot(null);
    }
  };
  const remove = (slot: keyof GRNAttachments) => setAttachments((prev) => ({ ...prev, [slot]: undefined }));

  // Instead of the separate photos: one photo or PDF of all the documents, or no photo with the reason
  const [proof, setProof] = useState<ReceiptProof>('photos');
  const [documents, setDocuments] = useState<{ url: string; name: string; isPdf: boolean } | null>(null);
  const [noPhotoReason, setNoPhotoReason] = useState('');
  const uploadDocuments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isPdf = file.type === 'application/pdf';
    try {
      setUploadingSlot('documents');
      setPhotoError('');
      const dataUrl = isPdf
        ? await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = reject;
            reader.readAsDataURL(file);
          })
        : await compressAndWatermarkImage(file, siteName || 'Amar Infra');
      const url = await uploadDocumentToCloud(dataUrl, {
        fileName: `grn-documents-${Date.now()}.${isPdf ? 'pdf' : 'jpg'}`,
        folder: 'grn-evidence',
      });
      setDocuments({ url, name: file.name, isPdf });
    } catch {
      setPhotoError('Failed to read the file. Please try again.');
    } finally {
      setUploadingSlot(null);
    }
  };
  /** What stops the receipt being saved for want of its paperwork, or null. */
  const problem = () => receiptProofProblem({ proof, attachments, documentsFile: documents?.url, noPhotoReason, photosRequired });
  /** The paperwork to send with the receipt. */
  const proofInput = () => ({ proof, documentsFile: documents?.url, noPhotoReason });
  return {
    attachments,
    timestamps,
    photosRequired,
    uploadingSlot,
    photoError,
    slotLabels,
    upload,
    remove,
    proof,
    setProof,
    documents,
    setDocuments,
    uploadDocuments,
    noPhotoReason,
    setNoPhotoReason,
    problem,
    proofInput,
  };
}

const PROOF_OPTIONS: { value: ReceiptProof; label: string }[] = [
  { value: 'photos', label: 'Separate photos' },
  { value: 'one_file', label: 'One photo or PDF' },
  { value: 'none', label: 'No photo available' },
];

/** How the paperwork is recorded: the separate photos, one file of them all, or none with the reason. */
function ReceiptProofSection({ photos, showErrors, idPrefix }: { photos: ReturnType<typeof useReceiptPhotos>; showErrors: boolean; idPrefix: string }) {
  const isUploading = photos.uploadingSlot === 'documents';
  return (
    <div className="space-y-2">
      <fieldset>
        <legend className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
          Receipt documents {photos.photosRequired && <span className="text-amber-500">*</span>}
        </legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {PROOF_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={`px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer min-h-[40px] flex items-center gap-2 ${
                photos.proof === option.value
                  ? 'border-teal-500 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <input
                type="radio"
                name={`${idPrefix}-proof`}
                value={option.value}
                checked={photos.proof === option.value}
                onChange={() => photos.setProof(option.value)}
                className="accent-teal-600"
              />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>

      {photos.proof === 'photos' && <ReceiptPhotoSlots photos={photos} showErrors={showErrors} />}

      {photos.proof === 'one_file' && (
        <div
          className={`p-3 rounded-xl border bg-slate-50 dark:bg-slate-900 space-y-2 ${
            showErrors && !photos.documents ? 'border-rose-500' : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <p className="text-xs text-slate-600 dark:text-slate-300">
            One photo or PDF holding the challan or bill, the vehicle and any slip, in place of the separate photos.
          </p>
          {photos.documents ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <a href={photos.documents.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-semibold text-teal-700 dark:text-teal-300 min-w-0">
                <FileText className="w-4 h-4 shrink-0" />
                <span className="truncate">{photos.documents.name}</span>
              </a>
              <button
                type="button"
                aria-label="Remove the file"
                onClick={() => photos.setDocuments(null)}
                className="p-1 rounded text-rose-500 hover:bg-rose-500/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <label className="cursor-pointer block">
              <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 rounded-lg p-3 text-center flex flex-col items-center justify-center gap-1 text-xs text-slate-500 min-h-[80px]">
                {isUploading ? <Loader2 className="w-5 h-5 animate-spin text-teal-500" /> : <FileText className="w-5 h-5 text-teal-600" />}
                <span>{isUploading ? 'Uploading...' : 'Choose a photo or PDF'}</span>
              </div>
              <input type="file" accept="image/*,application/pdf" onChange={photos.uploadDocuments} className="hidden" />
            </label>
          )}
        </div>
      )}

      {photos.proof === 'none' && (
        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-no-photo-reason`} className="block text-xs font-bold text-slate-700 dark:text-slate-300">
            Why is there no photo? <span className="text-amber-500">*</span>
          </label>
          <input
            id={`${idPrefix}-no-photo-reason`}
            type="text"
            value={photos.noPhotoReason}
            onChange={(e) => photos.setNoPhotoReason(e.target.value)}
            placeholder="e.g. Driver had no bill copy; phone camera not working"
            className={`w-full h-10 px-3 rounded-xl border bg-white dark:bg-slate-900 text-xs ${
              showErrors && photos.problem() ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
            }`}
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Recorded with your name in the audit log, and shown to the Director before the payment is approved.
          </p>
        </div>
      )}

    </div>
  );
}

function ReceiptPhotoSlots({ photos, showErrors }: { photos: ReturnType<typeof useReceiptPhotos>; showErrors: boolean }) {
  const { t } = useLanguage();
  const missingKeys = showErrors && photos.photosRequired ? missingRequiredGrnPhotos(photos.attachments) : [];
  return (
    <div className="space-y-2">
      <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
        {t('attachments')}{' '}
        {photos.photosRequired ? <span className="text-amber-500">*</span> : <span className="font-normal text-slate-500 dark:text-slate-400">(optional)</span>}
      </span>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
        {SLOT_KEYS.map((slot) => {
          const fileData = photos.attachments[slot];
          const isUploading = photos.uploadingSlot === slot;
          return (
            <div
              key={slot}
              className={`p-2.5 rounded-xl border space-y-1.5 bg-slate-50 dark:bg-slate-900 ${
                missingKeys.includes(slot) ? 'border-rose-500' : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span className="leading-tight">
                  {photos.slotLabels[slot]} {photos.photosRequired && isRequiredGrnPhoto(slot) && <span className="text-amber-500">*</span>}
                </span>
                {fileData && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
              </div>
              {fileData ? (
                <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 h-20 sm:h-24 bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileData} alt={photos.slotLabels[slot]} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    aria-label={`Remove ${photos.slotLabels[slot]}`}
                    onClick={() => photos.remove(slot)}
                    className="absolute top-1 right-1 p-0.5 rounded bg-black/70 text-rose-400"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <label className="cursor-pointer block">
                  <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 rounded-lg p-3 text-center flex flex-col items-center justify-center gap-1 text-xs text-slate-500 min-h-[80px] sm:min-h-[96px]">
                    {isUploading ? <Loader2 className="w-5 h-5 animate-spin text-teal-500" /> : <Camera className="w-5 h-5 text-teal-600" />}
                    <span>{isUploading ? 'Compressing...' : 'Capture / Upload'}</span>
                  </div>
                  <input type="file" accept="image/*" onChange={(e) => photos.upload(slot, e)} className="hidden" />
                </label>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ReceivePanel({ challan, onDone, onCancel }: ReceivePanelProps) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const matrix = dbStore.getPODeliveryMatrix(challan.po_id);
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>(() =>
    Object.fromEntries(challan.lines.map((line) => [line.id, String(line.qty_sent_site)]))
  );
  const photos = useReceiptPhotos(challan.site_to_name);
  const { attachments, timestamps } = photos;
  const [remarks, setRemarks] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showPhotoErrors, setShowPhotoErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const handleReceive = () => {
    setErrorMsg('');
    const proofProblem = photos.problem();
    if (proofProblem) {
      setShowPhotoErrors(true);
      setErrorMsg(proofProblem);
      return;
    }

    setIsSaving(true);
    try {
      dbStore.receiveChallan(challan.id, {
        lines: challan.lines.map((line) => ({ line_id: line.id, qty_received: Number(qtyByLine[line.id]) })),
        attachments,
        attachment_timestamps: timestamps,
        ...photos.proofInput(),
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
    <div className="rounded-2xl border border-teal-500/40 bg-surface p-4 space-y-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            Verify &amp; receive {challan.challan_number}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {challan.po_number} • {challan.vendor_name} • Vehicle {challan.vehicle_number} • Sent {formatDate(challan.date)}
          </p>
          <DieselVehicleNote poId={challan.po_id} />
        </div>
        <button type="button" onClick={onCancel} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      {(errorMsg || photos.photoError) && (
        <div role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg || photos.photoError}</span>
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
              className="rounded-xl border border-line bg-slate-50/70 dark:bg-elevated/40 p-3 space-y-2.5"
            >
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{line.item_name}</p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Ordered</dt>
                  <dd className="font-mono text-xs font-semibold">{matrixLine ? `${matrixLine.ordered} ${matrixLine.unit}` : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Received so far</dt>
                  <dd className="font-mono text-xs font-semibold">{matrixLine ? matrixLine.received : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">On this challan</dt>
                  <dd className="font-mono text-xs font-bold">{line.qty_sent_site}</dd>
                </div>
              </dl>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={`received-${line.id}`} className="text-xs font-bold text-slate-700 dark:text-slate-300">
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
                    <span className={`block text-xs font-bold mt-0.5 ${difference < 0 ? 'text-amber-600' : 'text-rose-600'}`}>
                      {difference < 0 ? `Short by ${Math.abs(difference)}` : `Excess by ${difference}`}
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <ReceiptProofSection photos={photos} showErrors={showPhotoErrors} idPrefix={`challan-${challan.id}`} />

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

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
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


/**
 * Receiving material for a PO that has no challan: the Site Engineer enters what arrived against what is still
 * outstanding on each line, with the same photos as a challan receipt. A part delivery leaves the rest on the PO.
 */
function DirectReceivePanel({ po, onDone, onCancel }: { po: PurchaseOrder; onDone: () => void; onCancel: () => void }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const lines = dbStore.getDirectReceiptLines(po.id).filter((line) => line.toReceive > 0);
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((line) => [line.lineId, String(line.toReceive)]))
  );
  const [vehicle, setVehicle] = useState('');
  const photos = useReceiptPhotos(po.site_name);
  const [remarks, setRemarks] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showPhotoErrors, setShowPhotoErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const handleReceive = () => {
    setErrorMsg('');
    if (vehicle.trim() && !validateIndianVehicleNumber(vehicle)) {
      setErrorMsg('Enter a valid vehicle number (like CG-04-JB-8821), or leave it empty.');
      return;
    }
    const proofProblem = photos.problem();
    if (proofProblem) {
      setShowPhotoErrors(true);
      setErrorMsg(proofProblem);
      return;
    }
    setIsSaving(true);
    try {
      dbStore.receivePODirect(po.id, {
        lines: lines.map((line) => ({ line_id: line.lineId, qty_received: Number(qtyByLine[line.lineId]) })),
        attachments: photos.attachments,
        attachment_timestamps: photos.timestamps,
        ...photos.proofInput(),
        remarks: remarks.trim() || undefined,
        vehicleNumber: vehicle.trim() || undefined,
        receivedById: currentUser.id,
        receivedByName: currentUser.name,
        actorRole: currentUser.role,
      });
      if (!offlineSyncManager.isOnline()) offlineSyncManager.enqueue('CREATE_GRN', { po_id: po.id });
      playChime('success');
      showToast(`Material for ${po.po_number} received. GRN recorded.`, 'success');
      onDone();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not record the receipt.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-teal-500/40 bg-surface p-4 space-y-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            Receive {po.po_number}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {po.vendor_name} • {po.site_name} • No challan for this PO
          </p>
          <DieselVehicleNote poId={po.id} />
        </div>
        <button type="button" onClick={onCancel} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      {(errorMsg || photos.photoError) && (
        <div role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg || photos.photoError}</span>
        </div>
      )}

      <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2.5" aria-label="Quantity tally">
        {lines.map((line) => {
          const entered = Number(qtyByLine[line.lineId]);
          const isInvalid = !Number.isFinite(entered) || entered < 0;
          const stillToCome = line.toReceive - entered;
          return (
            <li key={line.lineId} className="rounded-xl border border-line bg-slate-50/70 dark:bg-elevated/40 p-3 space-y-2.5">
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{line.itemName}</p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Ordered</dt>
                  <dd className="font-mono text-xs font-semibold">{line.ordered} {line.unit}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Received so far</dt>
                  <dd className="font-mono text-xs font-semibold">{line.received}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Still to come</dt>
                  <dd className="font-mono text-xs font-bold">{line.toReceive}</dd>
                </div>
              </dl>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={`direct-received-${line.lineId}`} className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Arrived now
                </label>
                <div className="text-right">
                  <input
                    id={`direct-received-${line.lineId}`}
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    aria-label={`Received quantity for ${line.itemName}`}
                    value={qtyByLine[line.lineId]}
                    onChange={(e) => setQtyByLine((prev) => ({ ...prev, [line.lineId]: e.target.value }))}
                    className={`w-28 h-10 px-2 rounded-lg border text-right font-mono font-bold bg-white dark:bg-slate-900 ${
                      isInvalid ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {!isInvalid && stillToCome >= 0.001 && (
                    <span className="block text-xs font-bold mt-0.5 text-amber-600">{stillToCome} still to come later</span>
                  )}
                  {!isInvalid && stillToCome <= -0.001 && (
                    <span className="block text-xs font-bold mt-0.5 text-rose-600">Excess by {-stillToCome}</span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div>
        <label htmlFor={`direct-vehicle-${po.id}`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          Vehicle number (optional)
        </label>
        <input
          id={`direct-vehicle-${po.id}`}
          type="text"
          value={vehicle}
          onChange={(e) => setVehicle(e.target.value.toUpperCase())}
          placeholder="CG-04-JB-8821"
          className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
        />
      </div>

      <ReceiptProofSection photos={photos} showErrors={showPhotoErrors} idPrefix={`direct-${po.id}`} />

      <div>
        <label htmlFor={`direct-remarks-${po.id}`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          Receiving remarks (optional)
        </label>
        <input
          id={`direct-remarks-${po.id}`}
          type="text"
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          placeholder="Condition of material, shortage reason, gate notes"
          className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
        />
      </div>

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
          Cancel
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
/** Scrolls a PO or challan in the lists below into view and marks it, for a notification that named it. */
function useFocusedItem(focusId: string | null | undefined, onFocusHandled?: () => void): string | null {
  const [highlighted, setHighlighted] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId) return;
    let frame = 0;
    const t = setTimeout(() => {
      setHighlighted(focusId);
      // Scroll once the row has rendered, then let the parent clear the request
      frame = requestAnimationFrame(() => {
        document.getElementById(`receive-item-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        onFocusHandled?.();
      });
    }, 0);
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(frame);
    };
  }, [focusId, onFocusHandled]);
  return highlighted;
}

export function ChallanReceiveView({
  focusId,
  onFocusHandled,
}: {
  /** A PO (received without a challan) or a challan to bring into view, from a notification. */
  focusId?: string | null;
  onFocusHandled?: () => void;
} = {}) {
  const { currentUser } = useAuth();
  const [activeChallanId, setActiveChallanId] = useState<string | null>(null);
  const [, setVersion] = useState(0);
  const highlightedId = useFocusedItem(focusId, onFocusHandled);

  // Read on every render (not memoised): challans dispatched from another device arrive through the
  // Neon sync, and the page re-renders when the store changes, so they must show up here at once.
  const awaiting = dbStore
    .getChallans()
    .filter((challan) => challan.status === 'Dispatched' && isChallanVisibleToUser(challan, currentUser));
  const activeChallan = awaiting.find((challan) => challan.id === activeChallanId);
  const canReceive = canReceiveAtSite(currentUser.role);
  // POs with no challan: the material comes straight to site and is received against the PO
  const users = dbStore.getUsers();
  const awaitingDirect = dbStore.getPOsAwaitingDirectReceipt().filter((po) => isPOVisibleToUser(po, currentUser, users));
  const [activeDirectPOId, setActiveDirectPOId] = useState<string | null>(null);
  const activeDirectPO = awaitingDirect.find((po) => po.id === activeDirectPOId);

  return (
    <div className="space-y-5">
    {(awaitingDirect.length > 0 || activeDirectPO) && (
      <section aria-label="POs to receive at site" className="space-y-3">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">POs to receive at site (no challan)</h2>
          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
            {awaitingDirect.length}
          </span>
        </div>
        {activeDirectPO ? (
          <DirectReceivePanel
            po={activeDirectPO}
            onCancel={() => setActiveDirectPOId(null)}
            onDone={() => {
              setActiveDirectPOId(null);
              setVersion((v) => v + 1);
            }}
          />
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {awaitingDirect.map((po) => {
              const lines = dbStore.getDirectReceiptLines(po.id).filter((line) => line.toReceive > 0);
              return (
                <li
                  key={po.id}
                  id={`receive-item-${po.id}`}
                  aria-current={highlightedId === po.id ? 'true' : undefined}
                  className={`rounded-2xl border border-line bg-surface p-3.5 space-y-2 shadow-xs ${highlightedId === po.id ? 'outline outline-2 -outline-offset-2 outline-teal-500' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-xs block">{po.po_number}</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">{po.vendor_name}</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">{po.site_name}</span>
                      <DieselVehicleNote poId={po.id} />
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 shrink-0">
                      {po.status === 'Partially Received' ? 'Part received' : 'Ordered'}
                    </span>
                  </div>
                  <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
                    {lines.map((line) => (
                      <li key={line.lineId} className="flex justify-between gap-2">
                        <span className="truncate">{line.itemName}</span>
                        <span className="font-mono font-bold shrink-0">
                          {line.toReceive} {line.unit} to come
                        </span>
                      </li>
                    ))}
                  </ul>
                  {canReceive ? (
                    <button
                      type="button"
                      onClick={() => setActiveDirectPOId(po.id)}
                      className="w-full py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold active:scale-95"
                    >
                      Receive material
                    </button>
                  ) : (
                    <p className="text-xs italic text-slate-400">Waiting for the Site Engineer to receive it.</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    )}
    <section aria-label="Challans awaiting receipt" className="space-y-3">
      <div className="flex items-center gap-2">
        <Truck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
        <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">Challans awaiting receipt at site</h2>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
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
            <li
              key={challan.id}
              id={`receive-item-${challan.id}`}
              aria-current={highlightedId === challan.id ? 'true' : undefined}
              className={`rounded-2xl border border-line bg-surface p-3.5 space-y-2 shadow-xs ${highlightedId === challan.id ? 'outline outline-2 -outline-offset-2 outline-teal-500' : ''}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-xs block">{challan.challan_number}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">
                    {challan.po_number} • {challan.vendor_name}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">
                    {challan.site_to_name} • {challan.vehicle_number} • {formatDate(challan.date)}
                  </span>
                  <DieselVehicleNote poId={challan.po_id} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 shrink-0">
                  In Transit
                </span>
              </div>
              <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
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
                <p className="text-xs italic text-slate-400">Waiting for the Site Engineer to receive it.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
    </div>
  );
}
