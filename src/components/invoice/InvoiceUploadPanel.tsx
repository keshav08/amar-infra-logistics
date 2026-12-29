'use client';

import { viewerFiles } from '@/lib/document-kind';
import { NO_COMPANY, NO_COMPANY_LABEL, billingCompanies, companyOfPO } from '@/lib/billing-company';
import { isViewOnly } from '@/lib/view-only';
import { placeNameOf, poPlaceName } from '@/lib/store-places';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import React, { useState } from 'react';
import { Invoice, InvoiceDifferenceReason, InvoiceFile, InvoicingClosure, PaymentRecord } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { useLightbox } from '@/context/LightboxContext';
import { useDiscardGuard, useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatDate, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { debitNoteAgainstBill, invoiceSettlement, poBalancePayable, poSettlementSummary, vendorOwesBackOnPO } from '@/lib/finance';
import { duplicateInvoiceMessage, findDuplicateInvoice, loggedBills } from '@/lib/invoice-numbers';
import { invoiceQueueFor, type InvoiceQueueRow } from '@/lib/invoice-queue';
import { creditorOwnerLookup } from '@/lib/invoice-queue-export';
import { InvoiceQueueTable } from './InvoiceQueueTable';
import { ListFilterBar, filterFieldClass, useListFilter } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { indexBy } from '@/lib/index-by';
import { poMaterials } from '@/lib/purchase-trail';
import { BillGroupForm } from './BillGroupForm';
import { InvoiceDeliveriesPicker, deliveryValue } from './InvoiceDeliveriesPicker';
import { uploadDocumentToCloud, uploadProblem } from '@/lib/upload-helper';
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
import { subtractMoney, sumMoney } from '@/lib/amounts';
import {
  CLOSING_REASONS,
  INVOICE_DIFFERENCE_REASONS,
  differenceNeedsDirector,
  differenceNeedsReason,
  differenceText,
  invoiceDifference,
  invoiceDifferenceProblem,
} from '@/lib/invoice-difference';
import { THREE_WAY_MATCH_TOLERANCE_PCT } from '@/lib/match-tolerance';
import { billAdvance, billNetPayable } from '@/lib/invoice-advance';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { CreditNoteModal } from '@/components/payment/CreditNoteModal';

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
  // The person who buys only diesel sees no challan or GRN here either (Karan, 25 Dec)
  const noChallan = buysOnlyDiesel(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const { isDateInRange, presetLabel } = usePeriodFilter();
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
    // Invoices are logged once goods have been received at site (after the GRN); a diesel PO has none, so once issued
    .filter((p) => dbStore.isDirectBill(p) || p.status === 'Partially Received' || p.status === 'Received');
  const allChallans = dbStore.getChallans();
  const allInvoices = dbStore.getInvoices(selectedSiteId);
  const allPayments = dbStore.getPayments();

  // The POs ready for an invoice, to pick from; a notification or the Payments screen can name one up front
  const queue = invoiceQueueFor(currentUser, dbStore.getUsers(), allPOs, {
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    returns: dbStore.getPurchaseReturns(),
    challans: allChallans,
  });
  const allVendors = dbStore.getVendors();
  const ownerOfParty = creditorOwnerLookup(allVendors);
  const ownerOfQueueRow = (row: InvoiceQueueRow) => ownerOfParty(row.po.vendor_id, row.po.vendor_name);
  const [selectedPOId, setSelectedPOId] = useState<string>(preselectedPOId || '');
  const [openBillGroups, setOpenBillGroups] = useState<ReadonlySet<string>>(new Set());
  const activePO = allPOs.find((p) => p.id === selectedPOId);
  const directBill = Boolean(activePO && dbStore.isDirectBill(activePO));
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
  // The PO amount follows the deliveries ticked; the invoice amount is the vendor's figure, typed in
  const setUnticked = (unticked: ReadonlySet<string>) => setUntickedDeliveries(unticked);
  const settlementSummary = activePO ? poSettlementSummary(activePO, dbStore.getInvoices(), allPayments) : null;

  // The PO amount the invoice is checked against (Changes.pdf 5.2): what the deliveries ticked were worth as received
  // and kept, after returns; with no delivery waiting, what is left to invoice on the PO
  const tickedDeliveries = waitingDeliveries.filter((d) => !untickedDeliveries.has(d.id));
  const poAmount = waitingDeliveries.length > 0 ? tickedValue(untickedDeliveries) : (queue.find((r) => r.po.id === activePO?.id)?.balanceToInvoice ?? 0);
  // Goods sent back from those deliveries: the invoice may still bill them, and then their debit notes come off it
  const returnedOnTicked = sumMoney(tickedDeliveries.map((d) => d.debit_note_adjusted));
  const [billsReturnedGoods, setBillsReturnedGoods] = useState(false);
  const returnedInInvoice = billsReturnedGoods ? returnedOnTicked : 0;
  const [differenceReason, setDifferenceReason] = useState<InvoiceDifferenceReason | ''>('');
  const [differenceNote, setDifferenceNote] = useState('');

  // Form Fields
  const [invoiceNumber, setInvoiceNumber] = useState('');
  // A vendor's credit note uploaded against a logged bill (client 11 Dec, item 11)
  const [creditNoteFor, setCreditNoteFor] = useState<PaymentRecord | null>(null);
  const mayUploadCreditNote = currentUser.role === 'director' || currentUser.role === 'purchase_head' || currentUser.role === 'purchaser';
  const billRowOf = (inv: { po_id: string; invoice_number: string }) =>
    allPayments.find((p) => p.po_id === inv.po_id && !p.chain_deleted && (p.bill_amount ?? 0) > 0 && (p.invoice_number ?? p.bill_number) === inv.invoice_number);
  const [invoiceDate, setInvoiceDate] = useState(() => todayDateKey());
  // The vendor's figure, typed from the bill: the box starts empty (client 11 Dec, item 5), and the PO amount beside
  // it says what the deliveries ticked were worth
  const [invoiceAmount, setInvoiceAmount] = useState<number | undefined>(undefined);
  const amountEntered = invoiceAmount !== undefined && invoiceAmount > 0;
  const [uploadedFiles, setUploadedFiles] = useState<{ name: string; url: string; size: number }[]>([]);

  // A part-billed PO can be closed for invoicing when the vendor will not bill the rest (Changes.pdf 5.4)
  const activeQueueRow = queue.find((r) => r.po.id === activePO?.id);
  const [closeReason, setCloseReason] = useState<InvoicingClosure['reason'] | ''>('');
  const [closeNote, setCloseNote] = useState('');
  const handleClosePO = () => {
    if (!activePO) return;
    setErrorMsg('');
    setSuccessBanner('');
    try {
      if (!closeReason) throw new Error('Pick the reason the rest will not be billed.');
      const closure = dbStore.closePOInvoicing(activePO.id, { reason: closeReason, note: closeNote }, currentUser);
      setSuccessBanner(`${activePO.po_number} closed for invoicing: ${formatINR(closure.amount)} will not be billed.`);
      setSelectedPOId('');
      setCloseReason('');
      setCloseNote('');
      onSuccess?.();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not close the PO for invoicing.');
    }
  };

  // No difference, and no reason asked, until an amount is typed
  const difference = amountEntered ? invoiceDifference({ poAmount, amount: invoiceAmount, returnedInInvoice }) : 0;
  const needsReason = Boolean(activePO) && amountEntered && differenceNeedsReason(difference);
  const needsDirector = Boolean(activePO) && amountEntered && differenceNeedsDirector({ poAmount, difference });
  // The advance on this bill, and what is left to pay once it comes off (client 11 Dec, item 1)
  const advanceHere = activePO
    ? billAdvance(tickedDeliveries, dbStore.getAdvancesForPO(activePO.id), {
        partBill: differenceReason === 'part_bill',
        billedValue: subtractMoney(invoiceAmount ?? 0, returnedInInvoice),
      })
    : null;
  const netHere = amountEntered && advanceHere ? billNetPayable({ amount: invoiceAmount, advance: advanceHere.advance, returnedInInvoice }) : null;

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successBanner, setSuccessBanner] = useState('');
  // Escape, Back, the X and Cancel ask before throwing away a typed invoice (client 15 Dec, item 5)
  // One invoice for several POs (client 15 Dec, item 2): its own form, in place of the one-PO form
  const [severalPOs, setSeveralPOs] = useState(false);
  const [groupTyped, setGroupTyped] = useState(false);
  const typedSomething = Boolean(
    (severalPOs && groupTyped) ||
    invoiceNumber.trim() || invoiceAmount !== undefined || uploadedFiles.length > 0 || differenceNote.trim() || closeNote.trim()
  );
  const askThenClose = useDiscardGuard(['invoice-upload-modal', 'invoice-modal'], isModal && typedSomething ? 'Discard this invoice?' : null);
  const requestClose = () => askThenClose(() => onClose?.());

  // The receipts a bill was matched to (see billDeliveriesWithInvoice)
  // The payment rows by bill number, so a row of the log does not search every payment
  const paymentsByBill = indexBy(allPayments, (p) => p.invoice_number ?? p.bill_number);
  const settlementOf = (inv: Invoice) => invoiceSettlement(inv, paymentsByBill.get(inv.invoice_number) ?? []);
  const grnIdsOfInvoice = (inv: Invoice) =>
    (paymentsByBill.get(inv.invoice_number) ?? [])
      .filter((p) => p.po_id === inv.po_id)
      .flatMap((p) => p.grn_ids ?? [])
      .join(', ');
  // How the uploaded invoices can be sorted: by the invoice date (newest first) unless a header says otherwise
  const invoiceSortColumns: SortColumn<Invoice>[] = [
    textColumn('invoice', 'Invoice #', (inv) => inv.invoice_number),
    textColumn('po', 'PO #', (inv) => inv.po_number),
    textColumn('grn', 'GRN', (inv) => grnIdsOfInvoice(inv)),
    textColumn('vendor', 'Vendor', (inv) => inv.vendor_name),
    textColumn('site', 'Site', (inv) => siteShown(inv)),
    // The bill's date, then the moment it was logged, so the same day keeps the latest on top
    dateColumn('date', 'Date', (inv) => `${inv.date ?? ''} ${inv.created_at ?? ''}`),
    numberColumn('amount', 'Amount', (inv) => inv.amount),
    numberColumn('settled', 'Settled', (inv) => settlementOf(inv).settled),
    numberColumn('balance', 'Balance', (inv) => settlementOf(inv).balance),
    textColumn('status', 'Status', (inv) => settlementOf(inv).status),
  ];
  // A store purchase's bill shows at its store, not at Head Office (Karan, 28 Dec)
  const siteShown = (inv: Pick<Invoice, 'po_id' | 'site_name'>) => placeNameOf(inv, poById);
  // The company each bill is made to, from its PO (Sunny, 23 Dec: sort the invoices by it); away until a PO names one
  const companies = billingCompanies(dbStore.getAppSettings());
  const poById = new Map(dbStore.getPOs().map((p) => [p.id, p]));
  const companyOfInvoice = (inv: Pick<Invoice, 'po_id'>) => companyOfPO(poById.get(inv.po_id), companies);
  const companiesBilled = [...new Set(allInvoices.flatMap((inv) => companyOfInvoice(inv) ?? []))].sort((a, b) => a.localeCompare(b));
  const byCompany = companiesBilled.length > 0;
  const [logCompany, setLogCompany] = useState('all');
  if (byCompany) invoiceSortColumns.push(textColumn('company', 'Billed to', (inv) => companyOfInvoice(inv) ?? ''));
  const invoiceSort = useListSort(invoiceSortColumns, 'date');
  // The log follows the header's period, by the invoice's own date (QA 1112, K2)
  const invoicesInPeriod = allInvoices.filter((inv) => isDateInRange(inv.date || inv.created_at));
  const logFilter = useListFilter(invoicesInPeriod, (inv) => {
    const po = poById.get(inv.po_id);
    return {
      owner: ownerOfParty(inv.vendor_id, inv.vendor_name),
      party: inv.vendor_name,
      site: siteShown(inv),
      materials: po ? poMaterials(po) : [],
      status: settlementOf(inv).status,
      text: [inv.invoice_number, inv.po_number, inv.vendor_name, siteShown(inv), grnIdsOfInvoice(inv)],
    };
  });
  // One vendor bill for several POs is shown whole when any of its POs matches, so its total stays the bill's
  const matchedGroups = new Set(logFilter.rows.flatMap((inv) => inv.bill_group_id ?? []));
  const matched = new Set(logFilter.rows.map((inv) => inv.id));
  const sortedInvoices = invoiceSort
    .apply(invoicesInPeriod)
    .filter((inv) => matched.has(inv.id) || (inv.bill_group_id !== undefined && matchedGroups.has(inv.bill_group_id)))
    .filter((inv) => !byCompany || logCompany === 'all' || (companyOfInvoice(inv) ?? NO_COMPANY) === logCompany);
  // Goods returned after a PO's bills were paid: its newest invoice says what the vendor owes back (Changes.pdf 3.2)
  const allReturns = dbStore.getPurchaseReturns();
  const newestInvoiceOfPO = new Map<string, string>();
  for (const inv of [...allInvoices].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))) {
    if (!newestInvoiceOfPO.has(inv.po_id)) newestInvoiceOfPO.set(inv.po_id, inv.id);
  }
  // The log lists one vendor bill for several POs once (Karan, 16 Dec): its members keep their sort position
  const invoiceLogRows: ({ kind: 'one'; inv: Invoice } | { kind: 'group'; id: string; members: Invoice[] })[] = [];
  const seenGroups = new Set<string>();
  for (const inv of sortedInvoices) {
    if (!inv.bill_group_id) {
      invoiceLogRows.push({ kind: 'one', inv });
      continue;
    }
    if (seenGroups.has(inv.bill_group_id)) continue;
    seenGroups.add(inv.bill_group_id);
    const members = sortedInvoices.filter((i) => i.bill_group_id === inv.bill_group_id);
    invoiceLogRows.push(members.length > 1 ? { kind: 'group', id: inv.bill_group_id, members } : { kind: 'one', inv });
  }

  const pagedLog = usePagedRows(invoiceLogRows, `${logFilter.key} ${logCompany} ${invoiceSort.key} ${invoiceSort.direction}`);

  if (isModal && !isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    setIsUploadingFile(true);
    setErrorMsg('');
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
    } catch (err) {
      setErrorMsg(uploadProblem(err, 'Could not read the file. Please try again.'));
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleSelectPO = (row: InvoiceQueueRow) => {
    setSelectedPOId(row.po.id);
    setInvoiceChallanId('');
    setUntickedDeliveries(new Set());
    setInvoiceAmount(undefined);
    setBillsReturnedGoods(false);
    setDifferenceReason('');
    setDifferenceNote('');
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
      setErrorMsg('Choose the PO this invoice is for from the list above. POs are listed once their goods are received at site, diesel POs once issued.');
      return;
    }

    if (!invoiceNumber.trim()) {
      setErrorMsg('Please specify the vendor invoice number.');
      return;
    }

    if (!amountEntered) {
      setErrorMsg("Enter the invoice amount, as on the vendor's bill.");
      document.getElementById(`invoice-amount${isModal ? '-modal' : ''}`)?.focus();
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

    const differenceProblem = invoiceDifferenceProblem({ difference, reason: differenceReason, note: differenceNote });
    if (differenceProblem) {
      setErrorMsg(differenceProblem);
      document.getElementById(`invoice-difference-reason${isModal ? '-modal' : ''}`)?.focus();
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
          amount: invoiceAmount!,
          // Against the PO amount, with the reason for any difference (Changes.pdf 5.2)
          po_amount: poAmount,
          ...(returnedInInvoice > 0 ? { returned_in_invoice: returnedInInvoice } : {}),
          difference,
          ...(needsReason && differenceReason ? { difference_reason: differenceReason } : {}),
          ...(needsReason && differenceNote.trim() ? { difference_note: differenceNote.trim() } : {}),
          status: 'Payment Ready',
          ...(waitingDeliveries.length > 0 && !directBill ? { grn_ids: coveredDeliveries.flatMap((d) => d.grn_ids) } : {}),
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
      setInvoiceAmount(undefined);
      setBillsReturnedGoods(false);
      setDifferenceReason('');
      setDifferenceNote('');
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

  // One logged invoice as a row of the log (a bill of several POs shows its members when opened)
  const renderInvoiceRow = (inv: Invoice, member = false) => {
                    const settlement = settlementOf(inv);
                    return (
                    <tr key={inv.id} className={`hover:bg-slate-50/60 dark:hover:bg-elevated/40 ${member ? 'bg-slate-50/60 dark:bg-slate-900/40' : ''}`} data-testid={member ? `invoice-group-member-${inv.id}` : undefined}>
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-900 dark:text-slate-100">
                        {inv.invoice_number}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-teal-600 dark:text-teal-400 font-semibold">
                        {inv.po_number}
                      </td>
                      {/* The receipts this bill was matched to (see billDeliveriesWithInvoice) */}
                      {!noChallan && <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">{grnIdsOfInvoice(inv) || '—'}</td>}
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                        {inv.vendor_name}
                      </td>
                      {byCompany && <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">{companyOfInvoice(inv) ?? NO_COMPANY_LABEL}</td>}
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                        {siteShown(inv)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                        {formatDate(inv.date)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatINR(inv.amount)}
                        {differenceText(inv) && (
                          <span className="block text-xs font-normal text-slate-500 dark:text-slate-400 max-w-56 ml-auto" data-testid={`invoice-difference-${inv.id}`}>
                            {differenceText(inv)}
                          </span>
                        )}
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
                        {(() => {
                          // The vendor's credit notes on this bill (item 11)
                          const credited = allPayments
                            .filter((p) => p.po_id === inv.po_id && (p.invoice_number ?? p.bill_number) === inv.invoice_number)
                            .reduce((sum, p) => sum + (p.credit_note_adjusted ?? 0), 0);
                          return credited !== 0 ? (
                            <span className="block text-xs font-normal text-rose-600 dark:text-rose-400" data-testid={`invoice-credit-note-${inv.id}`}>
                              incl. {formatINR(credited)} credit note
                            </span>
                          ) : null;
                        })()}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-bold tabular-nums ${settlement.balance > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                        {formatINR(settlement.balance)}
                        {(() => {
                          if (newestInvoiceOfPO.get(inv.po_id) !== inv.id) return null;
                          const owed = vendorOwesBackOnPO(inv.po_id, allReturns, allPayments);
                          return owed.amount > 0 ? (
                            <span className="block text-xs font-semibold text-emerald-700 dark:text-emerald-400" data-testid={`invoice-owed-back-${inv.id}`}>
                              Vendor owes back {formatINR(owed.amount)}
                              {owed.debitNotes.length ? ` (${owed.debitNotes.join(', ')})` : ''}
                            </span>
                          ) : null;
                        })()}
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
                                files: viewerFiles(inv.files),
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
                        {mayUploadCreditNote && billRowOf(inv) && (
                          <button
                            type="button"
                            onClick={() => setCreditNoteFor(billRowOf(inv) ?? null)}
                            data-testid={`invoice-upload-credit-note-${inv.id}`}
                            className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-line text-teal-700 dark:text-teal-300 font-semibold whitespace-nowrap"
                          >
                            Upload credit note
                          </button>
                        )}
                        <div className="mt-1 flex justify-end">
                          <DeleteEntryButton kind="invoice" record={inv as unknown as { id: string } & Record<string, unknown>} />
                        </div>
                      </td>
                    </tr>
                    );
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
                {noChallan ? 'The invoice beside its PO' : 'Bundled 3-way view: Invoice + PO + Challan Kata documents together'}
              </p>
            </div>
          </div>

          {isModal && onClose && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={requestClose}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
              <button
                type="button"
                aria-label="Close invoice upload modal"
                onClick={requestClose}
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

        <InvoiceQueueTable rows={queue} selectedPOId={selectedPOId} onSelect={handleSelectPO} ownerOf={ownerOfQueueRow} companyOf={(row) => companyOfPO(row.po, companies)} />

        {!severalPOs && !isViewOnly(currentUser) && (
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="invoice-several-pos"
              onClick={() => {
                setSeveralPOs(true);
                setSelectedPOId('');
                setErrorMsg('');
                setSuccessBanner('');
              }}
              className="px-3 py-1.5 rounded-lg border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 font-bold text-xs flex items-center gap-1"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              One invoice for several POs
            </button>
          </div>
        )}

        {severalPOs ? (
          <BillGroupForm
            queue={queue}
            onTypedChange={setGroupTyped}
            onBack={() => askThenClose(() => {
              setSeveralPOs(false);
              setGroupTyped(false);
            })}
            onDone={(message) => {
              setSeveralPOs(false);
              setGroupTyped(false);
              setSuccessBanner(message);
              try {
                confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
              } catch {}
              onSuccess?.();
            }}
          />
        ) : (
        <>
        {/* 2-Column Layout: Left = Upload Form, Right = Bundled PO & Challan Documents */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Form Fields */}
          {!isViewOnly(currentUser) && (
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

              {directBill && (
                <p className="p-2.5 rounded-xl bg-teal-500/5 border border-teal-500/30 text-xs text-slate-700 dark:text-slate-200" data-testid="invoice-direct-bill">
                  Diesel PO: this invoice is held against the PO amount
                  {activeQueueRow && activeQueueRow.invoicedSoFar > 0 ? ` still to bill, ${formatINR(poAmount)}` : ''}.
                </p>
              )}

              {!directBill && !noChallan && (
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
              )}

              {waitingDeliveries.length > 0 && !directBill && (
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
              </div>

              {/* PO amount | Invoice amount | Difference, and the reason for any difference (Changes.pdf 5.2) */}
              <div className="grid grid-cols-3 gap-2 sm:gap-3" data-testid="invoice-difference">
                <div>
                  <span className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1" id={`invoice-po-amount-label${isModal ? '-modal' : ''}`}>
                    PO amount
                  </span>
                  <output
                    aria-labelledby={`invoice-po-amount-label${isModal ? '-modal' : ''}`}
                    data-testid="invoice-po-amount"
                    data-value={poAmount}
                    className="w-full min-h-10 px-2 sm:px-3 py-2 rounded-xl border border-line bg-slate-100 dark:bg-slate-950 font-bold font-mono tabular-nums flex items-center text-slate-700 dark:text-slate-200"
                  >
                    {activePO ? formatINR(poAmount) : '—'}
                  </output>
                </div>
                <div>
                  <label htmlFor={`invoice-amount${isModal ? '-modal' : ''}`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Invoice amount (₹) *
                  </label>
                  <NumberField
                    id={`invoice-amount${isModal ? '-modal' : ''}`}
                    decimals={2}
                    value={invoiceAmount}
                    onValueChange={(v) => setInvoiceAmount(v)}
                    placeholder="Enter amount"
                    data-testid="invoice-amount"
                    className="w-full h-10 px-2 sm:px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-teal-600 dark:text-teal-400"
                    required
                  />
                </div>
                <div>
                  <span className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1" id={`invoice-difference-label${isModal ? '-modal' : ''}`}>
                    Difference
                  </span>
                  <output
                    aria-labelledby={`invoice-difference-label${isModal ? '-modal' : ''}`}
                    data-testid="invoice-difference-value"
                    data-value={amountEntered ? difference : ''}
                    className={`w-full min-h-10 px-2 sm:px-3 py-2 rounded-xl border font-bold font-mono tabular-nums flex items-center ${
                      !needsReason
                        ? 'border-line text-slate-500 dark:text-slate-400'
                        : difference > 0
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          : 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {activePO && amountEntered ? `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${formatINR(Math.abs(difference))}` : '—'}
                  </output>
                </div>
              </div>

              {activePO && returnedOnTicked > 0 && (
                <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={billsReturnedGoods}
                    onChange={(e) => setBillsReturnedGoods(e.target.checked)}
                    data-testid="invoice-bills-returned-goods"
                    className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span>
                    The PO amount is after goods sent back ({formatINR(returnedOnTicked)}). Tick if the invoice still bills them: their
                    debit note then comes off it.
                  </span>
                </label>
              )}

              {needsReason && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={`invoice-difference-reason${isModal ? '-modal' : ''}`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Reason for the difference *
                    </label>
                    <select
                      id={`invoice-difference-reason${isModal ? '-modal' : ''}`}
                      value={differenceReason}
                      onChange={(e) => setDifferenceReason(e.target.value as InvoiceDifferenceReason | '')}
                      data-testid="invoice-difference-reason"
                      className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                      required
                    >
                      <option value="">Pick the reason</option>
                      {INVOICE_DIFFERENCE_REASONS.filter((r) => r.value !== 'part_bill' || difference < 0).map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`invoice-difference-note${isModal ? '-modal' : ''}`} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Note{differenceReason === 'other' ? ' *' : ''}
                    </label>
                    <input
                      id={`invoice-difference-note${isModal ? '-modal' : ''}`}
                      type="text"
                      value={differenceNote}
                      onChange={(e) => setDifferenceNote(e.target.value)}
                      data-testid="invoice-difference-note"
                      placeholder={differenceReason === 'other' ? 'Say why the invoice differs' : 'Optional'}
                      required={differenceReason === 'other'}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                    />
                  </div>
                  <p className="sm:col-span-2 text-xs text-slate-600 dark:text-slate-300">
                    {differenceReason === 'part_bill'
                      ? `The PO stays under "POs waiting for an invoice" for the rest, ${formatINR(Math.abs(difference))}, until the vendor bills it or someone closes it.`
                      : differenceReason
                        ? `This invoice closes ${directBill ? 'the PO' : 'these deliveries'} for invoicing: the amount owed is the invoice amount.`
                        : 'The amount owed is the invoice amount.'}
                  </p>
                </div>
              )}

              {advanceHere && (advanceHere.advance > 0 || advanceHere.unpaid.length > 0) && (
                <div className="p-2.5 rounded-xl bg-sky-500/5 border border-sky-500/30 text-xs space-y-1 tabular-nums" data-testid="invoice-advance">
                  {advanceHere.advance > 0 && (
                    <div className="flex justify-between gap-2 text-slate-700 dark:text-slate-200">
                      <span>
                        Advance paid on this PO{advanceHere.advanceIds.length > 0 ? ` (${advanceHere.advanceIds.join(', ')})` : ''}
                      </span>
                      <span className="font-bold font-mono whitespace-nowrap" data-testid="invoice-advance-amount" data-value={advanceHere.advance}>
                        −{formatINR(advanceHere.advance)}
                      </span>
                    </div>
                  )}
                  {advanceHere.advance > 0 && returnedInInvoice > 0 && (
                    <div className="flex justify-between gap-2 text-slate-700 dark:text-slate-200">
                      <span>Debit note for goods sent back</span>
                      <span className="font-bold font-mono whitespace-nowrap">−{formatINR(returnedInInvoice)}</span>
                    </div>
                  )}
                  {advanceHere.advance > 0 && netHere && (
                    <div
                      className="flex justify-between gap-2 border-t border-sky-500/20 pt-1 font-bold text-slate-900 dark:text-slate-100"
                      data-testid="invoice-net-payable"
                      data-value={netHere.net}
                      data-owes-back={netHere.owesBack}
                    >
                      <span>Net payable</span>
                      <span className="font-mono whitespace-nowrap text-teal-700 dark:text-teal-300">{formatINR(netHere.net)}</span>
                    </div>
                  )}
                  {netHere && netHere.owesBack > 0 && advanceHere.advance > 0 && (
                    <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                      The advance is more than this bill: the vendor owes back {formatINR(netHere.owesBack)}.
                    </p>
                  )}
                  {advanceHere.unpaid.map((a) => (
                    <p key={a.id} className="font-semibold text-amber-800 dark:text-amber-200" data-testid="invoice-advance-unpaid">
                      Advance {a.id} of {formatINR(a.amount)}
                      {a.status === 'Requested' ? ' is still waiting for the Director' : ' is still to be paid'}. Logging this invoice closes it: the bill is
                      owed in full.
                    </p>
                  ))}
                </div>
              )}

              {needsDirector && (
                <p className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-start gap-2" data-testid="invoice-needs-director">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    This invoice is more than {THREE_WAY_MATCH_TOLERANCE_PCT}% above the PO amount: the Director approves it before it is paid.
                  </span>
                </p>
              )}
            </div>

            {activeQueueRow && activeQueueRow.partBills.length > 0 && (
              <details className="p-3.5 rounded-xl bg-sky-500/5 border border-sky-500/30 space-y-2" data-testid="close-for-invoicing">
                <summary className="cursor-pointer font-bold text-sky-800 dark:text-sky-200">
                  Part billed ({activeQueueRow.partBills.join(', ')}): the vendor will not bill the rest? Close for invoicing
                </summary>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label htmlFor="close-invoicing-reason" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Reason *
                    </label>
                    <select
                      id="close-invoicing-reason"
                      value={closeReason}
                      onChange={(e) => setCloseReason(e.target.value as InvoicingClosure['reason'] | '')}
                      className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="">Pick the reason</option>
                      {CLOSING_REASONS.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="close-invoicing-note" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Note{closeReason === 'other' ? ' *' : ''}
                    </label>
                    <input
                      id="close-invoicing-note"
                      type="text"
                      value={closeNote}
                      onChange={(e) => setCloseNote(e.target.value)}
                      placeholder={closeReason === 'other' ? 'Say why' : 'Optional'}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-slate-600 dark:text-slate-300">
                    Nothing more will be billed for what the part bills left; deliveries still waiting for their own invoice stay.
                  </span>
                  <button
                    type="button"
                    onClick={handleClosePO}
                    className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-sky-700 hover:bg-sky-800 shrink-0"
                  >
                    Close for invoicing
                  </button>
                </div>
              </details>
            )}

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
                          onClick={() => openLightbox({ url: file.url, title: file.name, files: uploadedFiles })}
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
                  onClick={requestClose}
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
)}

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
                    <span>{poPlaceName(activePO)}</span>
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
            {!noChallan && (
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-500 flex items-center gap-1">
                <Truck className="w-3.5 h-3.5 text-teal-500" aria-hidden="true" />
                <span>Challans Delivered ({activeChallans.length})</span>
              </span>

              {activeChallans.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-slate-400 text-xs">
                  {directBill
                    ? 'A diesel PO takes no challan or GRN.'
                    : activePO?.challan_required === false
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
            )}
          </div>
        </div>
        </>
        )}
      </div>

      {/* Uploaded Invoices Log (in Tab Mode) */}
      {!isModal && (
        <div className="bg-surface border border-line rounded-2xl p-4 sm:p-5 shadow-sm space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-2.5">
            <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
              Uploaded Vendor Invoices ({invoicesInPeriod.length})
            </span>
            <span className="text-xs font-mono text-teal-600 dark:text-teal-400 font-semibold">
              3-Way Payment Ready Ledger
            </span>
          </div>

          {allInvoices.length === 0 ? (
            <p className="py-6 text-center text-slate-500 dark:text-slate-400">
              No vendor invoices uploaded yet. Use the form above to attach and log an invoice.
            </p>
          ) : invoicesInPeriod.length === 0 ? (
            <PeriodEmptyState message={`No invoices dated in ${presetLabel}. ${allInvoices.length} in other periods.`} showAllTime />
          ) : (
            <>
            <ListFilterBar
              filter={logFilter}
              testId="invoice-log"
              placeholder={noChallan ? 'Search invoice, PO, party or site' : 'Search invoice, PO, GRN, party or site'}
              extra={
                byCompany && (
                  <select value={logCompany} onChange={(e) => setLogCompany(e.target.value)} aria-label="Company billed" data-testid="invoice-log-company" className={filterFieldClass}>
                    <option value="all">All companies</option>
                    {companiesBilled.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value={NO_COMPANY}>{NO_COMPANY_LABEL}</option>
                  </select>
                )
              }
            />
            {invoiceLogRows.length === 0 && <p className="py-3 text-slate-500 dark:text-slate-400">No invoice matches these filters.</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line text-slate-500 dark:text-slate-400">
                    <SortableTh sort={invoiceSort} column="invoice" className="py-2 pr-3" />
                    <SortableTh sort={invoiceSort} column="po" className="py-2 px-3" />
                    {!noChallan && <SortableTh sort={invoiceSort} column="grn" className="py-2 px-3" />}
                    <SortableTh sort={invoiceSort} column="vendor" className="py-2 px-3" />
                    {byCompany && <SortableTh sort={invoiceSort} column="company" className="py-2 px-3" />}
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
                  {pagedLog.rows.map((entry) => {
                    if (entry.kind === 'one') return renderInvoiceRow(entry.inv);
                    // One vendor bill for several POs (client 15 Dec, item 2; Karan, 16 Dec): one row, its POs on opening it
                    const { id, members } = entry;
                    const first = members[0];
                    const settlements = members.map(settlementOf);
                    const settled = sumMoney(settlements.map((x) => x.settled));
                    const balance = sumMoney(settlements.map((x) => x.balance));
                    const status = settlements.every((x) => x.status === 'Paid') ? 'Paid' : settled > 0 ? 'Partially Paid' : settlements[0].status;
                    const open = openBillGroups.has(id);
                    return (
                      <React.Fragment key={`group-${id}`}>
                        <tr className="hover:bg-slate-50/60 dark:hover:bg-elevated/40" data-testid={`invoice-group-${id}`}>
                          <td className="py-2.5 pr-3 font-mono font-bold text-slate-900 dark:text-slate-100">
                            {first.invoice_number}
                            <button
                              type="button"
                              onClick={() => setOpenBillGroups((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; })}
                              aria-expanded={open}
                              data-testid={`invoice-group-toggle-${id}`}
                              className="block mt-0.5 font-sans text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline"
                            >
                              {open ? 'Hide' : 'Show'} the {members.length} POs
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-teal-600 dark:text-teal-400 font-semibold">{members.map((m) => m.po_number).join(', ')}</td>
                          {!noChallan && <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">{members.map((m) => grnIdsOfInvoice(m)).filter(Boolean).join(', ') || '—'}</td>}
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{first.vendor_name}</td>
                          {byCompany && <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">{companyOfInvoice(first) ?? NO_COMPANY_LABEL}</td>}
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">{[...new Set(members.map(siteShown))].join(', ')}</td>
                          <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">{formatDate(first.date)}</td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">{formatINR(sumMoney(members.map((m) => m.amount)))}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{formatINR(settled)}</td>
                          <td className={`py-2.5 px-3 text-right font-bold tabular-nums ${balance > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>{formatINR(balance)}</td>
                          <td className="py-2.5 px-3">
                            <span className={`px-2 py-0.5 rounded-full border text-xs font-bold whitespace-nowrap ${status === 'Paid' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' : status === 'Partially Paid' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'}`}>
                              {status}
                            </span>
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            {first.files && first.files.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => openLightbox({ url: first.files[0].file_url, title: `${first.invoice_number} (${first.vendor_name})`, files: viewerFiles(first.files) })}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 font-semibold"
                              >
                                <Eye className="w-3 h-3" aria-hidden="true" />
                                <span>View ({first.files.length})</span>
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                        {open && members.map((m) => renderInvoiceRow(m, true))}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              {creditNoteFor && <CreditNoteModal payment={creditNoteFor} onClose={() => setCreditNoteFor(null)} />}
            </div>
            <ShowMore paged={pagedLog} className="border-t border-line" />
            </>
          )}
        </div>
      )}
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center-safe justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
        {panelContent}
      </div>
    );
  }

  return panelContent;
}

