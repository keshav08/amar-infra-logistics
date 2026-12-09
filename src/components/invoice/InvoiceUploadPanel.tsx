'use client';

import React, { useState } from 'react';
import { Invoice, InvoiceFile } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatDate, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { debitNoteAgainstBill, invoiceSettlement, poBalancePayable, poSettlementSummary } from '@/lib/finance';
import { duplicateInvoiceMessage, findDuplicateInvoice, loggedBills } from '@/lib/invoice-numbers';
import { invoiceQueueFor, type InvoiceQueueRow } from '@/lib/invoice-queue';
import { creditorOwnerOf } from '@/lib/invoice-queue-export';
import { InvoiceQueueTable } from './InvoiceQueueTable';
import { InvoiceDeliveriesPicker, deliveryValue } from './InvoiceDeliveriesPicker';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import { dateColumn, numberColumn, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import { SortableTh } from '@/components/common/SortControls';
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
import { sumMoney } from '@/lib/amounts';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';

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

  // The POs ready for an invoice, to pick from; a notification or the Payments screen can name one up front
  const queue = invoiceQueueFor(currentUser, dbStore.getUsers(), allPOs, {
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    returns: dbStore.getPurchaseReturns(),
  });
  const allVendors = dbStore.getVendors();
  const ownerOfQueueRow = (row: InvoiceQueueRow) => creditorOwnerOf(allVendors, row.po.vendor_id, row.po.vendor_name);
  const [selectedPOId, setSelectedPOId] = useState<string>(preselectedPOId || '');
  const activePO = allPOs.find((p) => p.id === selectedPOId);
  const activeChallans = allChallans.filter((c) => c.po_id === activePO?.id);
  // An invoice can be tied to one of the challans that has been received at site
  const receivedChallans = activeChallans.filter((c) => c.status !== 'Dispatched' && c.status !== 'Rejected');
  const [invoiceChallanId, setInvoiceChallanId] = useState('');
  // The PO's deliveries still waiting for an invoice: all ticked unless the person unticks some (see addInvoice)
  const waitingDeliveries = activePO ? dbStore.getDeliveriesAwaitingInvoice(activePO.id) : [];
  const grnsById = new Map(dbStore.getGRNs().map((g) => [g.id, g]));
  const [untickedDeliveries, setUntickedDeliveries] = useState<ReadonlySet<string>>(new Set());
  const tickedValue = (unticked: ReadonlySet<string>) =>
    sumMoney(waitingDeliveries.filter((d) => !unticked.has(d.id)).map(deliveryValue));
  const setUnticked = (unticked: ReadonlySet<string>) => {
    setUntickedDeliveries(unticked);
    // The amount follows the deliveries ticked; the person corrects it to the vendor's figure
    if (waitingDeliveries.length > 0) setInvoiceAmount(tickedValue(unticked));
  };
  const settlementSummary = activePO ? poSettlementSummary(activePO, dbStore.getInvoices(), allPayments) : null;

  // Form Fields
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => todayDateKey());
  // The bill normally covers what has been received and not invoiced yet
  const [invoiceAmount, setInvoiceAmount] = useState<number>(
    () => queue.find((r) => r.po.id === preselectedPOId)?.balanceToInvoice ?? 0
  );
  const [uploadedFiles, setUploadedFiles] = useState<{ name: string; url: string; size: number }[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successBanner, setSuccessBanner] = useState('');

  // The receipts a bill was matched to (see billDeliveriesWithInvoice)
  const grnIdsOfInvoice = (inv: Invoice) =>
    allPayments
      .filter((p) => p.po_id === inv.po_id && (p.invoice_number ?? p.bill_number) === inv.invoice_number)
      .flatMap((p) => p.grn_ids ?? [])
      .join(', ');
  // How the uploaded invoices can be sorted: by the invoice date (newest first) unless a header says otherwise
  const invoiceSortColumns: SortColumn<Invoice>[] = [
    textColumn('invoice', 'Invoice #', (inv) => inv.invoice_number),
    textColumn('po', 'PO #', (inv) => inv.po_number),
    textColumn('grn', 'GRN', (inv) => grnIdsOfInvoice(inv)),
    textColumn('vendor', 'Vendor', (inv) => inv.vendor_name),
    textColumn('site', 'Site', (inv) => inv.site_name),
    // The bill's date, then the moment it was logged, so the same day keeps the latest on top
    dateColumn('date', 'Date', (inv) => `${inv.date ?? ''} ${inv.created_at ?? ''}`),
    numberColumn('amount', 'Amount', (inv) => inv.amount),
    numberColumn('settled', 'Settled', (inv) => invoiceSettlement(inv, allPayments).settled),
    numberColumn('balance', 'Balance', (inv) => invoiceSettlement(inv, allPayments).balance),
    textColumn('status', 'Status', (inv) => invoiceSettlement(inv, allPayments).status),
  ];
  const invoiceSort = useListSort(invoiceSortColumns, 'date');
  const sortedInvoices = invoiceSort.apply(allInvoices);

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

  const handleSelectPO = (row: InvoiceQueueRow) => {
    setSelectedPOId(row.po.id);
    setInvoiceChallanId('');
    setUntickedDeliveries(new Set());
    setInvoiceAmount(row.balanceToInvoice);
    setErrorMsg('');
    setSuccessBanner('');
    requestAnimationFrame(() =>
      document.getElementById(isModal ? 'invoice-form-modal' : 'invoice-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    );
  };

  const handleRemoveFile = (index: number) => {
    setUploadedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessBanner('');

    if (!activePO) {
      setErrorMsg('Choose the PO this invoice is for from the list above. POs are listed once their goods are received at site.');
      return;
    }

    if (!invoiceNumber.trim()) {
      setErrorMsg('Please specify the vendor invoice number.');
      return;
    }

    // The same vendor's invoice number on any PO, this financial year
    const bill = { vendor_id: activePO.vendor_id, vendor_name: activePO.vendor_name, invoice_number: invoiceNumber, date: invoiceDate };
    const earlier = findDuplicateInvoice(bill, loggedBills(dbStore.getInvoices(), dbStore.getPayments('all')));
    if (earlier) {
      setErrorMsg(duplicateInvoiceMessage(bill, earlier));
      return;
    }

    const coveredDeliveries = waitingDeliveries.filter((d) => !untickedDeliveries.has(d.id));
    if (waitingDeliveries.length > 0 && coveredDeliveries.length === 0) {
      setErrorMsg('Tick the deliveries this invoice covers.');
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
          ...(waitingDeliveries.length > 0 ? { grn_ids: coveredDeliveries.flatMap((d) => d.grn_ids) } : {}),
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
      setUntickedDeliveries(new Set());
      setUploadedFiles([]);
      setSelectedPOId('');
      setInvoiceAmount(0);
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
      id={isModal ? undefined : 'invoice-upload'}
      className={
        isModal
          ? 'w-full max-w-5xl bg-surface border border-line rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8'
          : 'space-y-5'
      }
    >
      <div
        className={
          isModal
            ? 'space-y-4'
            : 'bg-surface border border-line rounded-2xl p-4 sm:p-6 shadow-sm text-slate-800 dark:text-slate-100 space-y-4'
        }
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-line">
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

        <InvoiceQueueTable rows={queue} selectedPOId={selectedPOId} onSelect={handleSelectPO} ownerOf={ownerOfQueueRow} />

        {/* 2-Column Layout: Left = Upload Form, Right = Bundled PO & Challan Documents */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Form Fields */}
          <form
            id={isModal ? 'invoice-form-modal' : 'invoice-form'}
            onSubmit={handleSubmit}
            className="lg:col-span-7 space-y-3.5 text-xs scroll-mt-24"
          >
            <div className="p-3.5 rounded-xl bg-surface-muted border border-line space-y-3">
              <span className="text-xs font-bold text-slate-500 block">
                1. Bill Details &amp; PO Reference
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1" id={`invoice-po-label${isModal ? '-modal' : ''}`}>
                    PO *
                  </span>
                  <output
                    aria-labelledby={`invoice-po-label${isModal ? '-modal' : ''}`}
                    data-testid="invoice-po"
                    data-po-id={activePO?.id ?? ''}
                    className={`w-full min-h-10 px-3 py-2 rounded-xl border font-bold flex items-center ${
                      activePO
                        ? 'border-teal-500/50 bg-teal-500/10 text-teal-800 dark:text-teal-200 font-mono'
                        : 'border-dashed border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-medium'
                    }`}
                  >
                    {activePO ? activePO.po_number : 'Choose a PO from the list above'}
                  </output>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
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
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Against challan (optional)
                </label>
                <select
                  value={invoiceChallanId}
                  onChange={(e) => {
                    const challanId = e.target.value;
                    setInvoiceChallanId(challanId);
                    // A bill for one challan covers that challan's deliveries; the whole PO, every one waiting
                    setUnticked(
                      new Set(
                        challanId
                          ? waitingDeliveries.filter((d) => !d.grn_ids.some((id) => grnsById.get(id)?.challan_id === challanId)).map((d) => d.id)
                          : []
                      )
                    );
                  }}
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

              {waitingDeliveries.length > 0 && (
                <InvoiceDeliveriesPicker
                  deliveries={waitingDeliveries}
                  grnsById={grnsById}
                  unticked={untickedDeliveries}
                  onToggle={(id) => {
                    const next = new Set(untickedDeliveries);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    setUnticked(next);
                  }}
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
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
                  <label htmlFor="invoice-date" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Date *
                  </label>
                  <DateField
                    id="invoice-date"
                    value={invoiceDate}
                    onChange={setInvoiceDate}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Amount (₹) *
                  </label>
                  <NumberField
                    decimals={2}
                    value={invoiceAmount}
                    onValueChange={(v) => setInvoiceAmount(v ?? 0)}
                    aria-label="Invoice amount in rupees"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-teal-600 dark:text-teal-400"
                    required
                  />
                </div>
              </div>
            </div>

            {/* Multi-File Upload Section */}
            <div className="p-3.5 rounded-xl bg-surface-muted border border-line space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 block">
                  2. Invoice Attachments (Multi-file Scan/PDF)
                </span>
                <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-1 shadow-sm">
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
                        <span className="text-xs text-slate-400">({Math.round(file.size / 1024)} KB)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openLightbox({ url: file.url, title: file.name })}
                          className="text-teal-600 dark:text-teal-400 hover:underline text-xs font-bold"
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
          <div className="lg:col-span-5 space-y-3 text-xs border-t lg:border-t-0 lg:border-l border-line pt-4 lg:pt-0 lg:pl-5">
            <span className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-teal-500" aria-hidden="true" />
              <span>Bundled Procurement Documents</span>
            </span>

            {/* PO Bundle Card */}
            {activePO && (
              <div className="p-3.5 rounded-xl bg-surface-muted border border-line space-y-2">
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
                    <span className="text-teal-600 dark:text-teal-400">{formatINR(poBalancePayable(activePO, allPayments))}</span>
                  </div>
                </div>
                {settlementSummary && (
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 text-xs tabular-nums">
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
              <span className="text-xs font-bold text-slate-500 flex items-center gap-1">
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
                        <span className="text-xs text-slate-400">{formatDate(c.date)}</span>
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
        <div className="bg-surface border border-line rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-2.5">
            <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
              Uploaded Vendor Invoices ({allInvoices.length})
            </span>
            <span className="text-xs font-mono text-teal-600 dark:text-teal-400 font-semibold">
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
                  <tr className="border-b border-line text-slate-500 dark:text-slate-400">
                    <SortableTh sort={invoiceSort} column="invoice" className="py-2 pr-3" />
                    <SortableTh sort={invoiceSort} column="po" className="py-2 px-3" />
                    <SortableTh sort={invoiceSort} column="grn" className="py-2 px-3" />
                    <SortableTh sort={invoiceSort} column="vendor" className="py-2 px-3" />
                    <SortableTh sort={invoiceSort} column="site" className="py-2 px-3" />
                    <SortableTh sort={invoiceSort} column="date" className="py-2 px-3" />
                    <SortableTh sort={invoiceSort} column="amount" className="py-2 px-3 text-right" />
                    <SortableTh sort={invoiceSort} column="settled" className="py-2 px-3 text-right" />
                    <SortableTh sort={invoiceSort} column="balance" className="py-2 px-3 text-right" />
                    <SortableTh sort={invoiceSort} column="status" className="py-2 px-3" />
                    <th className="py-2 pl-3 font-bold text-right">Attachments</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-line/50">
                  {sortedInvoices.map((inv) => {
                    const settlement = invoiceSettlement(inv, allPayments);
                    return (
                    <tr key={inv.id} className="hover:bg-slate-50/60 dark:hover:bg-elevated/40">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-900 dark:text-slate-100">
                        {inv.invoice_number}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-teal-600 dark:text-teal-400 font-semibold">
                        {inv.po_number}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                        {/* The receipts this bill was matched to (see billDeliveriesWithInvoice) */}
                        {grnIdsOfInvoice(inv) || '—'}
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
                        {(() => {
                          // Goods sent back count towards settling the bill: say how much of it they are
                          const returned = allPayments
                            .filter((p) => p.po_id === inv.po_id && (p.invoice_number ?? p.bill_number) === inv.invoice_number)
                            .reduce((sum, p) => sum + debitNoteAgainstBill(p), 0);
                          return returned > 0 ? (
                            <span className="block text-xs font-normal text-rose-600 dark:text-rose-400">incl. {formatINR(returned)} returned</span>
                          ) : null;
                        })()}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-bold tabular-nums ${settlement.balance > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                        {formatINR(settlement.balance)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-xs font-bold whitespace-nowrap ${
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

