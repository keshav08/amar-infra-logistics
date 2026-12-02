'use client';

import React, { useState } from 'react';
import { InvoiceFile } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatDate, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { invoiceSettlement, poSettlementSummary } from '@/lib/finance';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import {
  FileUp,
  X,
  ArrowLeft,
  FileSpreadsheet,
  Truck,
  AlertTriangle,
  Upload,
  Paperclip,
  ArrowRight,
  Layers,
  CheckCircle2,
  Eye,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface InvoiceUploadPanelProps {
  mode?: 'modal' | 'tab';
  isOpen?: boolean;
  onClose?: () => void;
  onSuccess?: () => void;
  preselectedPOId?: string;
  selectedSiteId?: string;
}

export function InvoiceUploadPanel({
  mode = 'modal',
  isOpen = true,
  onClose,
  onSuccess,
  preselectedPOId,
  selectedSiteId,
}: InvoiceUploadPanelProps) {
  const { currentUser } = useAuth();
  const { openLightbox } = useLightbox();

  const isModal = mode === 'modal';

  // Dismiss on Escape and Browser Back when displayed as modal
  useModalDismiss({
    isOpen: isModal && isOpen,
    onDismiss: () => onClose?.(),
    modalId: 'invoice-upload-modal',
    priority: 10,
  });

  const allPOs = dbStore
    .getPOs(selectedSiteId)
    // Invoices are logged once goods have been received at site (after the GRN)
    .filter((p) => p.status === 'Partially Received' || p.status === 'Received');
  const allChallans = dbStore.getChallans();
  const allInvoices = dbStore.getInvoices(selectedSiteId);
  const allPayments = dbStore.getPayments();

  const [selectedPOId, setSelectedPOId] = useState<string>(preselectedPOId || (allPOs[0]?.id || ''));
  const activePO = allPOs.find((p) => p.id === selectedPOId) || allPOs[0];
  const activeChallans = allChallans.filter((c) => c.po_id === activePO?.id);
  // An invoice can be tied to one of the challans that has been received at site
  const receivedChallans = activeChallans.filter((c) => c.status !== 'Dispatched' && c.status !== 'Rejected');
  const [invoiceChallanId, setInvoiceChallanId] = useState('');
  const settlementSummary = activePO ? poSettlementSummary(activePO, dbStore.getInvoices(), allPayments) : null;

  // Form Fields
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => todayDateKey());
  const [invoiceAmount, setInvoiceAmount] = useState<number>(activePO ? activePO.balance_payable : 0);
  const [uploadedFiles, setUploadedFiles] = useState<{ name: string; url: string; size: number }[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successBanner, setSuccessBanner] = useState('');

  if (isModal && !isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    setIsUploadingFile(true);
    try {
      const filesArr = Array.from(e.target.files);
      for (const file of filesArr) {
        let dataUrl: string;
        if (file.type.startsWith('image/')) {
          dataUrl = await compressAndWatermarkImage(
            file,
            activePO?.site_name || 'Amar Infra',
            invoiceNumber || 'TAX-INV'
          );
        } else {
          dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (evt) => resolve((evt.target?.result as string) || '');
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
        }
        const cloudUrl = await uploadDocumentToCloud(dataUrl, {
          fileName: file.name,
          folder: 'vendor-invoices',
        });
        setUploadedFiles((prev) => [
          ...prev,
          { name: file.name, url: cloudUrl, size: file.size },
        ]);
      }
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleRemoveFile = (index: number) => {
    setUploadedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessBanner('');

    if (!activePO) {
      setErrorMsg('Please select a Purchase Order whose goods have been received at site. Invoices are logged after the GRN.');
      return;
    }

    if (!invoiceNumber.trim()) {
      setErrorMsg('Please specify the vendor invoice number.');
      return;
    }

    const existingDuplicate = dbStore
      .getInvoices()
      .some(
        (inv) =>
          inv.po_id === activePO.id &&
          inv.invoice_number.trim().toLowerCase() === invoiceNumber.trim().toLowerCase()
      );
    if (existingDuplicate) {
      setErrorMsg(`Invoice "${invoiceNumber.trim()}" is already logged against PO ${activePO.po_number}.`);
      return;
    }

    if (uploadedFiles.length === 0) {
      setErrorMsg('Please attach at least one invoice document/scan.');
      return;
    }

    setIsSubmitting(true);
    try {
      const filesPayload: InvoiceFile[] = uploadedFiles.map((f, idx) => ({
        id: `invf-${new Date().getTime()}-${idx}`,
        invoice_id: '',
        file_url: f.url,
        file_name: f.name,
        file_size: f.size,
        uploaded_at: new Date().toISOString(),
      }));

      dbStore.addInvoice(
        {
          invoice_number: invoiceNumber.trim(),
          po_id: activePO.id,
          po_number: activePO.po_number,
          challan_id: invoiceChallanId || undefined,
          site_id: activePO.site_id,
          site_name: activePO.site_name,
          vendor_id: activePO.vendor_id,
          vendor_name: activePO.vendor_name,
          date: invoiceDate,
          amount: invoiceAmount,
          status: 'Payment Ready',
          files: filesPayload,
          uploaded_by_id: currentUser.id,
          uploaded_by_name: currentUser.name,
        },
        currentUser.name,
        currentUser.role
      );

      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
      } catch {}

      setIsSubmitting(false);
      setInvoiceNumber('');
      setInvoiceChallanId('');
      setUploadedFiles([]);
      setSuccessBanner(`Invoice ${invoiceNumber.trim()} uploaded and moved to Payment-Ready.`);
      onSuccess?.();
      if (isModal) {
        onClose?.();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record vendor invoice.');
      setIsSubmitting(false);
    }
  };

  const panelContent = (
    <div
      className={
        isModal
          ? 'w-full max-w-5xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8'
          : 'space-y-5'
      }
    >
      <div
        className={
          isModal
            ? 'space-y-4'
            : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl p-4 sm:p-6 shadow-sm text-slate-800 dark:text-slate-100 space-y-4'
        }
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#22365A]">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <FileUp className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="font-bold text-base flex items-center gap-2 flex-wrap">
                <span>Vendor Invoice Upload</span>
                <span className="text-xs px-2 py-0.5 rounded bg-teal-500/20 text-teal-700 dark:text-teal-300 font-mono">
                  Moves to Payment-Ready
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Bundled 3-way view: Invoice + PO + Challan Kata documents together
              </p>
            </div>
          </div>

          {isModal && onClose && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                aria-label="Close invoice upload modal"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Close (Esc)"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Workflow Stepper */}
        <div>
          <WorkflowStepper currentStep="invoice" />
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successBanner && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{successBanner}</span>
          </div>
        )}

        {/* 2-Column Layout: Left = Upload Form, Right = Bundled PO & Challan Documents */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Form Fields */}
          <form onSubmit={handleSubmit} className="lg:col-span-7 space-y-3.5 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] space-y-3">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
                1. Bill Details &amp; PO Reference
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Target PO Reference *
                  </label>
                  <select
                    value={selectedPOId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedPOId(nextId);
                      const nextPO = allPOs.find((p) => p.id === nextId);
                      setInvoiceChallanId('');
                      if (nextPO) setInvoiceAmount(nextPO.balance_payable);
                    }}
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
                    Vendor / Party Name
                  </label>
                  <input
                    type="text"
                    value={activePO?.vendor_name || ''}
                    disabled
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 text-slate-500 font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Against challan (optional)
                </label>
                <select
                  value={invoiceChallanId}
                  onChange={(e) => setInvoiceChallanId(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                >
                  <option value="">Whole PO</option>
                  {receivedChallans.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.challan_number} • {c.vehicle_number} • {c.lines.map((l) => `${l.item_name} ${l.qty_received_site ?? l.qty_sent_site}`).join(', ')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Number *
                  </label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="e.g. JSPL/RAI/2026/0942"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Date *
                  </label>
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Amount (₹) *
                  </label>
                  <input
                    type="number"
                    value={invoiceAmount}
                    onChange={(e) => setInvoiceAmount(parseFloat(e.target.value) || 0)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-teal-600 dark:text-teal-400"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Multi-File Upload Section */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
                  2. Invoice Attachments (Multi-file Scan/PDF)
                </span>
                <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold text-[10px] flex items-center gap-1 shadow-sm">
                  <Upload className="w-3 h-3" aria-hidden="true" />
                  <span>Attach Scan</span>
                  <input type="file" multiple accept="image/*,application/pdf" onChange={handleFileUpload} className="hidden" />
                </label>
              </div>

              {uploadedFiles.length === 0 ? (
                <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-4 text-center text-slate-400 text-xs">
                  {isUploadingFile
                    ? 'Uploading invoice scan to cloud storage...'
                    : 'No files attached yet. Click "Attach Scan" to upload invoice documents.'}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {uploadedFiles.map((file, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 pr-2">
                        <Paperclip className="w-3.5 h-3.5 text-teal-500 shrink-0" aria-hidden="true" />
                        <span className="font-medium truncate">{file.name}</span>
                        <span className="text-[10px] text-slate-400">({Math.round(file.size / 1024)} KB)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openLightbox({ url: file.url, title: file.name })}
                          className="text-teal-600 dark:text-teal-400 hover:underline text-[10px] font-bold"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${file.name}`}
                          onClick={() => handleRemoveFile(idx)}
                          className="text-slate-400 hover:text-rose-500"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              {isModal && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 shadow-md transition-all active:scale-95 flex items-center gap-1.5"
              >
                <span>Upload &amp; Move to Payment-Ready</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </form>

          {/* Right Column: Bundled Side-by-Side View (PO + Challan / Kata proofs) */}
          <div className="lg:col-span-5 space-y-3 text-xs border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#22365A] pt-4 lg:pt-0 lg:pl-5">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-teal-500" aria-hidden="true" />
              <span>Bundled Procurement Documents</span>
            </span>

            {/* PO Bundle Card */}
            {activePO && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] space-y-2">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <FileSpreadsheet className="w-4 h-4 text-blue-500" aria-hidden="true" />
                    <span className="font-bold text-slate-900 dark:text-slate-100">{activePO.po_number}</span>
                  </div>
                  <span className="font-mono font-bold text-xs text-blue-600 dark:text-blue-400 tabular-nums">
                    {formatINR(activePO.grand_total)}
                  </span>
                </div>
                <div className="space-y-1 text-slate-600 dark:text-slate-300">
                  <div className="flex justify-between">
                    <span>Vendor:</span>
                    <span className="font-semibold">{activePO.vendor_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Site:</span>
                    <span>{activePO.site_name}</span>
                  </div>
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400 tabular-nums">
                    <span>Advance Adjusted:</span>
                    <span>-{formatINR(activePO.advance_amount_paid)}</span>
                  </div>
                  <div className="flex justify-between font-bold border-t border-slate-200 dark:border-slate-800 pt-1 text-slate-900 dark:text-slate-100 tabular-nums">
                    <span>Net Balance Payable:</span>
                    <span className="text-teal-600 dark:text-teal-400">{formatINR(activePO.balance_payable)}</span>
                  </div>
                </div>
                {settlementSummary && (
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] tabular-nums">
                    <dt className="text-slate-500">Invoiced so far</dt>
                    <dd className="text-right font-semibold">{formatINR(settlementSummary.invoiced)}</dd>
                    <dt className="text-slate-500">Settled</dt>
                    <dd className="text-right font-semibold text-emerald-600 dark:text-emerald-400">{formatINR(settlementSummary.settled)}</dd>
                    <dt className="text-slate-500">Owed on invoices</dt>
                    <dd className="text-right font-semibold text-amber-600 dark:text-amber-400">{formatINR(settlementSummary.invoiceBalance)}</dd>
                    <dt className="text-slate-500">Yet to invoice</dt>
                    <dd className="text-right font-semibold">{formatINR(settlementSummary.yetToInvoice)}</dd>
                  </dl>
                )}
              </div>
            )}

            {/* Challans & Kata Delivery Bundle */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Truck className="w-3.5 h-3.5 text-teal-500" aria-hidden="true" />
                <span>Challans Delivered ({activeChallans.length})</span>
              </span>

              {activeChallans.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-slate-400 text-xs">
                  {activePO?.challan_required === false
                    ? 'Challan not required for this PO (Direct Invoice).'
                    : 'No delivery challans recorded yet for this PO.'}
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {activeChallans.map((c) => (
                    <div
                      key={c.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-teal-600 dark:text-teal-400 font-mono text-xs">
                          {c.challan_number}
                        </span>
                        <span className="text-[10px] text-slate-400">{formatDate(c.date)}</span>
                      </div>
                      <div className="flex justify-between text-slate-500 dark:text-slate-400">
                        <span>Vehicle: <strong className="text-slate-800 dark:text-slate-200">{c.vehicle_number}</strong></span>
                        <span>Actual: <strong className="text-slate-800 dark:text-slate-200">{c.actual_qty} MT</strong></span>
                      </div>

                      {/* Photo Thumbnails */}
                      <div className="flex items-center gap-1.5 pt-1">
                        {Object.entries(c.attachments).map(([k, url]) => {
                          if (!url) return null;
                          return (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={k}
                              src={url}
                              alt={k}
                              onClick={() => openLightbox({ url, title: `${c.challan_number} - ${k}` })}
                              className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 cursor-pointer hover:scale-110 transition-transform"
                              title={k}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Uploaded Invoices Log (in Tab Mode) */}
      {!isModal && (
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#22365A] pb-2.5">
            <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
              Uploaded Vendor Invoices ({allInvoices.length})
            </span>
            <span className="text-[11px] font-mono text-teal-600 dark:text-teal-400 font-semibold">
              3-Way Payment Ready Ledger
            </span>
          </div>

          {allInvoices.length === 0 ? (
            <p className="py-6 text-center text-slate-500 dark:text-slate-400">
              No vendor invoices uploaded yet. Use the form above to attach and log an invoice.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#22365A] text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-bold">Invoice #</th>
                    <th className="py-2 px-3 font-bold">PO #</th>
                    <th className="py-2 px-3 font-bold">Vendor</th>
                    <th className="py-2 px-3 font-bold">Site</th>
                    <th className="py-2 px-3 font-bold">Date</th>
                    <th className="py-2 px-3 font-bold text-right">Amount</th>
                    <th className="py-2 px-3 font-bold text-right">Settled</th>
                    <th className="py-2 px-3 font-bold text-right">Balance</th>
                    <th className="py-2 px-3 font-bold">Status</th>
                    <th className="py-2 pl-3 font-bold text-right">Attachments</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/50">
                  {allInvoices.map((inv) => {
                    const settlement = invoiceSettlement(inv, allPayments);
                    return (
                    <tr key={inv.id} className="hover:bg-slate-50/60 dark:hover:bg-[#162744]/40">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-900 dark:text-slate-100">
                        {inv.invoice_number}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-teal-600 dark:text-teal-400 font-semibold">
                        {inv.po_number}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                        {inv.vendor_name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                        {inv.site_name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                        {formatDate(inv.date)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatINR(inv.amount)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatINR(settlement.settled)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-bold tabular-nums ${settlement.balance > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                        {formatINR(settlement.balance)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${
                            settlement.status === 'Paid'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                              : settlement.status === 'Partially Paid'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
                          }`}
                        >
                          {settlement.status}
                        </span>
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        {inv.files && inv.files.length > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              openLightbox({
                                url: inv.files[0].file_url,
                                title: `${inv.invoice_number} (${inv.vendor_name})`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 font-semibold"
                          >
                            <Eye className="w-3 h-3" aria-hidden="true" />
                            <span>View ({inv.files.length})</span>
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
        {panelContent}
      </div>
    );
  }

  return panelContent;
}

