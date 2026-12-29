'use client';

import { isViewOnly } from '@/lib/view-only';
import { PaymentViewButtons } from '@/components/common/RecordViews';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import React, { useEffect, useState } from 'react';
import { AdvancePaymentRecord, PaymentRecord, PaymentMode, SiteRequirement, VendorMaster } from '@/types';
import { dbStore } from '@/lib/db-store';
import { isPaymentVisibleToUser } from '@/lib/access-scope';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { dueInfo, dueLabel, dueSummary, isDueThisWeek } from '@/lib/payment-due';
import { PartyCreditDays } from './PartyCreditDays';
import { PartyBankDetailsModal } from './PartyBankDetails';
import { TallyExportDialog } from './TallyExportDialog';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';
import { formatINR, formatDate, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { StepDateField, useStepDate } from '@/components/common/StepDateField';
import { stepBeforePayment } from '@/lib/step-dates';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import { FinalChecklistModal } from './FinalChecklistModal';
import { paymentPartsOf } from '@/lib/payment-parts';
import { advanceOverBill, ageingBucket, billRefOf, billRefText, chainDeletedRef, debitNoteAgainstBill, outstandingAmountOf, paymentAgeDays, paymentReleaseAllowed, paymentShownInPeriod, vendorOwesBackOnPO } from '@/lib/finance';
import { vendorLookup } from '@/lib/vendor-lookup';
import { creditorsVisibleTo } from '@/lib/creditors-view';
import {
  CheckCircle2,
  AlertTriangle,
  Upload,
  X,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  Search,
  Eye,
  ChevronDown,
  ChevronRight,
  Download,
  Banknote,
  FileSpreadsheet,
  MoreHorizontal,
  SlidersHorizontal,
  FileText,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { NoPhotoTag } from '@/components/grn/ReceiptProofTag';
import { dateColumn, numberColumn, textColumn, useListSort, waitingColumn, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import { AdvancePayForm } from '@/components/po/AdvancePayForm';
import { RecordAdvanceModal } from './RecordAdvanceModal';
import { CreditNoteModal } from './CreditNoteModal';
import { BillGroupPayDialog } from './BillGroupPayDialog';
import { ClearFilters, DateChoice, filterFieldClass } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { BillCreditNotes } from './BillCreditNotes';
import { roundMoney, subtractMoney, sumMoney } from '@/lib/amounts';
import { NumberField } from '@/components/common/NumberField';
import { BANK_BATCH_HEADERS, buildBankBatch } from '@/lib/bank-batch';
import {
  advanceInPaymentsLedger,
  advanceLedgerDate,
  advanceShownInPeriod,
  billInPaymentsLedger,
  ledgerRowAmounts,
  ledgerTotals,
  partyKeyOf,
  partyLedgers,
  withReturnsOwedBack,
  sortPartyLedgers,
  type PartyLedger,
  PAYMENT_STATUS_FILTERS,
  paymentStatusFilterLabel,
  paymentsLedgerRows,
  type LedgerRow,
} from '@/lib/payment-ledger';
import { billsOffThePO, paymentsLedgerCsv, paymentsLedgerPdf, paymentsPartyCsv, paymentsPartyPdf, rateDifferencePdf } from '@/lib/payments-ledger-export';
import { placeNameOf } from '@/lib/store-places';
import { downloadCsv } from '@/lib/csv-export';
import { periodDescription } from '@/lib/period-presets';
import { toLocalDateKey } from '@/lib/utils';
import { sortNamesAZ } from '@/lib/sort-az';
import { paymentDifferenceText } from '@/lib/invoice-difference';
import { referenceExample, referenceLabel, referenceMissing, referenceWord } from '@/lib/payment-reference';

interface PaymentTaskQueueProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
  onCreatePO?: (req?: SiteRequirement) => void;
  onOpenInvoiceUpload?: (poId?: string) => void;
  /** A payment task to open, from a notification: its row is expanded, scrolled to and highlighted. */
  focusPaymentId?: string | null;
  onFocusHandled?: () => void;
}

/** The Status / Action cell's wording for a payment row. */
function paymentStatusText(p: PaymentRecord): string {
  if (p.status === 'Paid') return 'Paid & Closed';
  if (outstandingAmountOf(p) <= 0) return 'Nothing due';
  if (!paymentReleaseAllowed(p)) return 'Awaiting approval';
  return 'Release Pay';
}

/** The record behind a ledger row: a payment task, or an advance on a PO. */
const recordOf = (row: LedgerRow) => (row.kind === 'bill' ? row.payment : row.advance);

/** How the payment ledger can be sorted: newest first by the date it shows, unless a header or the phone menu says otherwise. */
const PAYMENT_SORT_COLUMNS: SortColumn<LedgerRow>[] = [
  dateColumn('date', 'Date', (r) => (r.kind === 'bill' ? r.payment.created_at : advanceLedgerDate(r.advance))),
  textColumn('party', 'Party Name', (r) => recordOf(r).vendor_name),
  textColumn('ref', 'Invoice / PO', (r) =>
    r.kind === 'bill' ? `${billRefText(r.payment)} ${r.payment.po_number ?? ''}` : `Advance ${r.advance.po_number ?? ''}`
  ),
  // One row per bill: Bill | Advance | Credit note | Paid | Balance O/S (client 11 Dec, item 1)
  numberColumn('bill', 'Bill', (r) => ledgerRowAmounts(r).bill),
  numberColumn('advance', 'Advance', (r) => ledgerRowAmounts(r).advance),
  numberColumn('credit', 'Credit note', (r) => ledgerRowAmounts(r).creditNote),
  numberColumn('paid', 'Paid', (r) => ledgerRowAmounts(r).paid),
  numberColumn('balance', 'Balance O/S', (r) => ledgerRowAmounts(r).balance),
  textColumn('status', 'Status / Action', (r) =>
    r.kind === 'bill' ? paymentStatusText(r.payment) : r.stage === 'to_pay' ? 'Pay advance' : 'Comes off the bill'
  ),
  // Bills and advances still to pay, oldest first
  waitingColumn((r) =>
    r.kind === 'bill' ? (outstandingAmountOf(r.payment) > 0 ? r.payment.created_at : undefined) : r.stage === 'to_pay' ? advanceLedgerDate(r.advance) : undefined
  ),
];

export function PaymentTaskQueue({
  selectedSiteId,
  onOpenInvoiceUpload,
  focusPaymentId,
  onFocusHandled,
}: PaymentTaskQueueProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();
  const { isDateInRange, presetLabel, preset, range } = usePeriodFilter();

  // Two Tabs: Material Wise vs Party Wise
  const [activeTab, setActiveTab] = useState<'material' | 'party'>('party');

  // Filters
  const [selectedParty, setSelectedParty] = useState<string>('all');
  const [selectedItem, setSelectedItem] = useState<string>('all');
  const [selectedOwner, setSelectedOwner] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  // Only the bills overdue or due within 7 days, by each party's credit days (enhancement 3)
  const [dueOnly, setDueOnly] = useState(false);
  const [selectedSite, setSelectedSite] = useState<string>('all');
  // Unpaid bills show whatever the dates; this keeps only the bills of the dates chosen (Karan's PDF, 24 Dec, point 12)
  const [datesOnly, setDatesOnly] = useState(false);

  // Phones: the filters and the export menu stay folded away until asked for
  const [showFilters, setShowFilters] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  const [highlightedPaymentId, setHighlightedPaymentId] = useState<string | null>(null);
  // Expanded Row IDs
  const [expandedPaymentIds, setExpandedPaymentIds] = useState<Set<string>>(new Set());
  // The party-wise ledger's parties opened to show their bills (client 11 Dec, item 3)
  const [expandedParties, setExpandedParties] = useState<Set<string>>(new Set());

  // Release Pay opens the 5-point checklist first; the disbursal form opens only once it passes (or the Director overrides it)
  const [checklistPayment, setChecklistPayment] = useState<PaymentRecord | null>(null);
  const checklistPOId = checklistPayment?.po_id ?? null;
  const [activePaymentForModal, setActivePaymentForModal] = useState<PaymentRecord | null>(null);
  // A bill for several POs being paid whole
  const [payingBill, setPayingBill] = useState<PaymentRecord | null>(null);
  const [approveError, setApproveError] = useState('');

  useModalDismiss({
    isOpen: Boolean(activePaymentForModal),
    onDismiss: () => setActivePaymentForModal(null),
    modalId: `payment-disbursal-${activePaymentForModal?.id || 'modal'}`,
    priority: 15,
  });

  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMode, setPayMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utrNumber, setUtrNumber] = useState<string>('');
  // The Director entering an old purchase dates the payment (QA 1112, K1)
  const paymentDate = useStepDate();
  const [proofUrl, setProofUrl] = useState<string>('');
  const [tdsRate, setTdsRate] = useState<number>(0);
  const [retentionAmount, setRetentionAmount] = useState<number>(0);
  const [remarks] = useState<string>('Disbursed via bank transfer post QC clearance.');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // An approved advance being paid from here (it is also payable on its PO)
  const [payingAdvance, setPayingAdvance] = useState<AdvancePaymentRecord | null>(null);
  // A vendor's credit note being uploaded against a bill (client 11 Dec, item 11)
  const [creditNoteFor, setCreditNoteFor] = useState<PaymentRecord | null>(null);
  const mayUploadCreditNote = currentUser.role === 'director' || currentUser.role === 'purchase_head' || currentUser.role === 'purchaser';
  // An advance recorded from here, on a PO picked in the dialog (client 11 Dec, item 1)
  const [recordingAdvance, setRecordingAdvance] = useState(false);
  const [advancePoId, setAdvancePoId] = useState('');
  useModalDismiss({
    isOpen: Boolean(payingAdvance),
    onDismiss: () => setPayingAdvance(null),
    modalId: `advance-pay-${payingAdvance?.id || 'modal'}`,
    priority: 15,
  });

  // Fetch data (segregated by user's site & material ownership)
  const allUsers = dbStore.getUsers();
  const allPOs = dbStore.getPOs();
  // A receipt's task waits on the Invoice tab until the vendor's invoice is logged; it shows here from then on.
  // Advances show once the Director approves them: to pay, then paid.
  const allPayments = dbStore
    .getPayments(selectedSiteId)
    .filter((p) => billInPaymentsLedger(p) && isPaymentVisibleToUser(p, currentUser, allUsers, allPOs));
  const allAdvances = dbStore
    .getAdvancePayments(selectedSiteId)
    .filter((a) => advanceInPaymentsLedger(a) && isPaymentVisibleToUser(a, currentUser, allUsers, allPOs));
  // Goods returned after payment count in what the vendor owes back on its PO's newest bill (QA 1313)
  const allRows = withReturnsOwedBack(paymentsLedgerRows(allPayments, allAdvances), dbStore.getPurchaseReturns(), dbStore.getPayments('all'));
  const allVendors = dbStore.getVendors();
  const userPermissions = dbStore.getUserItemPermissions(currentUser.id);

  // A record missing a name (an incomplete one from another device) must not stop the whole list from showing
  const getVendorMeta = vendorLookup(allVendors);
  const poById = new Map(allPOs.map((o) => [o.id, o]));
  // A store purchase shows at its store, not at Head Office (Karan, 28 Dec); the files say the same
  const siteShown = (r: { po_id?: string; site_name?: string }) => placeNameOf(r, poById);
  const asShown = (rows: LedgerRow[]) =>
    rows.map((r): LedgerRow => (r.kind === 'bill' ? { ...r, payment: { ...r.payment, site_name: siteShown(r.payment) } } : { ...r, advance: { ...r.advance, site_name: siteShown(r.advance) } }));

  // Check if user has permission to view category
  const hasCategoryPermission = (category?: string) => {
    if (!category) return true;
    if (
      currentUser.role === 'director' ||
      currentUser.role === 'purchase_head' ||
      currentUser.role === 'purchaser'
    )
      return true;
    if (userPermissions.length === 0) return true;
    return userPermissions.some(
      (p) => p.item_category === 'all' || p.item_category.toLowerCase() === category.toLowerCase()
    );
  };

  // Payments matching every ledger filter except the period. Outstanding totals and ageing
  // use these, because money owed does not stop being owed when the period changes.
  const sort = useListSort(PAYMENT_SORT_COLUMNS, 'date');
  const ledgerRows = sort.apply(allRows).filter((row) => {
    const p = recordOf(row);
    const matchStatus = statusFilter === 'all' || p.status === statusFilter;
    const matchParty = selectedParty === 'all' || p.vendor_name === selectedParty;
    const party = getVendorMeta(p);
    const matchSite = selectedSite === 'all' || siteShown(p) === selectedSite;
    const matchOwner =
      selectedOwner === 'all' ||
      (party?.assigned_owner || '').toLowerCase().includes(selectedOwner.toLowerCase());

    // Item permission check
    const po = p.po_id ? poById.get(p.po_id) : undefined;
    const primaryCategory = po?.items[0]?.item_name || 'General';
    const matchItemPerm = hasCategoryPermission(primaryCategory);
    const matchItemFilter =
      selectedItem === 'all' ||
      (po?.items || []).some((it) => it.item_name.toLowerCase().includes(selectedItem.toLowerCase()));

    const query = searchQuery.toLowerCase();
    const matchSearch =
      searchQuery === '' ||
      [p.id, p.po_number, p.vendor_name, siteShown(p), row.kind === 'bill' ? row.payment.bill_number : row.advance.utr_reference].some((field) =>
        (field ?? '').toLowerCase().includes(query)
      );

    const matchDue = !dueOnly || (row.kind === 'bill' && isDueThisWeek(dueInfo(row.payment, allVendors)));

    return matchStatus && matchParty && matchSite && matchOwner && matchItemPerm && matchItemFilter && matchSearch && matchDue;
  });
  const billsOf = (rows: LedgerRow[]) => rows.flatMap((r) => (r.kind === 'bill' ? [r.payment] : []));

  // Rows in the ledger table: everything still owed, whatever the period, and what was paid in the period
  const filteredRows = ledgerRows.filter((r) =>
    datesOnly
      ? isDateInRange(r.kind === 'bill' ? r.payment.created_at : advanceLedgerDate(r.advance))
      : r.kind === 'bill'
        ? paymentShownInPeriod(r.payment, isDateInRange)
        : advanceShownInPeriod(r.advance, isDateInRange)
  );
  const filteredPayments = billsOf(filteredRows);
  const filteredAdvances = filteredRows.flatMap((r) => (r.kind === 'advance' ? [r.advance] : []));
  const paidElsewhere = ledgerRows.length - filteredRows.length;

  // What is owed to creditors: invoiced less settled, the same function over the same records as the Owner
  // dashboard and the Creditors tab, so all three agree after every receipt, invoice and payment. Invoices count
  // on the POs this user can see. The ledger filters below narrow the list, not this total.
  const creditors = creditorsVisibleTo(
    currentUser,
    allUsers,
    {
      pos: allPOs,
      invoices: dbStore.getInvoices(),
      payments: dbStore.getPayments('all'),
      returns: dbStore.getPurchaseReturns(),
      advances: dbStore.getAdvancePayments(),
      creditNotes: dbStore.getCreditNotes(),
    },
    selectedSiteId
  );
  const totalOutstanding = creditors.total;
  // Goods returned after a PO's bills were paid: the vendor owes that back. The newest bill of the PO says so, with
  // the debit notes, the same figure as the Creditors tab (Changes.pdf 3.2)
  const allReturns = dbStore.getPurchaseReturns();
  const everyPayment = dbStore.getPayments('all');
  const newestBillOfPO = new Map<string, string>();
  for (const p of [...allPayments].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))) {
    if (!newestBillOfPO.has(p.po_id)) newestBillOfPO.set(p.po_id, p.id);
  }
  const owedBackOn = (p: PaymentRecord) => (newestBillOfPO.get(p.po_id) === p.id ? vendorOwesBackOnPO(p.po_id, allReturns, everyPayment) : undefined);
  const { '0-30': aging0To30, '31-60': aging31To60, '61+': aging61Plus } = creditors.buckets;
  const filtersActive = ledgerRows.length !== allRows.length;
  const activeFilterCount =
    Number(selectedParty !== 'all') +
    Number(selectedItem !== 'all') +
    Number(selectedSite !== 'all') +
    Number(datesOnly) +
    Number(selectedOwner !== 'all') +
    Number(statusFilter !== 'all') +
    Number(dueOnly);
  const clearFilters = () => {
    setSelectedParty('all');
    setSelectedItem('all');
    setSelectedSite('all');
    setSelectedOwner('all');
    setStatusFilter('all');
    setDatesOnly(false);
    setDueOnly(false);
    setSearchQuery('');
  };
  // The Total row under the list. Its balance is also what the tile says matches the filters: a row the period hides
  // owes nothing, so the rows shown carry the whole balance of the filtered list (Changes.pdf 6.3).
  const totals = ledgerTotals(filteredRows);
  // Party Wise Ledger (client 11 Dec, item 3): one row per party for the filters, A to Z; a tap opens its bills. A
  // list of one party opens it. Material Wise Ledger stays one row per bill.
  const parties: PartyLedger[] = activeTab === 'party' ? sortPartyLedgers(partyLedgers(filteredRows), sort.key, sort.direction) : [];
  const partyOpen = (key: string) => parties.length === 1 || expandedParties.has(key);
  const displayItems: Array<{ type: 'party'; party: PartyLedger } | { type: 'row'; row: LedgerRow }> =
    activeTab === 'party'
      ? parties.flatMap((party) => [
          { type: 'party' as const, party },
          ...(partyOpen(party.key) ? party.rows.map((row) => ({ type: 'row' as const, row })) : []),
        ])
      : filteredRows.map((row) => ({ type: 'row' as const, row }));
  const paged = usePagedRows(
    displayItems,
    JSON.stringify([activeTab, selectedParty, selectedItem, selectedOwner, selectedSite, statusFilter, dueOnly, datesOnly, searchQuery, range, sort.key, sort.direction]),
    highlightedPaymentId ? (item) => item.type === 'row' && item.row.id === highlightedPaymentId : undefined
  );
  const toggleParty = (key: string) =>
    setExpandedParties((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const ownerOfParty = (party: PartyLedger) => {
    const first = party.rows[0];
    const owner = first ? getVendorMeta(recordOf(first))?.assigned_owner : undefined;
    return owner && owner !== 'General' ? owner : undefined;
  };

  const distinctSites = sortNamesAZ([...new Set(allRows.flatMap((r) => siteShown(recordOf(r)) || []))]);
  // Distinct Parties, Items, and Creditor Owners for Filter Dropdowns
  const distinctParties = sortNamesAZ(
    Array.from(new Set(allRows.map((r) => recordOf(r).vendor_name).filter((name): name is string => Boolean(name))))
  );
  const distinctOwners = sortNamesAZ(
    Array.from(
      new Set(
        allVendors
          .map((v) => v.assigned_owner)
          .filter((o): o is string => Boolean(o && o !== 'General'))
      )
    )
  );
  const distinctItems = sortNamesAZ(Array.from(new Set(allPOs.flatMap((o) => o.items.map((it) => it.item_name)))));

  // Opened from a notification: clear the filters that could hide the task, then open and show its row
  useEffect(() => {
    if (!focusPaymentId) return;
    let frame = 0;
    const t = setTimeout(() => {
      setStatusFilter('all');
      setDueOnly(false);
      setDatesOnly(false);
      setSelectedSite('all');
      setSelectedParty('all');
      setSelectedItem('all');
      setSelectedOwner('all');
      setSearchQuery('');
      setExpandedPaymentIds(new Set([focusPaymentId]));
      setHighlightedPaymentId(focusPaymentId);
      // In the party-wise ledger the row sits under its party: open it
      const focused = dbStore.getPayments('all').find((p) => p.id === focusPaymentId) ?? dbStore.getAdvancePayments().find((a) => a.id === focusPaymentId);
      if (focused) setExpandedParties((prev) => new Set([...prev, partyKeyOf(focused)]));
      // Scroll once the row has rendered, then let the parent clear the request (clearing it first would cancel this)
      frame = requestAnimationFrame(() => {
        document.getElementById(`payment-row-${focusPaymentId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        onFocusHandled?.();
      });
    }, 0);
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(frame);
    };
  }, [focusPaymentId, onFocusHandled]);

  const toggleExpandRow = (id: string) => {
    setExpandedPaymentIds((prev) => {
      const copy = new Set(prev);
      if (copy.has(id)) copy.delete(id);
      else copy.add(id);
      return copy;
    });
  };

  const handleOpenChecklistOrPay = (pay: PaymentRecord) => {
    // One bill for several POs is paid whole, unless this is the last of them still to pay
    if (pay.bill_group_id && dbStore.getBillGroupRows(pay.bill_group_id).filter((r) => outstandingAmountOf(r) > 0).length > 1) {
      setPayingBill(pay);
      return;
    }
    openChecklist(pay);
  };

  const openChecklist = (pay: PaymentRecord) => {
    // The checklist alone: the disbursal form waits for "Proceed to Payment Release"
    setActivePaymentForModal(null);
    setChecklistPayment(pay);
  };

  /**
   * Approve goes straight on to Release Pay (Karan, 26 Dec evening); closing that leaves the bill approved, to pay
   * later. A bill for several POs is approved whole.
   */
  const handleApprove = (pay: PaymentRecord) => {
    setApproveError('');
    try {
      if (pay.bill_group_id) dbStore.approveBillGroup(pay.bill_group_id, currentUser.name, currentUser.role);
      else dbStore.approvePayment(pay.id, currentUser.name, currentUser.role);
    } catch (err: unknown) {
      setApproveError(err instanceof Error ? err.message : 'Could not approve the bill.');
      return;
    }
    const approved = dbStore.getPayments('all').find((p) => p.id === pay.id);
    if (approved && paymentReleaseAllowed(approved) && outstandingAmountOf(approved) > 0) handleOpenChecklistOrPay(approved);
  };

  const handleChecklistPassed = () => {
    const pay = checklistPayment;
    setChecklistPayment(null);
    if (!pay || !dbStore.getFinalChecklistStatus(pay.po_id).is_all_passed || dbStore.paymentVerifyHold(pay)) return;
    setErrorMsg('');
    setUtrNumber('');
    setProofUrl('');
    setPayAmount(outstandingAmountOf(pay));
    paymentDate.setDate(todayDateKey());
    setActivePaymentForModal(pay);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setIsCompressing(true);
      try {
        const file = e.target.files[0];
        // A bank's PDF slip goes as it is: only a photo can be compressed
        const isPdf = file.type === 'application/pdf';
        const compressed = isPdf
          ? await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = reject;
              reader.readAsDataURL(file);
            })
          : await compressAndWatermarkImage(file, 'HO-PAY', activePaymentForModal?.site_id || 'AMAR', activePaymentForModal?.id || 'UTR');
        const uploadedUrl = await uploadDocumentToCloud(compressed, {
          fileName: `payment-proof-${activePaymentForModal?.id || 'utr'}.${isPdf ? 'pdf' : 'jpg'}`,
          folder: 'payment-proofs',
        });
        setProofUrl(uploadedUrl);
      } catch (err) {
        console.error('Proof upload error:', err);
      } finally {
        setIsCompressing(false);
      }
    }
  };

  // What this payment leaves to pay on the bill (TDS and retention count towards it): kept open until it is paid
  const payLeavesOpen = (payment: PaymentRecord) => {
    // The same sums the store does when the payment is saved (markPaymentPaid), to the paisa
    const tds = tdsRate > 0 ? roundMoney((payAmount * tdsRate) / 100) : 0;
    const left = subtractMoney(outstandingAmountOf(payment), sumMoney([payAmount, tds, Math.max(0, retentionAmount)]));
    return left > 1 ? left : 0;
  };

  /** The payment, with TDS and retention, comes to more than the bill still owes (₹1 rounding aside) (QA 1812). */
  const payExceedsOwed = (payment: PaymentRecord) => {
    const tds = tdsRate > 0 ? roundMoney((payAmount * tdsRate) / 100) : 0;
    return sumMoney([payAmount, tds, Math.max(0, retentionAmount)]) > outstandingAmountOf(payment) + 1;
  };

  const handleDisbursePayment = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!activePaymentForModal) return;
    if (!dbStore.getFinalChecklistStatus(activePaymentForModal.po_id).is_all_passed) {
      setErrorMsg('The pre-payment checklist has not passed for this PO. Close this form and open Release Pay again.');
      return;
    }
    if (payAmount <= 0) {
      setErrorMsg('Please specify a positive disbursement amount.');
      return;
    }
    if (payExceedsOwed(activePaymentForModal)) {
      setErrorMsg(
        `This bill owes ${formatINR(outstandingAmountOf(activePaymentForModal))}. Pay at most that${
          tdsRate > 0 || retentionAmount > 0 ? ', TDS and retention included' : ''
        }.`
      );
      return;
    }
    if (!utrNumber.trim()) {
      setErrorMsg(referenceMissing(payMode, 'payment'));
      return;
    }

    setIsSubmitting(true);
    try {
      dbStore.markPaymentPaid(
        activePaymentForModal.id,
        payAmount,
        payMode,
        utrNumber.trim(),
        proofUrl,
        payLeavesOpen(activePaymentForModal) > 0,
        currentUser.name,
        remarks,
        { tdsRate, retentionAmount },
        { date: paymentDate.dateFor(), actorRole: currentUser.role, actorId: currentUser.id }
      );

      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
      } catch {}

      setIsSubmitting(false);
      setActivePaymentForModal(null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment recording failed.');
      setIsSubmitting(false);
    }
  };

  // The exports hold the rows shown, in the order shown, and end with the Total row (Changes.pdf 6.2, 6.3)
  const ownerOfRow = (row: LedgerRow) => {
    const owner = getVendorMeta(recordOf(row))?.assigned_owner;
    return owner && owner !== 'General' ? owner : undefined;
  };

  /** The filters the list was taken with, as the PDF heading states them. */
  const activeFilterLabels = () => {
    const site = selectedSiteId && selectedSiteId !== 'all' ? dbStore.getSites(false).find((st) => st.id === selectedSiteId)?.name : undefined;
    return [
      `Period: ${periodDescription(preset, range)}${datesOnly ? ', only bills of these dates' : ''}`,
      (selectedSite !== 'all' || site) && `Site: ${selectedSite !== 'all' ? selectedSite : site}`,
      selectedParty !== 'all' && `Vendor: ${selectedParty}`,
      selectedItem !== 'all' && `Material: ${selectedItem}`,
      selectedOwner !== 'all' && `Creditor owner: ${selectedOwner}`,
      statusFilter !== 'all' && `Status: ${paymentStatusFilterLabel(statusFilter)}`,
      searchQuery.trim() && `Search: "${searchQuery.trim()}"`,
    ].filter((label): label is string => Boolean(label));
  };

  const exportFileName = (kind: string, extension: string) =>
    `AmarInfra_${kind}${selectedOwner !== 'all' ? `_${selectedOwner.replace(/[^A-Za-z0-9]+/g, '_')}` : ''}_${toLocalDateKey(new Date().toISOString())}.${extension}`;

  const handleExportLedgerCSV = () => {
    if (filteredRows.length === 0) return;
    // The CSV follows the view: one row per party in the party-wise ledger (client 11 Dec, item 3)
    if (activeTab === 'party') {
      const { headers, rows } = paymentsPartyCsv(parties, { ownerOfParty });
      downloadCsv(exportFileName('Vendor_Ledger_By_Party', 'csv'), headers, rows);
      return;
    }
    const { headers, rows } = paymentsLedgerCsv(asShown(filteredRows), {
      ownerOf: ownerOfRow,
      poValueOf: (poId) => allPOs.find((o) => o.id === poId)?.grand_total,
    });
    downloadCsv(exportFileName('Vendor_Ledger', 'csv'), headers, rows);
  };

  const handleExportLedgerPDF = () => {
    if (filteredRows.length === 0) return;
    try {
      paymentsLedgerPdf(asShown(filteredRows), { ownerOf: ownerOfRow, filters: activeFilterLabels() }).save(exportFileName('Payments_Ledger', 'pdf'));
    } catch (err) {
      console.error('Payments ledger PDF error:', err);
    }
  };

  /** The party-wise ledger's PDF: one row per party, or each party with its bills (client 11 Dec, item 3). */
  const handleExportPartyPDF = (withBills: boolean) => {
    if (parties.length === 0) return;
    try {
      paymentsPartyPdf(parties.map((p) => ({ ...p, rows: asShown(p.rows) })), { ownerOfParty, withBills, filters: activeFilterLabels(), owner: selectedOwner !== 'all' ? selectedOwner : undefined }).save(
        exportFileName(withBills ? 'Payments_By_Party_With_Bills' : 'Payments_By_Party', 'pdf')
      );
    } catch (err) {
      console.error('Payments party PDF error:', err);
    }
  };

  /** The bills that differ from their PO, as a list of their own (Karan, 26 Dec evening). */
  const [noDifference, setNoDifference] = useState(false);
  const handleExportRateDifference = () => {
    const none = billsOffThePO(filteredRows).length === 0;
    setNoDifference(none);
    if (none) return;
    rateDifferencePdf(filteredRows, { ownerOf: ownerOfRow, filters: activeFilterLabels(), owner: selectedOwner !== 'all' ? selectedOwner : undefined }).save(exportFileName('Rate_Difference', 'pdf'));
  };

  // The bank file holds only bills the Director approved, for parties with a bank account and IFSC (QA 1812)
  const [bankFileNote, setBankFileNote] = useState<{ tone: 'ok' | 'warn'; text: string; noBankDetails?: number } | null>(null);
  const [showBankDetails, setShowBankDetails] = useState(false);
  const isDirector = currentUser.role === 'director';
  const handleExportBankNEFT = () => {
    const batch = buildBankBatch(filteredPayments, filteredAdvances, getVendorMeta, (p) => Boolean(dbStore.paymentVerifyHold(p)));
    const names = (list: { vendor: string; reference: string }[]) =>
      list.slice(0, 5).map((e) => `${e.vendor || 'Unnamed party'}${e.reference ? ` (${e.reference})` : ''}`).join('; ') +
      (list.length > 5 ? ` and ${list.length - 5} more` : '');
    const leftOut = [
      batch.notApproved.length > 0 &&
        `${batch.notApproved.length} not approved by the Director yet: ${names(batch.notApproved)}`,
      batch.notVerified.length > 0 &&
        `${batch.notVerified.length} with goods not verified by both people yet: ${names(batch.notVerified)}`,
      batch.noBankDetails.length > 0 &&
        `${batch.noBankDetails.length} with no bank account or IFSC saved for the party (${
          isDirector ? 'add them in Party bank details' : 'the Director adds them in Party bank details'
        }): ${names(batch.noBankDetails)}`,
    ].filter((line): line is string => Boolean(line));
    if (batch.lines.length === 0) {
      setBankFileNote({
        tone: 'warn',
        text: `No bank file made: nothing in this list is approved and ready to pay.${leftOut.length ? ` Left out: ${leftOut.join('. ')}.` : ''}`,
        noBankDetails: batch.noBankDetails.length,
      });
      return;
    }
    const csv = 'data:text/csv;charset=utf-8,' + encodeURIComponent([BANK_BATCH_HEADERS.join(','), ...batch.lines].join('\n'));
    const link = document.createElement('a');
    link.href = csv;
    link.download = `AmarInfra_H2H_NEFT_Batch_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setBankFileNote({
      tone: leftOut.length ? 'warn' : 'ok',
      text: `Bank file made: ${batch.lines.length} payment${batch.lines.length === 1 ? '' : 's'}, ${formatINR(batch.total)}.${
        leftOut.length ? ` Left out: ${leftOut.join('. ')}.` : ''
      }`,
      noBankDetails: batch.noBankDetails.length,
    });
  };

  // Tally vouchers (enhancement 8): the dialog asks the dates and ledger names, over the bills the filters show
  const [showTally, setShowTally] = useState(false);
  const handleExportTallyXML = () => setShowTally(true);

  return (
    <div className="space-y-4 max-w-7xl mx-auto text-slate-800 dark:text-slate-100">
      {/* Workflow Stepper */}
      <WorkflowStepper currentStep="payment" />

      {showTally && (
        <TallyExportDialog
          bills={billsOf(ledgerRows)}
          defaultFrom={range.from || `${todayDateKey().slice(0, 7)}-01`}
          defaultTo={range.to || todayDateKey()}
          onClose={() => setShowTally(false)}
        />
      )}

      {/* What is owed: one tile on a phone (with the ageing in a line), four on wider screens */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="col-span-2 sm:col-span-1 p-3.5 rounded-2xl bg-surface border border-line shadow-sm">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block">Owed to creditors</span>
          <span className="text-xl font-black text-teal-600 dark:text-teal-400" data-testid="creditors-total" data-value={totalOutstanding}>
            {formatINR(totalOutstanding)}
          </span>
          <span className="text-xs text-slate-500 block mt-0.5" data-testid="creditors-total-note">
            {filtersActive
              ? `${formatINR(totals.balance)} matches your filters${totals.advancesToPay > 0 ? `, of it ${formatINR(totals.advancesToPay)} advances to pay` : ''}`
              : 'All dates, all creditors'}
          </span>
          {creditors.credit > 0 && (
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 block mt-0.5" data-testid="vendor-credit-total">
              Vendors owe back {formatINR(creditors.credit)} for goods returned or credit notes after payment
            </span>
          )}
          <p className="sm:hidden mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold" data-testid="creditors-ageing-line">
            {totalOutstanding <= 0 ? (
              <span className="text-slate-500">Nothing owed</span>
            ) : aging31To60 <= 0 && aging61Plus <= 0 ? (
              <span className="text-emerald-700 dark:text-emerald-400">All within 30 days</span>
            ) : (
              <>
                {aging31To60 > 0 && <span className="text-amber-700 dark:text-amber-400">{formatINR(aging31To60)} at 31–60 days</span>}
                {aging61Plus > 0 && <span className="text-rose-700 dark:text-rose-400">{formatINR(aging61Plus)} over 60 days</span>}
              </>
            )}
          </p>
        </div>

        <div className="hidden sm:block p-3.5 rounded-2xl bg-surface border border-line shadow-sm">
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 block">0–30 days</span>
          <span className="text-xl font-bold text-emerald-700 dark:text-emerald-300">{formatINR(aging0To30)}</span>
          <span className="text-xs text-slate-500 block mt-0.5">Current cycle</span>
        </div>

        <div className="hidden sm:block p-3.5 rounded-2xl bg-surface border border-line shadow-sm">
          <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 block">31–60 days</span>
          <span className="text-xl font-bold text-amber-600 dark:text-amber-400">{formatINR(aging31To60)}</span>
          <span className="text-xs text-slate-500 block mt-0.5">Follow up</span>
        </div>

        <div className="hidden sm:block p-3.5 rounded-2xl bg-surface border border-line shadow-sm">
          <span className="text-xs font-semibold text-rose-700 dark:text-rose-400 block">Over 60 days</span>
          <span className="text-xl font-bold text-rose-600 dark:text-rose-400">{formatINR(aging61Plus)}</span>
          <span className="text-xs text-slate-500 block mt-0.5">Needs attention</span>
        </div>
      </div>

      {/* Bills due by each party's credit days (enhancement 3) */}
      {(() => {
        const bills = billsOf(allRows);
        const anyCreditDays = allVendors.some((v) => v.credit_days !== undefined);
        if (!anyCreditDays) {
          return (
            <p className="text-xs text-slate-500 dark:text-slate-400 px-1" data-testid="due-hint">
              Due dates: open a party in the Party Wise Ledger and set its credit days to see which bills are due this week.
            </p>
          );
        }
        const due = dueSummary(bills, allVendors);
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line bg-surface p-3 text-xs shadow-sm" data-testid="due-strip">
            <span className="font-bold text-rose-700 dark:text-rose-400" data-testid="due-overdue" data-value={due.overdue.amount}>
              Overdue: {due.overdue.count} {due.overdue.count === 1 ? 'bill' : 'bills'}, {formatINR(due.overdue.amount)}
            </span>
            <span className="font-bold text-amber-700 dark:text-amber-400" data-testid="due-week" data-value={due.thisWeek.amount}>
              Due in the next 7 days: {due.thisWeek.count} {due.thisWeek.count === 1 ? 'bill' : 'bills'}, {formatINR(due.thisWeek.amount)}
            </span>
            <button
              type="button"
              aria-pressed={dueOnly}
              onClick={() => setDueOnly((v) => !v)}
              data-testid="due-only-toggle"
              className={`ml-auto h-8 px-3 rounded-lg font-bold transition-colors ${
                dueOnly ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {dueOnly ? 'Showing due this week: show all' : 'Show only these'}
            </button>
          </div>
        );
      })()}

      {/* Ledger view, exports and filters. A phone shows the search, a Filters button and a "More" menu;
          the filters and exports open from those. */}
      <div className="bg-surface border border-line rounded-2xl p-3 sm:p-4 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:border-b sm:border-line sm:pb-3">
          {/* Two ledgers: by vendor or by material */}
          <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-elevated border border-line w-full sm:w-auto shrink-0" role="group" aria-label="Ledger view">
            <button
              type="button"
              onClick={() => setActiveTab('party')}
              aria-pressed={activeTab === 'party'}
              className={`flex-1 sm:flex-none px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'party'
                  ? 'bg-teal-600 text-white shadow'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="sm:hidden">By vendor</span>
              <span className="hidden sm:inline">Party Wise Ledger</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('material')}
              aria-pressed={activeTab === 'material'}
              className={`flex-1 sm:flex-none px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'material'
                  ? 'bg-teal-600 text-white shadow'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span className="sm:hidden">By material</span>
              <span className="hidden sm:inline">Material Wise Ledger</span>
            </button>
          </div>

          <div className="hidden sm:flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportLedgerCSV}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
              title="Export Vendor Aging & TDS Ledger (CSV)"
            >
              <Download className="w-3.5 h-3.5 text-emerald-500" />
              <span>CSV</span>
            </button>
            {activeTab === 'party' && (
              <>
                <button
                  type="button"
                  onClick={() => handleExportPartyPDF(false)}
                  data-testid="party-pdf"
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
                  title="One row per party, with the totals (PDF)"
                >
                  <FileText className="w-3.5 h-3.5 text-rose-500" />
                  <span>PDF: parties</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPartyPDF(true)}
                  data-testid="party-pdf-bills"
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
                  title="Each party with its bills under it (PDF)"
                >
                  <FileText className="w-3.5 h-3.5 text-rose-500" />
                  <span>PDF: with bills</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleExportLedgerPDF}
              data-testid="ledger-pdf"
              hidden={activeTab === 'party'}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
              title="The list as filtered, with its totals (PDF)"
            >
              <FileText className="w-3.5 h-3.5 text-rose-500" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportRateDifference}
              data-testid="rate-difference-pdf"
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
              title="The bills that are more or less than their PO, with the difference (PDF)"
            >
              <FileText className="w-3.5 h-3.5 text-rose-500" />
              <span>PDF: rate difference</span>
            </button>
            <button
              type="button"
              onClick={handleExportBankNEFT}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
              title="Export H2H Bulk NEFT/RTGS Bank Batch CSV"
            >
              <Banknote className="w-3.5 h-3.5 text-teal-500" />
              <span>H2H NEFT</span>
            </button>
            <button
              type="button"
              onClick={handleExportTallyXML}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
              title="Export Accounting Vouchers for Tally"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-amber-500" />
              <span>Tally XML</span>
            </button>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-400 border border-teal-500/20">
              {filteredPayments.length} Bills in Ledger
            </span>
            {!isViewOnly(currentUser) && (
<button
              type="button"
              onClick={() => setRecordingAdvance(true)}
              data-testid="record-advance"
              className="px-3 py-1.5 rounded-xl border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 font-bold text-xs flex items-center gap-1.5 transition-all active:scale-95"
            >
              <Banknote className="w-3.5 h-3.5" />
              <span>Record advance</span>
            </button>
)}
            {onOpenInvoiceUpload && (
              <button
                type="button"
                onClick={() => onOpenInvoiceUpload()}
                className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>+ Upload Vendor Invoice</span>
              </button>
            )}
          </div>
        </div>

        {/* Phones: Record advance in sight, not in the More menu (demo test, 25 Dec) */}
        {!isViewOnly(currentUser) && (
          <button
            type="button"
            onClick={() => setRecordingAdvance(true)}
            data-testid="record-advance-phone"
            className="sm:hidden w-full h-10 px-3 rounded-xl border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95"
          >
            <Banknote className="w-4 h-4" aria-hidden="true" />
            <span>Record advance</span>
          </button>
        )}

        {/* Phones: search, then Filters and More */}
        <div className="flex items-center gap-2 sm:hidden">
          <label className="relative flex-1 min-w-0">
            <span className="sr-only">Search payments</span>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              placeholder="Search vendor or PO"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-10 pl-8 pr-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            />
          </label>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            aria-controls="payment-filters"
            className={`h-10 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 ${
              showFilters || activeFilterCount > 0
                ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
          </button>
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              aria-expanded={showMoreMenu}
              aria-haspopup="menu"
              aria-label={onOpenInvoiceUpload ? 'More: exports and invoice upload' : 'More: exports'}
              className="h-10 w-10 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center"
            >
              <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
            </button>
            {showMoreMenu && (
              <>
                <button type="button" aria-hidden="true" tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={() => setShowMoreMenu(false)} />
                <div role="menu" className="absolute right-0 top-11 z-40 w-56 rounded-xl border border-line bg-surface shadow-xl p-1 text-xs font-semibold">
                  {onOpenInvoiceUpload && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        onOpenInvoiceUpload();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                    >
                      <Upload className="w-4 h-4 text-teal-600" aria-hidden="true" /> Upload vendor invoice
                    </button>
                  )}
                  {[
                    { label: activeTab === 'party' ? 'Ledger by party (CSV)' : 'Ledger (CSV)', icon: Download, run: handleExportLedgerCSV },
                    ...(activeTab === 'party'
                      ? [
                          { label: 'PDF: parties', icon: FileText, run: () => handleExportPartyPDF(false) },
                          { label: 'PDF: with bills', icon: FileText, run: () => handleExportPartyPDF(true) },
                        ]
                      : [{ label: 'Ledger (PDF)', icon: FileText, run: handleExportLedgerPDF }]),
                    { label: 'PDF: rate difference', icon: FileText, run: handleExportRateDifference },
                    { label: 'Bank NEFT file', icon: Banknote, run: handleExportBankNEFT },
                    { label: 'Tally vouchers (XML)', icon: FileSpreadsheet, run: handleExportTallyXML },
                  ].map(({ label, icon: Icon, run }) => (
                    <button
                      key={label}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        run();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                    >
                      <Icon className="w-4 h-4 text-slate-500" aria-hidden="true" /> {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {noDifference && (
          <p role="status" data-testid="rate-difference-none" className="p-3 rounded-xl border border-line bg-surface-muted text-xs text-fg flex items-start justify-between gap-2">
            <span>No PDF made: no bill in this list is more or less than its PO. Part bills are not counted.</span>
            <button type="button" onClick={() => setNoDifference(false)} className="font-bold underline shrink-0">
              Dismiss
            </button>
          </p>
        )}

        {bankFileNote && (
          <div
            role="status"
            data-testid="bank-file-note"
            className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
              bankFileNote.tone === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
            }`}
          >
            <Banknote className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="flex-1">{bankFileNote.text}</span>
            {isDirector && (bankFileNote.noBankDetails ?? 0) > 0 && (
              <button type="button" onClick={() => setShowBankDetails(true)} className="font-bold underline shrink-0" data-testid="bank-file-add-details">
                Add bank details
              </button>
            )}
            <button type="button" onClick={() => setBankFileNote(null)} className="font-bold underline shrink-0">
              Dismiss
            </button>
          </div>
        )}

        <PartyBankDetailsModal isOpen={showBankDetails} onClose={() => setShowBankDetails(false)} />

        {/* The filters: always shown on wider screens, opened with "Filters" on a phone */}
        <div id="payment-filters" className={`${showFilters ? 'grid' : 'hidden'} sm:grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs`}>
          <div>
            <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Date</span>
            <DateChoice testId="payment" />
          </div>
          <div>
            <label htmlFor="payment-filter-owner" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Creditor owner</label>
            <select id="payment-filter-owner" data-testid="payment-owner" value={selectedOwner} onChange={(e) => setSelectedOwner(e.target.value)} className={filterFieldClass}>
              <option value="all">All creditor owners</option>
              {distinctOwners.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="payment-filter-party" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Party</label>
            <select id="payment-filter-party" data-testid="payment-party" value={selectedParty} onChange={(e) => setSelectedParty(e.target.value)} className={filterFieldClass}>
              <option value="all">All parties</option>
              {distinctParties.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="payment-filter-site" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Site</label>
            <select id="payment-filter-site" data-testid="payment-site" value={selectedSite} onChange={(e) => setSelectedSite(e.target.value)} className={filterFieldClass}>
              <option value="all">All sites</option>
              {distinctSites.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="payment-filter-material" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Material</label>
            <select id="payment-filter-material" data-testid="payment-material" value={selectedItem} onChange={(e) => setSelectedItem(e.target.value)} className={filterFieldClass}>
              <option value="all">All materials</option>
              {distinctItems.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              data-testid="payment-status"
              className={filterFieldClass}
            >
              <option value="all">All statuses</option>
              {PAYMENT_STATUS_FILTERS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="hidden sm:block sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Search</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3.5" />
              <input
                type="text"
                placeholder="Search party, PO, bill #..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`${filterFieldClass} pl-8`}
              />
            </div>
          </div>
          <label className="col-span-full inline-flex items-center gap-2 min-h-8 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer w-fit">
            <input type="checkbox" checked={datesOnly} onChange={(e) => setDatesOnly(e.target.checked)} data-testid="payment-dates-only" className="w-4 h-4 accent-teal-600 shrink-0" />
            <span>Only bills of {presetLabel} (without this, unpaid bills of every date show too)</span>
          </label>
        </div>
        {(activeFilterCount > 0 || searchQuery.trim() !== '') && <ClearFilters onClick={clearFilters} testId="payment" />}
      </div>

      {filteredRows.length > 0 && <SortMenu sort={sort} className="md:hidden" />}

      {approveError && (
        <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400" data-testid="approve-error">
          {approveError}
        </p>
      )}
      {/* Ledger Table: Date | Party Name | Invoice / PO | Bill | Advance | Credit note | Paid | Balance O/S | Status */}
      <div className="bg-surface border border-line rounded-2xl shadow-sm overflow-hidden">
        {filteredRows.length === 0 ? (
          <PeriodEmptyState
            message={
              datesOnly && ledgerRows.length > 0
                ? `No bills dated in ${presetLabel}. Untick "Only bills of ${presetLabel}" to see every unpaid bill.`
                : ledgerRows.length > 0
                ? `Nothing is owed, and nothing was paid in ${presetLabel}. ${paidElsewhere} paid in other periods.`
                : 'No payment records match the ledger filters.'
            }
            showAllTime={ledgerRows.length > 0}
          />
        ) : (
          <div className="overflow-x-auto">
            {/* On a phone each row lays out as a two-line card: vendor and amount, then PO and the action */}
            <table className="w-full text-xs text-left max-md:block">
              <thead className="bg-surface-muted text-slate-600 dark:text-slate-300 border-b border-line max-md:hidden">
                <tr>
                  <SortableTh sort={sort} column="date" className="p-3" />
                  <SortableTh sort={sort} column="party" className="p-3" />
                  <SortableTh sort={sort} column="ref" className="p-3" />
                  <SortableTh sort={sort} column="bill" className="p-3 text-right">
                    {activeTab === 'party' ? 'Purchase' : undefined}
                  </SortableTh>
                  <SortableTh sort={sort} column="advance" className="p-3 text-right" />
                  <SortableTh sort={sort} column="credit" className="p-3 text-right" />
                  <SortableTh sort={sort} column="paid" className="p-3 text-right" />
                  <SortableTh sort={sort} column="balance" className="p-3 text-right" />
                  <SortableTh sort={sort} column="status" className="p-3 text-center" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 max-md:block">
                {paged.rows.map((item) => {
                  if (item.type === 'party') {
                    const party = item.party;
                    return (
                      <PartyLedgerRow
                        key={`party-${party.key}`}
                        party={party}
                        owner={ownerOfParty(party)}
                        vendor={party.rows[0] ? getVendorMeta(recordOf(party.rows[0])) : undefined}
                        open={partyOpen(party.key)}
                        onToggle={parties.length === 1 ? undefined : () => toggleParty(party.key)}
                      />
                    );
                  }
                  const row = item.row;
                  if (row.kind === 'advance') {
                    const a = row.advance;
                    const owner = getVendorMeta(a)?.assigned_owner;
                    return (
                      <AdvanceLedgerRow
                        key={a.id}
                        advance={a}
                        site={siteShown(a)}
                        stage={row.stage}
                        amount={row.amount}
                        owner={owner && owner !== 'General' ? owner : undefined}
                        expanded={expandedPaymentIds.has(a.id)}
                        highlighted={highlightedPaymentId === a.id}
                        onToggle={() => toggleExpandRow(a.id)}
                        onPay={a.po_id && currentUser.role !== 'site_engineer' && !isViewOnly(currentUser) ? () => setPayingAdvance(a) : undefined}
                        onViewSlip={(url) => openLightbox({ url, title: `Advance slip - ${a.id}` })}
                      />
                    );
                  }
                  const p = row.payment;
                  const isExpanded = expandedPaymentIds.has(p.id);
                  const isPaid = p.status === 'Paid';
                  const balanceOS = outstandingAmountOf(p);
                  const billRef = billRefOf(p);
                  const amounts = ledgerRowAmounts(row);

                  return (
                    <React.Fragment key={p.id}>
                      <tr
                        id={`payment-row-${p.id}`}
                        onClick={() => toggleExpandRow(p.id)}
                        aria-current={highlightedPaymentId === p.id ? 'true' : undefined}
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors scroll-mt-24 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:p-3 max-md:[grid-template-areas:'party_balance'_'ref_action'_'date_action'] ${
                          isExpanded ? 'bg-slate-50/90 dark:bg-slate-800/50' : ''
                        } ${highlightedPaymentId === p.id ? 'outline outline-2 -outline-offset-2 outline-teal-500' : ''}`}
                      >
                        <td className="p-3 max-md:p-0 max-md:[grid-area:date] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span>{formatDate(p.created_at)}</span>
                            {!isPaid && <PaymentAge payment={p} />}
                            {!isPaid && <PaymentDue payment={p} />}
                          </div>
                        </td>

                        <td className="p-3 max-md:p-0 max-md:[grid-area:party] max-md:min-w-0 font-bold text-slate-900 dark:text-slate-100">
                          <span className="block max-md:truncate">{p.vendor_name}</span>
                          {p.receipt_without_photo && <NoPhotoTag reason={p.receipt_without_photo} className="mt-0.5 font-normal" />}
                          <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal max-md:truncate">
                            {siteShown(p)}
                            {(() => {
                              const owner = getVendorMeta(p)?.assigned_owner;
                              return owner && owner !== 'General' ? ` • ${owner}` : '';
                            })()}
                          </span>
                        </td>

                        <td className="p-3 max-md:p-0 max-md:[grid-area:ref] max-md:min-w-0 max-md:truncate font-mono">
                          {billRef ? (
                            <span className="font-semibold block max-md:inline">{billRef}</span>
                          ) : p.chain_deleted ? (
                            <span className="font-sans italic text-slate-500 dark:text-slate-400 block max-md:inline">{chainDeletedRef(p)}</span>
                          ) : (
                            <span className="font-sans italic text-slate-500 dark:text-slate-400 block max-md:inline">No invoice yet</span>
                          )}
                          <span className="hidden max-md:inline" aria-hidden="true"> • </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">{p.po_number}</span>
                          {p.bill_group_id && (
                            <span className="block font-sans text-xs text-teal-700 dark:text-teal-300" data-testid={`bill-group-tag-${p.id}`}>
                              One bill with {(dbStore.getInvoices().find((i) => i.bill_group_id === p.bill_group_id)?.group_po_numbers ?? []).filter((n) => n !== p.po_number).join(', ')}
                            </span>
                          )}
                          {debitNoteAgainstBill(p) > 0 && (
                            <span className="block font-sans text-xs text-rose-600 dark:text-rose-400" data-testid={`debit-note-${p.id}`}>
                              Returned: -{formatINR(debitNoteAgainstBill(p))}
                              {p.debit_note_numbers?.length ? ` (${p.debit_note_numbers.join(', ')})` : ''}
                            </span>
                          )}
                          {/* The vendor's credit notes, named on the bill beside our debit notes (item 11, A5) */}
                          {(p.credit_note_ids?.length ?? 0) > 0 && (
                            <span className="block font-sans text-xs text-rose-600 dark:text-rose-400" data-testid={`credit-note-line-${p.id}`}>
                              Credit note{' '}
                              {dbStore
                                .getCreditNotes()
                                .filter((n) => p.credit_note_ids?.includes(n.id))
                                .map((n) => n.credit_note_number)
                                .join(', ')}
                              {(p.credit_note_adjusted ?? 0) !== 0 &&
                                `: ${(p.credit_note_adjusted ?? 0) < 0 ? '+' : '-'}${formatINR(Math.abs(p.credit_note_adjusted ?? 0))}`}
                            </span>
                          )}
                          {amounts.advance > 0 && (
                            <span className="md:hidden block font-sans text-xs text-sky-700 dark:text-sky-300" data-testid={`bill-advance-${p.id}`}>
                              Advance: -{formatINR(amounts.advance)}
                            </span>
                          )}
                          {amounts.owesBack > 0 && (
                            <span className="block font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400 max-md:whitespace-normal" data-testid={`advance-owed-back-${p.id}`}>
                              Vendor owes back {formatINR(amounts.owesBack)}:{' '}
                              {advanceOverBill(p) > 0 && (p.credit_note_owes_back ?? 0) > 0
                                ? 'the advance and credit note are more than this bill'
                                : advanceOverBill(p) > 0
                                  ? 'the advance is more than this bill'
                                  : 'the credit note is more than what was left on this bill'}
                            </span>
                          )}
                          {p.chain_deleted && (
                            // Paid on a chain the Director deleted: the money stays in Paid, owed back (QA 1112, J5)
                            <span className="block font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400 max-md:whitespace-normal" data-testid={`chain-deleted-${p.id}`}>
                              Vendor owes back {formatINR(p.chain_deleted.owed_back)}: {p.chain_deleted.root_label} was deleted by {p.chain_deleted.by_name}
                            </span>
                          )}
                          {(() => {
                            const owed = owedBackOn(p);
                            return owed && owed.amount > 0 ? (
                              <span className="block font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400 max-md:whitespace-normal" data-testid={`owed-back-${p.id}`}>
                                Vendor owes back {formatINR(owed.amount)}: goods returned after payment
                                {owed.debitNotes.length ? ` (${owed.debitNotes.join(', ')})` : ''}
                              </span>
                            ) : null;
                          })()}
                          {paymentDifferenceText(p) && (
                            // The invoice differs from the PO amount: by how much and why (Changes.pdf 5.2)
                            <span className="block font-sans text-xs text-slate-600 dark:text-slate-300 max-md:whitespace-normal" data-testid={`bill-difference-${p.id}`}>
                              Invoice {paymentDifferenceText(p)}
                            </span>
                          )}
                        </td>

                        <td className="p-3 max-md:hidden text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                          {formatINR(p.bill_amount)}
                        </td>

                        <td className="p-3 max-md:hidden text-right font-mono text-sky-700 dark:text-sky-300" data-testid={`row-advance-${p.id}`} data-value={amounts.advance}>
                          {formatINR(amounts.advance)}
                        </td>

                        <td className="p-3 max-md:hidden text-right font-mono text-rose-700 dark:text-rose-300" data-testid={`row-credit-${p.id}`} data-value={amounts.creditNote}>
                          {formatINR(amounts.creditNote)}
                        </td>

                        <td className="p-3 max-md:hidden text-right font-mono font-bold text-emerald-600 dark:text-emerald-400" data-testid={`row-paid-${p.id}`} data-value={amounts.paid}>
                          {formatINR(amounts.paid)}
                        </td>

                        <td className="p-3 max-md:p-0 max-md:[grid-area:balance] text-right font-mono font-black text-amber-600 dark:text-amber-400 max-md:text-sm whitespace-nowrap">
                          {isPaid ? (
                            <>
                              <span className="md:hidden text-emerald-700 dark:text-emerald-400">{formatINR(p.amount_paid || 0)}</span>
                              <span className="max-md:hidden">{formatINR(balanceOS)}</span>
                            </>
                          ) : (
                            formatINR(balanceOS)
                          )}
                          <span className="md:hidden block font-sans font-normal text-xs text-slate-500 dark:text-slate-400">
                            {isPaid ? 'paid' : 'to pay'}
                          </span>
                        </td>

                        <td className="p-3 max-md:p-0 max-md:[grid-area:action] max-md:self-center max-md:justify-self-end text-center" onClick={(e) => e.stopPropagation()}>
                          {p.chain_deleted ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 whitespace-nowrap">
                              Owed back
                            </span>
                          ) : isPaid ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                              Paid &amp; Closed
                            </span>
                          ) : balanceOS <= 0 ? (
                            // Advance or debit notes already cover it: nothing to release
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-line">
                              Nothing due
                            </span>
                          ) : !paymentReleaseAllowed(p) ? (
                            // Money goes out only once the Director has approved the bill
                            currentUser.role === 'director' ? (
                              <button
                                onClick={() => handleApprove(p)}
                                data-testid="approve-payment"
                                className="px-3 py-1 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center gap-1 mx-auto transition-all active:scale-95"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve</span>
                              </button>
                            ) : (
                              <>
                              <span
                                data-testid="awaiting-approval"
                                className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 whitespace-nowrap"
                              >
                                Awaiting approval
                              </span>
                              {/* Money already given is recorded without waiting for Release Pay (Karan, 25 Dec) */}
                              {!isViewOnly(currentUser) && dbStore.getPOs().some((o) => o.id === p.po_id && dbStore.takesAdvance(o)) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdvancePoId(p.po_id);
                                    setRecordingAdvance(true);
                                  }}
                                  data-testid="row-record-advance"
                                  className="block mx-auto mt-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline"
                                >
                                  Record advance
                                </button>
                              )}
                              </>
                            )
                          ) : isViewOnly(currentUser) ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-line whitespace-nowrap">
                              {dbStore.paymentVerifyHold(p) ? 'Goods to verify' : 'To pay'}
                            </span>
                          ) : dbStore.paymentVerifyHold(p) ? (
                            // Approved, but the two people named have not both verified the goods (Sunny, 22 Dec)
                            <button
                              type="button"
                              onClick={() => handleOpenChecklistOrPay(p)}
                              data-testid="goods-to-verify"
                              title={dbStore.paymentVerifyHold(p) ?? undefined}
                              className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 whitespace-nowrap"
                            >
                              Goods to verify
                            </button>
                          ) : (
                            <button
                              onClick={() => handleOpenChecklistOrPay(p)}
                              className="px-3 py-1 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-sm flex items-center gap-1 mx-auto transition-all active:scale-95"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Release Pay</span>
                            </button>
                          )}
                        </td>
                      </tr>

                      {/* Expandable Row Details */}
                      {isExpanded && (
                        <tr className="max-md:block">
                          <td colSpan={9} className="p-4 max-md:p-3 max-md:block bg-slate-50/60 dark:bg-elevated/70 border-b border-line">
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                              {(() => {
                                // A bill paid in parts shows each part (QA 1112, E6)
                                const parts = paymentPartsOf(p);
                                return parts.length > 1 ? (
                                  <div className="col-span-2" data-testid={`payment-parts-${p.id}`}>
                                    <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">Paid in {parts.length} parts</span>
                                    {parts.map((part, i) => (
                                      <span key={i} className="block">
                                        <span className="font-semibold">{part.date ? formatDate(part.date) : '—'}</span>: {formatINR(part.amount)}
                                        {part.mode ? `, ${part.mode}` : ''}
                                        {part.utr ? <span className="font-mono text-teal-600 dark:text-teal-400">, {referenceWord(part.mode)} {part.utr}</span> : ''}
                                        {part.paid_by ? <span className="text-slate-500">, by {part.paid_by}</span> : ''}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <>
                                    <div>
                                      <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">Paid on</span>
                                      {p.payment_date ? (
                                        <>
                                          <span className="font-semibold block">{formatDate(p.payment_date)}</span>
                                          <span className="text-slate-500 block">Mode: {p.payment_mode || 'NEFT/RTGS'}</span>
                                        </>
                                      ) : (
                                        <span className="font-semibold block text-slate-500 dark:text-slate-400">Not paid yet</span>
                                      )}
                                    </div>

                                    <div>
                                      <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">{referenceLabel(p.payment_mode)}</span>
                                      <span className="font-mono font-bold text-teal-600 dark:text-teal-400 block">
                                        {p.utr_number || '—'}
                                      </span>
                                      {p.paid_by && <span className="text-slate-500 block">Disbursed by: {p.paid_by}</span>}
                                    </div>
                                  </>
                                );
                              })()}

                              <div>
                                <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">Director approval</span>
                                {p.approved_by ? (
                                  <span className="font-semibold block">{p.approved_by}</span>
                                ) : (
                                  <span className="font-semibold block text-amber-600 dark:text-amber-400">Awaiting approval</span>
                                )}
                                {!p.chain_deleted && (() => {
                                  const checklist = dbStore.getFinalChecklistStatus(p.po_id);
                                  return checklist.is_all_passed ? (
                                    <span className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1 mt-0.5">
                                      <CheckCircle2 className="w-3 h-3" />
                                      {checklist.is_director_override ? 'Checklist overridden by Director' : '5-point checklist passed'}
                                    </span>
                                  ) : (
                                    <span className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1 mt-0.5">
                                      <AlertTriangle className="w-3 h-3" /> Checklist not yet passed
                                    </span>
                                  );
                                })()}
                              </div>

                              <div className="flex flex-col justify-center items-start md:items-end gap-1.5">
                                {/* View and Download proof (Changes.pdf point 10) */}
                                <PaymentViewButtons payment={p} />
                                {p.payment_proof_url && (
                                  <button
                                    onClick={() => openLightbox({ url: p.payment_proof_url!, title: `Bank Proof - ${p.id}` })}
                                    className="text-xs text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-1"
                                  >
                                    <Eye className="w-3 h-3" /> View Bank Slip Scan
                                  </button>
                                )}
                                {/* Deleting a kept row's payment would make its money owed again: it stays as it is */}
                                {!p.chain_deleted && <DeleteEntryButton kind="payment" record={p as unknown as { id: string } & Record<string, unknown>} />}
                              </div>
                              {/* The vendor's credit notes on this bill, and "Upload credit note" (client 11 Dec, item 11) */}
                              {!p.chain_deleted && (
                                <BillCreditNotes
                                  payment={p}
                                  onUpload={mayUploadCreditNote && (p.bill_amount ?? 0) > 0 ? () => setCreditNoteFor(p) : undefined}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              {/* The Total row: the sums of the rows above, the same as the tile and the exports (Changes.pdf 6.3) */}
              <tfoot className="border-t-2 border-slate-300 dark:border-slate-600 bg-amber-50/70 dark:bg-amber-500/5 font-bold max-md:block" data-testid="ledger-total">
                <tr className="max-md:grid max-md:grid-cols-3 max-md:gap-x-3 max-md:gap-y-1 max-md:p-3">
                  <td colSpan={3} className="p-3 max-md:p-0 max-md:col-span-3 text-slate-900 dark:text-slate-100">
                    {activeTab === 'party' ? `Total, ${parties.length === 1 ? '1 party' : `${parties.length} parties`} ` : 'Total '}
                    <span className="font-normal text-slate-500 dark:text-slate-400">({totals.rows === 1 ? '1 row' : `${totals.rows} rows`})</span>
                  </td>
                  <td className="p-3 max-md:p-0 text-right max-md:text-left font-mono text-slate-800 dark:text-slate-200" data-testid="ledger-total-bill" data-value={totals.bill}>
                    <span className="md:hidden block font-sans font-semibold text-xs text-slate-500 dark:text-slate-400">Bill</span>
                    {formatINR(totals.bill)}
                  </td>
                  <td className="p-3 max-md:hidden text-right font-mono text-sky-700 dark:text-sky-300" data-testid="ledger-total-advance" data-value={totals.advance}>
                    {formatINR(totals.advance)}
                  </td>
                  <td className="p-3 max-md:hidden text-right font-mono text-rose-700 dark:text-rose-300" data-testid="ledger-total-credit" data-value={totals.creditNote}>
                    {formatINR(totals.creditNote)}
                  </td>
                  <td className="p-3 max-md:p-0 text-right max-md:text-left font-mono text-emerald-700 dark:text-emerald-400" data-testid="ledger-total-paid" data-value={totals.paid}>
                    <span className="md:hidden block font-sans font-semibold text-xs text-slate-500 dark:text-slate-400">Paid</span>
                    {formatINR(totals.paid)}
                  </td>
                  <td className="p-3 max-md:p-0 text-right max-md:text-left font-mono font-black text-amber-700 dark:text-amber-400" data-testid="ledger-total-balance" data-value={totals.balance}>
                    <span className="md:hidden block font-sans font-semibold text-xs text-slate-500 dark:text-slate-400">Balance O/S</span>
                    {formatINR(totals.balance)}
                  </td>
                  <td className="p-3 max-md:p-0 max-md:col-span-3 text-xs font-normal text-slate-500 dark:text-slate-400" data-testid="ledger-total-note">
                    {[
                      totals.advancesToPay > 0 && `Includes ${formatINR(totals.advancesToPay)} of advances to pay`,
                      totals.advancesUnbilled > 0 && `${formatINR(totals.advancesUnbilled)} advance not yet billed`,
                      totals.owesBack > 0 && `Vendors owe back ${formatINR(totals.owesBack)}`,
                    ]
                      .filter(Boolean)
                      .join('. ')}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {filteredRows.length > 0 && <ShowMore paged={paged} className="border-t border-line" />}
      </div>

      {recordingAdvance && <RecordAdvanceModal user={currentUser} siteId={selectedSiteId} startPoId={advancePoId} onClose={() => { setRecordingAdvance(false); setAdvancePoId(''); }} />}
      {creditNoteFor && <CreditNoteModal payment={creditNoteFor} onClose={() => setCreditNoteFor(null)} />}

      {/* Paying an approved advance */}
      {payingAdvance && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pay advance on ${payingAdvance.po_number ?? payingAdvance.id}`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-surface border border-line rounded-2xl shadow-2xl p-4 space-y-3 text-slate-800 dark:text-slate-100"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Banknote className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                Pay advance: {payingAdvance.po_number}
              </h3>
              <button type="button" onClick={() => setPayingAdvance(null)} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Approved by {payingAdvance.approved_by_name ?? 'the Director'}. Once paid, it comes off this PO&apos;s bills.
            </p>
            <AdvancePayForm
              advance={payingAdvance}
              actor={{ id: currentUser.id, name: currentUser.name, role: currentUser.role }}
              onPaid={() => setPayingAdvance(null)}
              onCancel={() => setPayingAdvance(null)}
            />
          </div>
        </div>
      )}

      {payingBill && (
        <BillGroupPayDialog
          payment={payingBill}
          onClose={() => setPayingBill(null)}
          onOnlyThisPO={() => {
            setPayingBill(null);
            openChecklist(payingBill);
          }}
        />
      )}

      {/* 5-Item Final Checklist Gate Modal */}
      {checklistPOId && (
        <FinalChecklistModal
          poId={checklistPOId}
          payment={checklistPayment ?? undefined}
          isOpen={Boolean(checklistPOId)}
          onClose={() => setChecklistPayment(null)}
          onProceedToPayment={handleChecklistPassed}
        />
      )}

      {/* Payment Release Disbursal Modal */}
      {activePaymentForModal && (
        <div className="fixed inset-0 z-50 flex items-center-safe justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg bg-surface border border-line rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-line">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
                  <Banknote className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base">Release Vendor Disbursal</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Vendor: {activePaymentForModal.vendor_name} • PO: {activePaymentForModal.po_number}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActivePaymentForModal(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t('back')}</span>
                </button>
                <button
                  onClick={() => setActivePaymentForModal(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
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

            <form onSubmit={handleDisbursePayment} className="mt-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Disbursal Amount (₹) *
                  </label>
                  <NumberField
                    decimals={2}
                    value={payAmount}
                    onValueChange={(v) => setPayAmount(v ?? 0)}
                    aria-label="Disbursal amount in rupees"
                    aria-invalid={payExceedsOwed(activePaymentForModal) || undefined}
                    aria-describedby="pay-owed-hint"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-teal-600 dark:text-teal-400"
                    required
                  />
                  <p
                    id="pay-owed-hint"
                    data-testid="pay-owed-hint"
                    className={`mt-1 text-[11px] font-semibold ${
                      payExceedsOwed(activePaymentForModal) ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {payExceedsOwed(activePaymentForModal)
                      ? `More than the bill owes (${formatINR(outstandingAmountOf(activePaymentForModal))})`
                      : `Owed on this bill: ${formatINR(outstandingAmountOf(activePaymentForModal))}`}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Payment Mode *
                  </label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    <option value="NEFT/RTGS">NEFT / RTGS</option>
                    <option value="UPI">UPI Transfer</option>
                    <option value="Cheque">Bank Cheque</option>
                    <option value="Cash">Cash Voucher</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Statutory TDS Deduction
                  </label>
                  <select
                    value={tdsRate}
                    onChange={(e) => setTdsRate(parseFloat(e.target.value) || 0)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold text-xs"
                  >
                    <option value={0}>No TDS (0%)</option>
                    <option value={0.1}>Sec 194Q Goods (0.1%)</option>
                    <option value={1}>Sec 194C Ind/HUF (1%)</option>
                    <option value={2}>Sec 194C Company (2%)</option>
                    <option value={10}>Sec 194J Prof (10%)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    DLP / Security Retention (₹)
                  </label>
                  <NumberField
                    decimals={2}
                    value={retentionAmount}
                    onValueChange={(v) => setRetentionAmount(v ?? 0)}
                    aria-label="Retention amount in rupees"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {referenceLabel(payMode)} *
                </label>
                <input
                  type="text"
                  value={utrNumber}
                  onChange={(e) => setUtrNumber(e.target.value)}
                  placeholder={referenceExample(payMode)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold"
                  required
                />
              </div>

              {paymentDate.show && (
                <StepDateField
                  id={`payment-date-${activePaymentForModal.id}`}
                  label="Payment date"
                  value={paymentDate.date}
                  onChange={paymentDate.setDate}
                  before={stepBeforePayment(
                    activePaymentForModal,
                    dbStore.getGRNs(),
                    dbStore.getPOs().find((po) => po.id === activePaymentForModal.po_id)
                  )}
                  className="sm:w-64"
                />
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Proof / Bank Debit Advice Scan
                </label>
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleFileUpload}
                  className="w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-teal-50 file:text-teal-700 file:font-semibold"
                />
                {isCompressing && <span className="text-xs text-teal-500 mt-1 block">Compressing &amp; watermarking...</span>}
              </div>

              {activePaymentForModal && payLeavesOpen(activePaymentForModal) > 0 && (
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300" data-testid="pay-leaves-open">
                  {formatINR(payLeavesOpen(activePaymentForModal))} stays open on this bill as a part payment.
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
                <button
                  type="button"
                  onClick={() => setActivePaymentForModal(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 shadow-md transition-all active:scale-95 flex items-center gap-1.5"
                >
                  <span>Confirm Disbursal &amp; Mark Paid</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const AGE_STYLE = {
  '0-30': 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  '31-60': 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  '61+': 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300',
} as const;

/** How long an open task has waited, coloured by the same 0–30 / 31–60 / over 60 day bands as the totals above. */
function PaymentAge({ payment }: { payment: PaymentRecord }) {
  const days = paymentAgeDays(payment);
  const billed = (payment.bill_amount || 0) > 0;
  const label = days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`;
  return (
    <span
      data-testid="payment-age"
      title={billed ? 'Days since the vendor\'s bill' : 'Days since the goods were received; no bill yet'}
      className={`px-1.5 py-0.5 rounded text-xs font-semibold ${
        billed ? AGE_STYLE[ageingBucket(days)] : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
      }`}
    >
      {label}
    </span>
  );
}

/** When the bill is due, by its party's credit days (enhancement 3); nothing when the party has none set. */
function PaymentDue({ payment }: { payment: PaymentRecord }) {
  const info = dueInfo(payment, dbStore.getVendors());
  if (!info) return null;
  const style =
    info.state === 'overdue'
      ? 'bg-rose-600 text-white'
      : info.state === 'later'
        ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
        : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200';
  return (
    <span data-testid="payment-due" data-state={info.state} title={`Due on ${formatDate(info.dueDate)}`} className={`px-1.5 py-0.5 rounded text-xs font-semibold ${style}`}>
      {dueLabel(info)}
    </span>
  );
}

/**
 * An advance on a PO in the payments ledger, while no bill has taken it (client 11 Dec, item 1): approved and still to
 * pay (owed, payable here), or paid and not yet billed (owing nothing; it comes off the vendor's next bill). A tap shows
 * its trail.
 */
/**
 * A party in the party-wise ledger (client 11 Dec, item 3): its totals, the sums of its bills, under Purchase,
 * Advance, Credit note, Paid and Balance O/S. A tap opens its bills beneath it.
 */
function PartyLedgerRow({
  party,
  owner,
  vendor,
  open,
  onToggle,
}: {
  party: PartyLedger;
  owner?: string;
  /** The party in the party list, for its credit days (enhancement 3). */
  vendor?: VendorMaster;
  open: boolean;
  /** Absent when the list has one party, which stays open. */
  onToggle?: () => void;
}) {
  const t = party.totals;
  const advances = t.rows - t.bills;
  const count = [t.bills > 0 && `${t.bills} ${t.bills === 1 ? 'bill' : 'bills'}`, advances > 0 && `${advances} ${advances === 1 ? 'advance' : 'advances'}`]
    .filter(Boolean)
    .join(', ');
  const note = [t.advancesToPay > 0 && `Incl. ${formatINR(t.advancesToPay)} advance to pay`, t.owesBack > 0 && `Owes back ${formatINR(t.owesBack)}`].filter(Boolean).join('. ');
  return (
    <tr
      data-testid={`party-row-${party.key}`}
      data-party={party.name}
      onClick={onToggle}
      className={`bg-surface-muted/70 font-semibold transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:p-3 max-md:[grid-template-areas:'party_balance'_'sums_sums'] ${
        onToggle ? 'cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/60' : ''
      }`}
    >
      <td colSpan={3} className="p-3 max-md:p-0 max-md:[grid-area:party] max-md:min-w-0">
        <button
          type="button"
          data-testid={`party-toggle-${party.key}`}
          aria-expanded={open}
          disabled={!onToggle}
          onClick={(e) => {
            e.stopPropagation();
            onToggle?.();
          }}
          className="flex items-center gap-1.5 text-left font-bold text-slate-900 dark:text-slate-100 max-md:min-w-0 disabled:cursor-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-500 rounded"
        >
          {open ? <ChevronDown className="w-4 h-4 text-teal-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
          <span className="max-md:truncate">{party.name}</span>
        </button>
        <span className="block pl-5.5 text-xs font-normal text-slate-500 dark:text-slate-400 max-md:truncate">
          {count}
          {owner ? ` • ${owner}` : ''}
        </span>
        {open && vendor && (
          <span className="block pl-5.5 mt-1">
            <PartyCreditDays vendor={vendor} />
          </span>
        )}
      </td>
      <td className="p-3 max-md:hidden text-right font-mono text-slate-800 dark:text-slate-200" data-testid={`party-purchase-${party.key}`} data-value={t.bill}>
        {formatINR(t.bill)}
      </td>
      <td className="p-3 max-md:hidden text-right font-mono text-sky-700 dark:text-sky-300" data-value={t.advance}>
        {formatINR(t.advance)}
      </td>
      <td className="p-3 max-md:hidden text-right font-mono text-rose-700 dark:text-rose-300" data-value={t.creditNote}>
        {formatINR(t.creditNote)}
      </td>
      <td className="p-3 max-md:hidden text-right font-mono text-emerald-700 dark:text-emerald-400" data-value={t.paid}>
        {formatINR(t.paid)}
      </td>
      <td
        className="p-3 max-md:p-0 max-md:[grid-area:balance] text-right font-mono font-black text-amber-700 dark:text-amber-400 max-md:text-sm whitespace-nowrap"
        data-testid={`party-balance-${party.key}`}
        data-value={t.balance}
      >
        {formatINR(t.balance)}
        <span className="md:hidden block font-sans font-normal text-xs text-slate-500 dark:text-slate-400">balance O/S</span>
      </td>
      <td className="p-3 max-md:p-0 max-md:[grid-area:sums] text-xs font-normal text-slate-500 dark:text-slate-400">
        <span className="md:hidden">
          {[
            `Purchase ${formatINR(t.bill)}`,
            t.advance > 0 && `Advance ${formatINR(t.advance)}`,
            t.creditNote !== 0 && `Credit note ${formatINR(t.creditNote)}`,
            `Paid ${formatINR(t.paid)}`,
          ]
            .filter(Boolean)
            .join(' • ')}
          {note ? '. ' : ''}
        </span>
        {note}
      </td>
    </tr>
  );
}

function AdvanceLedgerRow({
  advance: a,
  site,
  stage,
  amount,
  owner,
  expanded,
  highlighted,
  onToggle,
  onPay,
  onViewSlip,
}: {
  advance: AdvancePaymentRecord;
  site: string;
  stage: 'to_pay' | 'unbilled';
  /** The whole advance to pay, or the part of a paid one no bill has taken yet. */
  amount: number;
  owner?: string;
  expanded: boolean;
  highlighted: boolean;
  onToggle: () => void;
  onPay?: () => void;
  onViewSlip: (url: string) => void;
}) {
  const toPay = stage === 'to_pay';
  const paidDay = a.paid_on || a.paid_at;
  return (
    <>
      <tr
        id={`payment-row-${a.id}`}
        data-testid={`advance-row-${a.id}`}
        data-status={a.status}
        data-stage={stage}
        onClick={onToggle}
        aria-current={highlighted ? 'true' : undefined}
        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors scroll-mt-24 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:p-3 max-md:[grid-template-areas:'party_balance'_'ref_action'_'date_action'] ${
          expanded ? 'bg-slate-50/90 dark:bg-slate-800/50' : ''
        } ${highlighted ? 'outline outline-2 -outline-offset-2 outline-teal-500' : ''}`}
      >
        <td className="p-3 max-md:p-0 max-md:[grid-area:date] text-slate-500 dark:text-slate-400 whitespace-nowrap">
          <div className="flex items-center gap-1.5">
            {expanded ? <ChevronDown className="w-3.5 h-3.5 text-teal-500 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
            <span>{formatDate(advanceLedgerDate(a))}</span>
          </div>
        </td>

        <td className="p-3 max-md:p-0 max-md:[grid-area:party] max-md:min-w-0 font-bold text-slate-900 dark:text-slate-100">
          <span className="block max-md:truncate">{a.vendor_name}</span>
          <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal max-md:truncate">
            {site}
            {owner ? ` • ${owner}` : ''}
          </span>
        </td>

        <td className="p-3 max-md:p-0 max-md:[grid-area:ref] max-md:min-w-0 max-md:truncate font-mono">
          <span className="font-sans font-semibold text-sky-700 dark:text-sky-300 block max-md:inline">{toPay ? 'Advance to pay' : 'Advance, not yet billed'}</span>
          <span className="hidden max-md:inline" aria-hidden="true"> • </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {a.po_number ?? a.id}
            <span className="max-md:hidden"> ({a.id})</span>
          </span>
        </td>

        <td className="p-3 max-md:hidden text-right font-mono text-slate-400" aria-label="No bill">
          —
        </td>

        <td className="p-3 max-md:hidden text-right font-mono font-bold text-sky-700 dark:text-sky-300" data-value={amount}>
          {formatINR(amount)}
        </td>

        <td className="p-3 max-md:hidden text-right font-mono text-slate-400" aria-label="No credit note">
          —
        </td>

        <td className="p-3 max-md:hidden text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">{toPay ? formatINR(0) : '—'}</td>

        <td className="p-3 max-md:p-0 max-md:[grid-area:balance] text-right font-mono font-black text-amber-600 dark:text-amber-400 max-md:text-sm whitespace-nowrap">
          {toPay ? (
            formatINR(amount)
          ) : (
            <>
              <span className="md:hidden text-sky-700 dark:text-sky-300">{formatINR(amount)}</span>
              <span className="max-md:hidden">{formatINR(0)}</span>
            </>
          )}
          <span className="md:hidden block font-sans font-normal text-xs text-slate-500 dark:text-slate-400">{toPay ? 'advance to pay' : 'advance paid'}</span>
        </td>

        <td className="p-3 max-md:p-0 max-md:[grid-area:action] max-md:self-center max-md:justify-self-end text-center" onClick={(e) => e.stopPropagation()}>
          {!toPay ? (
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 whitespace-nowrap">
              Comes off the bill
            </span>
          ) : onPay ? (
            <button
              type="button"
              onClick={onPay}
              className="px-3 py-1 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-sm flex items-center gap-1 mx-auto transition-all active:scale-95"
            >
              <Banknote className="w-3.5 h-3.5" />
              <span>Pay advance</span>
            </button>
          ) : (
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-line">
              Approved
            </span>
          )}
        </td>
      </tr>

      {expanded && (
        <tr className="max-md:block">
          <td colSpan={9} className="p-4 max-md:p-3 max-md:block bg-slate-50/60 dark:bg-elevated/70 border-b border-line">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">Paid on</span>
                {!toPay && paidDay ? (
                  <>
                    <span className="font-semibold block">{formatDate(paidDay)}</span>
                    <span className="text-slate-500 block">Mode: {a.payment_mode}</span>
                  </>
                ) : (
                  <span className="font-semibold block text-slate-500 dark:text-slate-400">Not paid yet</span>
                )}
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">{referenceLabel(a.payment_mode)}</span>
                <span className="font-mono font-bold text-teal-600 dark:text-teal-400 block">{a.utr_reference || '—'}</span>
                {a.paid_by && <span className="text-slate-500 block">Paid by: {a.paid_by}</span>}
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-xs font-semibold">Approved by</span>
                <span className="font-semibold block">
                  {a.approved_by_name ?? 'Approved'}
                  {a.approved_at ? `, ${formatDate(a.approved_at)}` : ''}
                </span>
                {a.requested_by_name && (
                  <span className="text-slate-500 block">
                    {a.recorded_at_po ? 'Recorded by' : 'Asked by'} {a.requested_by_name}
                    {a.percent_of_po !== undefined ? ` (${a.percent_of_po}% of PO)` : ''}
                  </span>
                )}
                {a.notes && <span className="text-slate-500 block">{a.notes}</span>}
              </div>
              <div className="flex flex-col justify-center items-start md:items-end gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">
                  {toPay
                    ? 'Owed until paid. If the bill comes first, this advance closes and the bill is owed in full.'
                    : amount < a.amount
                      ? `${formatINR(subtractMoney(a.amount, amount))} of ${formatINR(a.amount)} already off a bill; the rest comes off the next one`
                      : 'Comes off this PO\'s next bill'}
                </span>
                {a.proof_url && (
                  <button
                    type="button"
                    onClick={() => onViewSlip(a.proof_url!)}
                    className="text-xs text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-1"
                  >
                    <Eye className="w-3 h-3" /> View payment slip
                  </button>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
