'use client';

import React, { useEffect, useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { isChallanVisibleToUser, isPOVisibleToUser } from '@/lib/access-scope';
import { grnPhotosRequired, receiptProofProblem } from '@/lib/grn-rules';
import { MAX_RECEIPT_PAGES, imageSize, isTooBigToUpload, photosToPdf, type ReceiptPage } from '@/lib/receipt-pdf';
import { dateColumn, textColumn, useListSort, waitingColumn, type SortColumn } from '@/lib/list-sort';
import { SortMenu } from '@/components/common/SortControls';
import { StepDateField, useStepDate } from '@/components/common/StepDateField';
import { stepBeforeReceipt } from '@/lib/step-dates';
import { offlineSyncManager } from '@/lib/offline-sync';
import { compressAndWatermarkImage, formatDate, playChime, vehicleNumberProblem } from '@/lib/utils';
import { vehicleForReceipt } from '@/lib/fleet';
import { uploadDocumentToCloud, uploadProblem } from '@/lib/upload-helper';
import { MAX_UPLOAD_MB } from '@/lib/upload-limit';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { useLightbox } from '@/context/LightboxContext';
import type { Challan, PurchaseOrder, ReceiptProof, ShortReceiptChoice, UserProfile } from '@/types';
import { purchaseHeadReceivesOn, receivesAtSite } from '@/lib/transport-dept';
import { challanParties, challanPOText, groupChallans } from '@/lib/challan-group';
import { AlertTriangle, Camera, CheckCircle2, ClipboardCheck, FileText, Loader2, Maximize2, PackageCheck, Truck, X } from 'lucide-react';
import { NumberField } from '@/components/common/NumberField';
import { formatQty, parseNumberInput, receiptDifference } from '@/lib/amounts';
import { SHORT_CHOICE_HINT, SHORT_CHOICE_LABEL, STOCK_SHORT_CHOICE_HINT, shortBy, shortReceiptProblem, shortStatusText } from '@/lib/short-receipt';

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

/**
 * The Site Engineer, a Purchase Head (while the Director's switch is on) and the Director receive; at Transport Dept a
 * T.D account too (T.D case 4).
 */
function canReceiveAtSite(user: UserProfile, siteId: string): boolean {
  return receivesAtSite(user, siteId, dbStore.getSites(), purchaseHeadReceivesOn(dbStore.getAppSettings()));
}

interface ReceivePanelProps {
  challan: Challan;
  /** A merged challan's records, one per PO (client 15 Dec, item 1): received once, all lines in one form. */
  members?: Challan[];
  onDone: () => void;
  onCancel: () => void;
}

/**
 * The receipt's documents, shared by both kinds of receipt: one PDF, uploaded as it is or made on the phone from
 * photos of the challan or bill, the vehicle and any slip; or none, with the reason.
 */
function useReceiptDocuments(siteName: string) {
  // The Director's setting: off makes the PDF optional
  const documentsRequired = grnPhotosRequired(dbStore.getAppSettings());
  const [proof, setProof] = useState<ReceiptProof>('one_file');
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  const [pages, setPages] = useState<ReceiptPage[]>([]);
  const [busy, setBusy] = useState<'' | 'pdf' | 'photos'>('');
  const [photoError, setPhotoError] = useState('');
  const [noPhotoReason, setNoPhotoReason] = useState('');
  const hasDocuments = Boolean(pdf) || pages.length > 0;

  const uploadPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf') {
      setPhotoError('Choose a PDF file, or take photos instead.');
      return;
    }
    try {
      setBusy('pdf');
      setPhotoError('');
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      if (isTooBigToUpload(dataUrl)) {
        setPhotoError(`This PDF is larger than ${MAX_UPLOAD_MB} MB. Choose a smaller one, or take photos instead.`);
        return;
      }
      // Stored as a file, with only its link on the GRN; offline it stays on the phone until it can be uploaded
      const url = await uploadDocumentToCloud(dataUrl, { fileName: `grn-documents-${Date.now()}.pdf`, folder: 'grn-evidence' });
      setPdf({ url, name: file.name });
      setPages([]);
    } catch (err) {
      setPhotoError(uploadProblem(err, 'Failed to read the PDF. Please try again.'));
    } finally {
      setBusy('');
    }
  };

  const addPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    if (pages.length + files.length > MAX_RECEIPT_PAGES) {
      setPhotoError(`Up to ${MAX_RECEIPT_PAGES} photos go in one PDF.`);
      return;
    }
    try {
      setBusy('photos');
      setPhotoError('');
      const added: ReceiptPage[] = [];
      for (const file of files) {
        const dataUrl = await compressAndWatermarkImage(file, siteName || 'Amar Infra');
        added.push({ dataUrl, ...(await imageSize(dataUrl)) });
      }
      setPages((prev) => [...prev, ...added]);
      setPdf(null);
    } catch {
      setPhotoError('Failed to process the photo. Please try again.');
    } finally {
      setBusy('');
    }
  };
  const removePage = (index: number) => setPages((prev) => prev.filter((_, i) => i !== index));

  /** What stops the receipt being saved for want of its paperwork, or null. */
  const problem = () =>
    receiptProofProblem({
      proof,
      attachments: {},
      documentsFile: hasDocuments ? 'attached' : undefined,
      noPhotoReason,
      photosRequired: documentsRequired,
    });

  /** The paperwork to send with the receipt: photos are joined into one PDF and uploaded here. */
  const proofInput = async (): Promise<{ proof: ReceiptProof; documentsFile?: string; noPhotoReason?: string }> => {
    if (proof !== 'one_file') return { proof, noPhotoReason };
    if (pdf || pages.length === 0) return { proof, documentsFile: pdf?.url };
    const dataUrl = await photosToPdf(pages);
    if (isTooBigToUpload(dataUrl)) throw new Error(`These photos make a PDF larger than ${MAX_UPLOAD_MB} MB. Remove some and try again.`);
    const url = await uploadDocumentToCloud(dataUrl, { fileName: `grn-documents-${Date.now()}.pdf`, folder: 'grn-evidence' });
    // Kept as the uploaded PDF, so trying again does not upload it twice
    setPdf({ url, name: `${pages.length} ${pages.length === 1 ? 'photo' : 'photos'} as one PDF` });
    setPages([]);
    return { proof, documentsFile: url };
  };

  return {
    documentsRequired,
    proof,
    setProof,
    pdf,
    setPdf,
    pages,
    removePage,
    busy,
    photoError,
    uploadPdf,
    addPhotos,
    noPhotoReason,
    setNoPhotoReason,
    hasDocuments,
    problem,
    proofInput,
  };
}

const PROOF_OPTIONS: { value: ReceiptProof; label: string }[] = [
  { value: 'one_file', label: 'One PDF of the documents' },
  { value: 'none', label: 'No document available' },
];

/** How the paperwork is recorded: one PDF of the documents, or none with the reason. */
function ReceiptProofSection({ docs, showErrors, idPrefix }: { docs: ReturnType<typeof useReceiptDocuments>; showErrors: boolean; idPrefix: string }) {
  const missing = showErrors && docs.documentsRequired && !docs.hasDocuments;
  // Each photo opens full screen, with zoom, before the receipt is saved (client 11 Dec, item 4)
  const { openLightbox } = useLightbox();
  const preview = (i: number) =>
    openLightbox({ url: docs.pages[i].dataUrl, title: `Receipt photo ${i + 1} of ${docs.pages.length}`, subtitle: 'Check it reads clearly before you receive.' });
  return (
    <div className="space-y-2">
      <fieldset>
        <legend className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
          Receipt documents{' '}
          {docs.documentsRequired ? (
            <span className="text-amber-500">*</span>
          ) : (
            <span className="font-normal text-slate-500 dark:text-slate-400">(optional)</span>
          )}
        </legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {/* "No document available" only once the Director makes the document optional (QA 1112, C5) */}
          {PROOF_OPTIONS.filter((option) => option.value !== 'none' || !docs.documentsRequired).map((option) => (
            <label
              key={option.value}
              className={`px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer min-h-[40px] flex items-center gap-2 ${
                docs.proof === option.value
                  ? 'border-teal-500 bg-teal-500/10 text-teal-800 dark:text-teal-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <input
                type="radio"
                name={`${idPrefix}-proof`}
                value={option.value}
                checked={docs.proof === option.value}
                onChange={() => docs.setProof(option.value)}
                className="accent-teal-600"
              />
              {option.label}
            </label>
          ))}
        </div>
        {docs.documentsRequired && (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400" data-testid="receipt-document-required-note">
            The Director requires the receipt document, so goods cannot be received without one.
          </p>
        )}
      </fieldset>

      {docs.proof === 'one_file' && (
        <div
          data-testid="receipt-documents"
          className={`p-3 rounded-xl border bg-slate-50 dark:bg-slate-900 space-y-2 ${
            missing ? 'border-rose-500' : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <p className="text-xs text-slate-600 dark:text-slate-300">
            One PDF with the challan or bill, the vehicle and any slip. Upload a PDF, or take photos and they are joined
            into one PDF when you receive.
          </p>

          {docs.pdf ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <a href={docs.pdf.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-semibold text-teal-700 dark:text-teal-300 min-w-0">
                <FileText className="w-4 h-4 shrink-0" />
                <span className="truncate">{docs.pdf.name}</span>
              </a>
              <button
                type="button"
                aria-label="Remove the PDF"
                onClick={() => docs.setPdf(null)}
                className="p-1 rounded text-rose-500 hover:bg-rose-500/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <>
              {docs.pages.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {docs.pages.map((page, i) => (
                    <div key={i} className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 h-24 bg-black">
                      {/* The whole photo, not cropped; a tap opens it full screen */}
                      <button type="button" onClick={() => preview(i)} aria-label={`Preview photo ${i + 1} full screen`} className="block w-full h-full" data-testid="receipt-photo-preview">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={page.dataUrl} alt={`Page ${i + 1}`} className="w-full h-full object-contain" />
                      </button>
                      <span className="absolute bottom-0 left-0 px-1 text-xs font-bold bg-black/70 text-white pointer-events-none">{i + 1}</span>
                      <span className="absolute bottom-0 right-0 px-1 text-xs font-bold bg-black/70 text-white flex items-center gap-0.5 pointer-events-none">
                        <Maximize2 className="w-3 h-3" aria-hidden="true" />
                        Preview
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove page ${i + 1}`}
                        onClick={() => docs.removePage(i)}
                        className="absolute top-1 right-1 p-0.5 rounded bg-black/70 text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className="cursor-pointer block">
                  <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 rounded-lg p-3 text-center flex flex-col items-center justify-center gap-1 text-xs text-slate-500 min-h-[72px]">
                    {docs.busy === 'photos' ? <Loader2 className="w-5 h-5 animate-spin text-teal-500" /> : <Camera className="w-5 h-5 text-teal-600" />}
                    <span>{docs.busy === 'photos' ? 'Compressing...' : docs.pages.length > 0 ? 'Add more photos' : 'Take or choose photos'}</span>
                  </div>
                  <input type="file" accept="image/*" multiple onChange={docs.addPhotos} disabled={docs.busy !== ''} className="hidden" />
                </label>
                {docs.pages.length === 0 && (
                  <label className="cursor-pointer block">
                    <div className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 rounded-lg p-3 text-center flex flex-col items-center justify-center gap-1 text-xs text-slate-500 min-h-[72px]">
                      {docs.busy === 'pdf' ? <Loader2 className="w-5 h-5 animate-spin text-teal-500" /> : <FileText className="w-5 h-5 text-teal-600" />}
                      <span>{docs.busy === 'pdf' ? 'Uploading...' : 'Upload a PDF'}</span>
                    </div>
                    <input type="file" accept="application/pdf" onChange={docs.uploadPdf} disabled={docs.busy !== ''} className="hidden" />
                  </label>
                )}
              </div>
              {docs.pages.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {docs.pages.length} {docs.pages.length === 1 ? 'photo' : 'photos'}, joined into one PDF when you receive. Tap a photo to see it full screen.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {docs.proof === 'none' && (
        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-no-photo-reason`} className="block text-xs font-bold text-slate-700 dark:text-slate-300">
            Why is there no document? <span className="text-amber-500">*</span>
          </label>
          <input
            id={`${idPrefix}-no-photo-reason`}
            type="text"
            value={docs.noPhotoReason}
            onChange={(e) => docs.setNoPhotoReason(e.target.value)}
            placeholder="e.g. Driver had no bill copy; phone camera not working"
            className={`w-full h-10 px-3 rounded-xl border bg-white dark:bg-slate-900 text-xs ${
              showErrors && docs.problem() ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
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

/**
 * A line that arrived short asks whether the rest is still coming or will not come (client 11 Dec, item 10b). The
 * choice decides whether the line stays open, so it is never assumed.
 */
function ShortChoice({
  name,
  itemName,
  value,
  onChange,
  fromStock,
}: {
  name: string;
  itemName: string;
  value: ShortReceiptChoice | undefined;
  onChange: (choice: ShortReceiptChoice) => void;
  fromStock?: boolean;
}) {
  const hints = fromStock ? STOCK_SHORT_CHOICE_HINT : SHORT_CHOICE_HINT;
  return (
    <fieldset data-testid="short-choice" className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-2.5 pb-2 pt-1 space-y-1">
      <legend className="px-1 text-xs font-bold text-amber-700 dark:text-amber-300">Will the rest of {itemName} come?</legend>
      {(['more_to_come', 'will_not_come'] as const).map((choice) => (
        <label key={choice} className="flex items-start gap-2 py-1 text-xs cursor-pointer">
          <input
            type="radio"
            name={name}
            value={choice}
            checked={value === choice}
            onChange={() => onChange(choice)}
            className="mt-0.5 w-4 h-4 shrink-0 accent-teal-600"
          />
          <span>
            <span className="block font-bold text-slate-900 dark:text-slate-100">{SHORT_CHOICE_LABEL[choice]}</span>
            <span className="block text-slate-500 dark:text-slate-400">{hints[choice]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** The receiving remark: optional on a full receipt, compulsory once a line arrived short (client 11 Dec, item 10b). */
function ReceivingRemarks({ id, value, onChange, required }: { id: string; value: string; onChange: (value: string) => void; required: boolean }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
        {required ? 'Receiving remarks *' : 'Receiving remarks'}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-required={required}
        placeholder={required ? 'What arrived short, and why' : 'Condition of material, gate notes'}
        className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
      />
    </div>
  );
}

function ReceivePanel({ challan, members, onDone, onCancel }: ReceivePanelProps) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();

  const group = members && members.length > 1 ? members : [challan];
  const merged = group.length > 1;
  // Every line of the challan, with the PO it belongs to (a merged challan has several)
  const allLines = group.flatMap((c) => c.lines.map((line) => ({ line, of: c })));
  const matrices = new Map(group.map((c) => [c.id, dbStore.getPODeliveryMatrix(c.po_id)]));
  const matrixOf = (c: Challan) => matrices.get(c.id) ?? [];
  // Each box starts empty (client 11 Dec, item 5): the engineer types what arrived, 0 if none of a line came
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>(() => Object.fromEntries(allLines.map(({ line }) => [line.id, ''])));
  const [choiceByLine, setChoiceByLine] = useState<Record<string, ShortReceiptChoice>>({});
  const docs = useReceiptDocuments(challan.site_to_name);
  const [remarks, setRemarks] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showPhotoErrors, setShowPhotoErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const unitOf = (line: Challan['lines'][number], of: Challan = challan) =>
    line.unit ?? matrixOf(of).find((row) => row.lineId === line.po_line_id || row.itemName === line.item_name)?.unit;
  // A line short of what the challan sent, and the choice made for it
  const shortChecks = allLines.map(({ line, of }) => {
    const typed = parseNumberInput(qtyByLine[line.id]);
    const arrived = typed ?? 0;
    const short = typed === undefined || !Number.isFinite(arrived) || arrived < 0 ? 0 : shortBy(line.qty_sent_site, arrived);
    return { lineId: line.id, itemName: line.item_name, unit: unitOf(line, of), due: line.qty_sent_site, arrived, short, choice: short > 0 ? choiceByLine[line.id] : undefined };
  });
  const anyShort = shortChecks.some((check) => check.short > 0);
  const [rejectReason, setRejectReason] = useState('');
  // The Director entering an old purchase dates the receipt (QA 1112, K1)
  const receivedDate = useStepDate();

  const handleReceive = async () => {
    setErrorMsg('');
    const untyped = allLines.find(({ line }) => parseNumberInput(qtyByLine[line.id]) === undefined)?.line;
    if (untyped) {
      setErrorMsg(`${untyped.item_name}: enter what arrived (0 if none of it came).`);
      return;
    }
    const shortProblem = shortReceiptProblem(shortChecks, remarks);
    if (shortProblem) {
      setErrorMsg(shortProblem);
      return;
    }
    const proofProblem = docs.problem();
    if (proofProblem) {
      setShowPhotoErrors(true);
      setErrorMsg(proofProblem);
      return;
    }

    setIsSaving(true);
    try {
      const proofFields = await docs.proofInput();
      const receipt = {
        lines: shortChecks.map((check) => ({ line_id: check.lineId, qty_received: check.arrived, ...(check.choice ? { short_choice: check.choice } : {}) })),
        attachments: {},
        ...proofFields,
        remarks: remarks.trim() || undefined,
        receivedById: currentUser.id,
        receivedByName: currentUser.name,
        actorRole: currentUser.role,
        receivedDate: receivedDate.dateFor(),
      };
      if (merged && challan.challan_group_id) dbStore.receiveChallanGroup(challan.challan_group_id, receipt);
      else dbStore.receiveChallan(challan.id, receipt);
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
      const rejection = { reason: rejectReason, rejectedById: currentUser.id, rejectedByName: currentUser.name, actorRole: currentUser.role };
      if (merged && challan.challan_group_id) dbStore.rejectChallanGroup(challan.challan_group_id, rejection);
      else dbStore.rejectChallan(challan.id, rejection);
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
            {merged ? group.map((c) => c.po_number).join(', ') : challan.po_number} • {challanParties(group).join(', ')} • Sent {formatDate(challan.date)}
          </p>
          {/* Typed once, on the challan: the GRN is saved with it (Karan, 22 Dec) */}
          <p className="mt-1 text-xs font-bold text-slate-900 dark:text-slate-100" data-testid="receipt-vehicle">
            Vehicle number: <span className="font-mono">{challan.vehicle_number}</span>{' '}
            <span className="font-normal text-slate-500 dark:text-slate-400">(from the challan)</span>
          </p>
          {challan.taken_by_name && <p className="text-xs font-bold text-slate-900 dark:text-slate-100" data-testid="receipt-taken-by">Taken by: {challan.taken_by_name}</p>}
          <DieselVehicleNote poId={challan.po_id} />
        </div>
        <button type="button" onClick={onCancel} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>

      {(errorMsg || docs.photoError) && (
        <div role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg || docs.photoError}</span>
        </div>
      )}

      {/* Quantity tally: one card per line so it reads the same on a phone and on a desktop */}
      <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2.5" aria-label="Quantity tally">
        {allLines.map(({ line, of }) => {
          const matrixLine = matrixOf(of).find((row) => row.itemName === line.item_name || row.lineId === line.po_line_id);
          const typed = parseNumberInput(qtyByLine[line.id]);
          const entered = typed ?? 0;
          // Nothing typed yet: no shortfall is worked out until the engineer enters a figure
          const { short, excess } = typed === undefined ? { short: 0, excess: 0 } : receiptDifference(line.qty_sent_site, entered);
          const isInvalid = !Number.isFinite(entered) || entered < 0;
          const choice = choiceByLine[line.id];
          return (
            <li
              key={line.id}
              className="rounded-xl border border-line bg-slate-50/70 dark:bg-elevated/40 p-3 space-y-2.5"
            >
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                {line.item_name}
                {merged && <span className="ml-1.5 font-mono font-semibold text-amber-600 dark:text-amber-400">{of.po_number}</span>}
                {merged && challanParties(group).length > 1 && <span className="block font-semibold text-slate-500 dark:text-slate-400">{of.vendor_name}</span>}
              </p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Ordered</dt>
                  <dd className="font-mono text-xs font-semibold">{matrixLine ? `${formatQty(matrixLine.ordered)} ${matrixLine.unit}` : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Received so far</dt>
                  <dd className="font-mono text-xs font-semibold">{matrixLine ? formatQty(matrixLine.received) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">On this challan</dt>
                  <dd className="font-mono text-xs font-bold">{formatQty(line.qty_sent_site)}</dd>
                </div>
              </dl>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={`received-${line.id}`} className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Received now
                </label>
                <div className="text-right">
                  <NumberField
                    id={`received-${line.id}`}
                    decimals={3}
                    aria-label={`Received quantity for ${line.item_name}`}
                    placeholder="Enter qty"
                    value={parseNumberInput(qtyByLine[line.id])}
                    onValueChange={(v) => setQtyByLine((prev) => ({ ...prev, [line.id]: v === undefined ? '' : String(v) }))}
                    className={`w-28 h-10 px-2 rounded-lg border text-right font-mono font-bold bg-white dark:bg-slate-900 ${
                      isInvalid ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {!isInvalid && (short > 0 || excess > 0) && (
                    <span className={`block text-xs font-bold mt-0.5 ${short > 0 ? 'text-amber-600' : 'text-rose-600'}`}>
                      {short > 0 ? shortStatusText(short, choice) : `Excess by ${formatQty(excess)}`}
                    </span>
                  )}
                </div>
              </div>
              {!isInvalid && short > 0 && (
                <ShortChoice
                  name={`short-${line.id}`}
                  itemName={line.item_name}
                  value={choice}
                  onChange={(next) => setChoiceByLine((prev) => ({ ...prev, [line.id]: next }))}
                  fromStock={challan.stock_issue}
                />
              )}
            </li>
          );
        })}
      </ul>

      {receivedDate.show && (
        <StepDateField
          id={`received-date-challan-${challan.id}`}
          label="Received date"
          value={receivedDate.date}
          onChange={receivedDate.setDate}
          before={stepBeforeReceipt(dbStore.getPOs().find((p) => p.id === challan.po_id), challan)}
          className="sm:w-64"
        />
      )}
      <ReceiptProofSection docs={docs} showErrors={showPhotoErrors} idPrefix={`challan-${challan.id}`} />

      <ReceivingRemarks id={`challan-remarks-${challan.id}`} value={remarks} onChange={setRemarks} required={anyShort} />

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
          disabled={isSaving || docs.busy !== ''}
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
 * outstanding on each line, with the same documents as a challan receipt. A part delivery leaves the rest on the PO.
 */
function DirectReceivePanel({ po, onDone, onCancel }: { po: PurchaseOrder; onDone: () => void; onCancel: () => void }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const lines = dbStore.getDirectReceiptLines(po.id).filter((line) => line.toReceive > 0);
  // Each box starts empty (client 11 Dec, item 5): the engineer types what arrived; a line left empty did not come
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((line) => [line.lineId, ''])));
  // The vehicle already on the PO's challan, or the one its diesel is for, comes by itself (Karan, 22 Dec)
  const [vehicle, setVehicle] = useState(() => vehicleForReceipt(po, dbStore.getChallans()));
  // The Director entering an old purchase dates the receipt (QA 1112, K1)
  const receivedDate = useStepDate();
  const docs = useReceiptDocuments(po.site_name);
  const [choiceByLine, setChoiceByLine] = useState<Record<string, ShortReceiptChoice>>({});
  const [remarks, setRemarks] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showPhotoErrors, setShowPhotoErrors] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // A line with something on this delivery, short of what is still to come; a line left at 0 stays open as before
  const shortChecks = lines.map((line) => {
    const arrived = parseNumberInput(qtyByLine[line.lineId]) ?? 0;
    const short = Number.isFinite(arrived) && arrived > 0 ? shortBy(line.toReceive, arrived) : 0;
    return { lineId: line.lineId, itemName: line.itemName, unit: line.unit, due: line.toReceive, arrived, short, choice: short > 0 ? choiceByLine[line.lineId] : undefined };
  });
  const anyShort = shortChecks.some((check) => check.short > 0);
  // Refusing the delivery, as on a challan (client 11 Dec, item 8)
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const handleReject = () => {
    setErrorMsg('');
    try {
      dbStore.rejectDirectDelivery(po.id, {
        reason: rejectReason,
        vehicleNumber: vehicle,
        rejectedById: currentUser.id,
        rejectedByName: currentUser.name,
        actorRole: currentUser.role,
      });
      playChime('reject');
      showToast(`Delivery for ${po.po_number} rejected. Nothing was received; the quantity is still open.`, 'warning');
      onDone();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reject the delivery.');
    }
  };

  const handleReceive = async () => {
    setErrorMsg('');
    if (!lines.some((line) => (parseNumberInput(qtyByLine[line.lineId]) ?? 0) > 0)) {
      setErrorMsg('Enter the quantity that arrived.');
      return;
    }
    const shortProblem = shortReceiptProblem(shortChecks, remarks);
    if (shortProblem) {
      setErrorMsg(shortProblem);
      return;
    }
    const vehicleProblem = vehicleNumberProblem(vehicle);
    if (vehicleProblem) {
      setErrorMsg(vehicleProblem);
      return;
    }
    const proofProblem = docs.problem();
    if (proofProblem) {
      setShowPhotoErrors(true);
      setErrorMsg(proofProblem);
      return;
    }
    setIsSaving(true);
    try {
      const proofFields = await docs.proofInput();
      dbStore.receivePODirect(po.id, {
        lines: shortChecks.map((check) => ({ line_id: check.lineId, qty_received: check.arrived, ...(check.choice ? { short_choice: check.choice } : {}) })),
        attachments: {},
        ...proofFields,
        remarks: remarks.trim() || undefined,
        vehicleNumber: vehicle,
        receivedById: currentUser.id,
        receivedByName: currentUser.name,
        actorRole: currentUser.role,
        receivedDate: receivedDate.dateFor(),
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
            Verify &amp; receive {po.po_number}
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

      {(errorMsg || docs.photoError) && (
        <div role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg || docs.photoError}</span>
        </div>
      )}

      <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2.5" aria-label="Quantity tally">
        {lines.map((line) => {
          const typed = parseNumberInput(qtyByLine[line.lineId]);
          const entered = typed ?? 0;
          const isInvalid = !Number.isFinite(entered) || entered < 0;
          // Nothing typed yet: no shortfall is worked out until the engineer enters a figure
          const { short, excess } = typed === undefined ? { short: 0, excess: 0 } : receiptDifference(line.toReceive, entered);
          const choice = choiceByLine[line.lineId];
          return (
            <li key={line.lineId} className="rounded-xl border border-line bg-slate-50/70 dark:bg-elevated/40 p-3 space-y-2.5">
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">{line.itemName}</p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Ordered</dt>
                  <dd className="font-mono text-xs font-semibold">{formatQty(line.ordered)} {line.unit}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Received so far</dt>
                  <dd className="font-mono text-xs font-semibold">{formatQty(line.received)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Still to come</dt>
                  <dd className="font-mono text-xs font-bold">{formatQty(line.toReceive)}</dd>
                </div>
              </dl>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={`direct-received-${line.lineId}`} className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Arrived now
                </label>
                <div className="text-right">
                  <NumberField
                    id={`direct-received-${line.lineId}`}
                    decimals={3}
                    aria-label={`Received quantity for ${line.itemName}`}
                    placeholder="Enter qty"
                    value={parseNumberInput(qtyByLine[line.lineId])}
                    onValueChange={(v) => setQtyByLine((prev) => ({ ...prev, [line.lineId]: v === undefined ? '' : String(v) }))}
                    className={`w-28 h-10 px-2 rounded-lg border text-right font-mono font-bold bg-white dark:bg-slate-900 ${
                      isInvalid ? 'border-rose-500' : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {!isInvalid && short > 0 && (
                    <span className="block text-xs font-bold mt-0.5 text-amber-600">
                      {entered > 0 ? shortStatusText(short, choice) : `${formatQty(short)} still to come later`}
                    </span>
                  )}
                  {!isInvalid && excess > 0 && (
                    <span className="block text-xs font-bold mt-0.5 text-rose-600">Excess by {formatQty(excess)}</span>
                  )}
                </div>
              </div>
              {!isInvalid && entered > 0 && short > 0 && (
                <ShortChoice
                  name={`direct-short-${line.lineId}`}
                  itemName={line.itemName}
                  value={choice}
                  onChange={(next) => setChoiceByLine((prev) => ({ ...prev, [line.lineId]: next }))}
                />
              )}
            </li>
          );
        })}
      </ul>

      <div>
        <label htmlFor={`direct-vehicle-${po.id}`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          Vehicle number *
        </label>
        <input
          id={`direct-vehicle-${po.id}`}
          type="text"
          value={vehicle}
          onChange={(e) => setVehicle(e.target.value.toUpperCase())}
          placeholder="e.g. CG07LY4441 or Auto - 1234"
          className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
        />
      </div>

      {receivedDate.show && (
        <StepDateField
          id={`received-date-direct-${po.id}`}
          label="Received date"
          value={receivedDate.date}
          onChange={receivedDate.setDate}
          before={stepBeforeReceipt(po)}
          className="sm:w-64"
        />
      )}
      <ReceiptProofSection docs={docs} showErrors={showPhotoErrors} idPrefix={`direct-${po.id}`} />

      <ReceivingRemarks id={`direct-remarks-${po.id}`} value={remarks} onChange={setRemarks} required={anyShort} />

      {isRejecting && (
        <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/5 space-y-2">
          <label htmlFor={`reject-direct-${po.id}`} className="block text-xs font-bold text-rose-700 dark:text-rose-300">
            Why is this delivery being rejected? *
          </label>
          <input
            id={`reject-direct-${po.id}`}
            type="text"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Wrong material, damaged lot, wrong site..."
            className="w-full h-10 px-3 rounded-xl border border-rose-500/40 bg-white dark:bg-slate-900 text-xs"
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">Nothing is received: the whole quantity stays open on the PO, and the purchase person is told.</p>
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
          Reject delivery
        </button>
        <button
          type="button"
          onClick={handleReceive}
          disabled={isSaving || docs.busy !== ''}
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

/** POs to receive without a challan: newest first by the day the PO was raised. */
const DIRECT_PO_SORT_COLUMNS: SortColumn<PurchaseOrder>[] = [
  dateColumn('date', 'Date', (po) => po.created_at),
  textColumn('po', 'PO number', (po) => po.po_number),
  textColumn('vendor', 'Vendor', (po) => po.vendor_name),
  textColumn('site', 'Site', (po) => po.site_name),
  waitingColumn((po) => po.created_at),
];

/** Challans on their way to site: newest first by the challan's date. */
const CHALLAN_SORT_COLUMNS: SortColumn<Challan>[] = [
  dateColumn('date', 'Date', (c) => `${c.date || c.challan_date || ''} ${c.created_at ?? ''}`),
  textColumn('challan', 'Challan number', (c) => c.challan_number),
  textColumn('po', 'PO number', (c) => c.po_number),
  textColumn('vendor', 'Vendor', (c) => c.vendor_name),
  textColumn('site', 'Site', (c) => c.site_to_name),
  waitingColumn((c) => `${c.date || c.challan_date || ''} ${c.created_at ?? ''}`),
];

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
  const directSort = useListSort(DIRECT_PO_SORT_COLUMNS, 'date');
  const challanSort = useListSort(CHALLAN_SORT_COLUMNS, 'date');

  // Read on every render (not memoised): challans dispatched from another device arrive through the
  // Neon sync, and the page re-renders when the store changes, so they must show up here at once.
  const awaiting = challanSort.apply(
    dbStore.getChallans().filter((challan) => challan.status === 'Dispatched' && isChallanVisibleToUser(challan, currentUser))
  );
  // A merged challan (client 15 Dec, item 1) shows once, its first PO's record standing for all
  const awaitingGroups = groupChallans(awaiting);
  const activeGroup = awaitingGroups.find((g) => g.lead.id === activeChallanId);
  const activeChallan = activeGroup?.lead;
  const canReceiveAt = (siteId: string) => canReceiveAtSite(currentUser, siteId);
  // POs with no challan: the material comes straight to site and is received against the PO
  const users = dbStore.getUsers();
  const awaitingDirect = directSort.apply(dbStore.getPOsAwaitingDirectReceipt().filter((po) => isPOVisibleToUser(po, currentUser, users)));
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
          <>
          {awaitingDirect.length > 1 && <SortMenu sort={directSort} />}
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
                      {(() => {
                        // The last delivery the site refused (client 11 Dec, item 8)
                        const last = po.delivery_rejections?.[po.delivery_rejections.length - 1];
                        return last ? (
                          <span className="text-xs text-rose-600 dark:text-rose-400 block" data-testid={`delivery-rejected-${po.id}`}>
                            Delivery rejected {formatDate(last.rejected_at)}: {last.reason}
                          </span>
                        ) : null;
                      })()}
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
                  {canReceiveAt(po.site_id) ? (
                    <button
                      type="button"
                      onClick={() => setActiveDirectPOId(po.id)}
                      className="w-full py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold active:scale-95"
                    >
                      Verify &amp; receive
                    </button>
                  ) : (
                    <p className="text-xs italic text-slate-400">Waiting for the Site Engineer to receive it.</p>
                  )}
                </li>
              );
            })}
          </ul>
          </>
        )}
      </section>
    )}
    <section aria-label="Challans awaiting receipt" className="space-y-3">
      <div className="flex items-center gap-2">
        <Truck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
        <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">Challans awaiting receipt at site</h2>
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
          {awaitingGroups.length}
        </span>
      </div>

      {activeChallan ? (
        <ReceivePanel
          challan={activeChallan}
          members={activeGroup?.members}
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
        <>
        {awaiting.length > 1 && <SortMenu sort={challanSort} />}
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {awaitingGroups.map(({ lead: challan, members }) => (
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
                    {challanPOText(challan)} • {challanParties(members).join(', ')}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">
                    {challan.site_to_name} • {challan.vehicle_number}{challan.taken_by_name ? ` • ${challan.taken_by_name}` : ''} • {formatDate(challan.date)}
                  </span>
                  <DieselVehicleNote poId={challan.po_id} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 shrink-0">
                  In Transit
                </span>
              </div>
              <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
                {members.flatMap((c) => c.lines).map((line) => (
                  <li key={line.id} className="flex justify-between gap-2">
                    <span className="truncate">{line.item_name}</span>
                    <span className="font-mono font-bold shrink-0">{formatQty(line.qty_sent_site)}</span>
                  </li>
                ))}
              </ul>
              {canReceiveAt(challan.site_to_id) ? (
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
        </>
      )}
    </section>
    </div>
  );
}
