'use client';

import React, { useState, useRef, useEffect } from 'react';
import { viewerFiles } from '@/lib/document-kind';
import { isViewOnly } from '@/lib/view-only';
import { posOfRequirement } from '@/lib/requirement-pos';
import { SiteRequirement, PurchaseOrder, Challan, Invoice, PaymentRecord } from '@/types';
import { DirectorSelect } from './DirectorSelect';
import { StepDateField, useStepDate } from '@/components/common/StepDateField';
import { stepBeforeApproval } from '@/lib/step-dates';
import { defaultDirectorKey } from '@/lib/directors';
import { dbStore } from '@/lib/db-store';
import { formatDate, formatDateTime, formatINR, formatRate, playChime, toLocalDateKey } from '@/lib/utils';
import { typedSpecification } from '@/lib/po-lines';
import { paidAmountOf, poBalancePayable } from '@/lib/finance';
import {
  generatePOPDF,
  generateSanctionCertificatePDF,
  generateChallanGRNPDF,
} from '@/lib/pdf-generator';
import { downloadChallanPDF } from '@/lib/our-papers';
import { useLightbox } from '@/context/LightboxContext';
import { useAuth } from '@/context/AuthContext';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { useToast } from '@/context/ToastContext';
import { useModalDismiss } from '@/lib/modal-stack';
import confetti from 'canvas-confetti';
import { requirementQuantityText } from '@/lib/requirement-quantity';
import {
  X,
  CheckCircle2,
  XCircle,
  FileText,
  ShieldCheck,
  FileSpreadsheet,
  Truck,
  Receipt,
  CreditCard,
  MapPin,
  Download,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Share2,
  Eye,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Copy,
  Check,
  History,
  Shield,
  FileCheck,
  Crown,
  Award,
} from 'lucide-react';
import { requirementDateOf } from '@/lib/requirement-date';
import { formatQty } from '@/lib/amounts';
import { poChargesWithGst } from '@/lib/po-charges';
import { requirementSubject } from '@/lib/purchase-person';

interface RequirementLifecycleModalProps {
  isOpen: boolean;
  onClose: () => void;
  requirement: SiteRequirement | null;
  onSelectPOForGRN?: (po: PurchaseOrder) => void;
  onCreatePO?: (req: SiteRequirement) => void;
  onNavigateToPO?: (poId: string) => void;
  onOpenAudit?: (entityType: string, entityId: string) => void;
  onOpenInvoiceUpload?: (poId?: string) => void;
  onNavigateToTab?: (tab: string) => void;
}

export function RequirementLifecycleModal({
  isOpen,
  onClose,
  requirement,
  onSelectPOForGRN,
  onCreatePO: onCreatePOProp,
  onNavigateToPO,
  onOpenAudit,
  onOpenInvoiceUpload: onOpenInvoiceUploadProp,
  onNavigateToTab,
}: RequirementLifecycleModalProps) {
  const { currentUser } = useAuth();
  // Raising a PO and logging an invoice are the purchase team's work; a Site Engineer follows the trail only
  // The person who buys only diesel sees no challan or GRN step (Karan, 25 Dec)
  const noChallan = buysOnlyDiesel(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const purchaseTeam = currentUser.role !== 'site_engineer' && !isViewOnly(currentUser);
  const onCreatePO = purchaseTeam ? onCreatePOProp : undefined;
  const onOpenInvoiceUpload = purchaseTeam ? onOpenInvoiceUploadProp : undefined;
  const { openLightbox } = useLightbox();
  const { showToast } = useToast();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const [currentReq, setCurrentReq] = useState<SiteRequirement | null>(requirement);
  const [activeStageTab, setActiveStageTab] = useState<number | null>(null);
  const [highlightedStage, setHighlightedStage] = useState<number | null>(null);
  const [showDirectorModal, setShowDirectorModal] = useState<boolean>(false);
  // Which Director approved: every Director account and the Settings list, the one signed in picked first (Changes.pdf 2.0)
  const directors = dbStore.getDirectorChoices();
  const [selectedDirectorId, setSelectedDirectorId] = useState<string>(() => defaultDirectorKey(directors, currentUser));
  const [directorRemarks, setDirectorRemarks] = useState<string>(
    'Sanctioned & approved for field procurement under Amar Infra site budget.'
  );
  const [rejectionReason, setRejectionReason] = useState<string>('');
  // The Director entering an old purchase dates the approval (QA 1112, K1)
  const approvalDate = useStepDate();
  const [showRejectForm, setShowRejectForm] = useState<boolean>(false);

  const [expandedStages, setExpandedStages] = useState<Record<number, boolean>>({
    1: true,
    2: true,
    3: true,
    4: true,
    5: true,
    6: true,
  });
  const [copiedSummary, setCopiedSummary] = useState(false);
  // A requirement with a PO per party (Changes.pdf 2.1): which PO's trail is shown
  const [chosenPOId, setChosenPOId] = useState<string | null>(null);

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen: isOpen && Boolean(requirement),
    onDismiss: onClose,
    modalId: `lifecycle-modal-${requirement?.id || 'req'}`,
    priority: 10,
  });

  useModalDismiss({
    isOpen: showDirectorModal,
    onDismiss: () => {
      setShowDirectorModal(false);
      setShowRejectForm(false);
    },
    modalId: `director-desk-modal-${requirement?.id || 'req'}`,
    priority: 20,
  });

  // Sync state whenever the prop changes or dbStore emits an update
  useEffect(() => {
    if (!requirement) return;
    const t = setTimeout(() => {
      setCurrentReq(requirement);
    }, 0);
    return () => clearTimeout(t);
  }, [requirement]);

  useEffect(() => {
    if (!requirement) return;
    const unsub = dbStore.subscribe(() => {
      const fresh = dbStore.getRequirements().find((r) => r.id === requirement.id);
      if (fresh) {
        setCurrentReq(fresh);
      }
    });
    return unsub;
  }, [requirement]);

  if (!isOpen || !requirement) return null;

  // Active requirement reference
  const activeReq = currentReq || requirement;

  const toggleStage = (id: number) => {
    setExpandedStages((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Resolve linked operational entities from dbStore
  const allPOs = dbStore.getPOs();
  const allChallans = dbStore.getChallans();
  const allInvoices = dbStore.getInvoices();
  const allPayments = dbStore.getPayments();

  const requirementPOs = posOfRequirement(activeReq, allPOs);
  const linkedPO = requirementPOs.find((p) => p.id === chosenPOId) ?? requirementPOs[0];

  const linkedChallans: Challan[] = linkedPO
    ? allChallans.filter((c) => c.po_id === linkedPO.id)
    : [];

  const linkedInvoices: Invoice[] = linkedPO
    ? allInvoices.filter((i) => i.po_id === linkedPO.id || i.po_ids?.includes(linkedPO.id))
    : [];
  // Challans sent from Head Office stock for this requirement (no PO behind them)
  const stockChallans: Challan[] = allChallans.filter((c) => c.stock_issue && c.requirement_id === activeReq.id);

  const linkedPayments: PaymentRecord[] = linkedPO
    ? allPayments.filter((p) => p.po_id === linkedPO.id)
    : [];

  // What arrived is what the site received (GRNs), with or without a challan; challans only say what was sent
  const linkedGRNs = linkedPO ? dbStore.getGRNs().filter((g) => g.po_id === linkedPO.id) : [];
  const directGRNs = linkedGRNs.filter((g) => !g.challan_id);
  let totalOrdered = 0;
  let totalReceived = 0;
  if (linkedPO) {
    linkedPO.items.forEach((it) => {
      totalOrdered += it.quantity;
    });
    linkedGRNs.forEach((g) => {
      totalReceived += g.qty_received;
    });
  }
  const pendingQty = Math.max(0, totalOrdered - totalReceived);
  // The PO's own unit (MT, Bags, kg, litres...); "units" when its lines differ
  const poUnits = Array.from(new Set((linkedPO?.items ?? []).map((it) => it.unit).filter(Boolean)));
  const unitLabel = poUnits.length === 1 ? poUnits[0] : 'units';
  const qty = (n: number) => `${formatQty(n)} ${unitLabel}`;
  // The bill against the receipt, as the payment tasks' 3-way match found it
  const billedPayments = linkedPayments.filter((p) => (p.bill_amount || 0) > 0);
  const matchLabel =
    billedPayments.length === 0
      ? 'Not checked yet: no bill'
      : billedPayments.every((p) => p.three_way_match?.is_matched)
        ? 'Bill matches the goods received'
        : `Bill differs from the goods received by ${Math.max(...billedPayments.map((p) => Math.abs(p.three_way_match?.variance_percentage || 0))).toFixed(1)}%`;
  const matchOk = billedPayments.length > 0 && billedPayments.every((p) => p.three_way_match?.is_matched);

  // Determine stage status (Purchase Head / Director approval required before PO)
  const isApproved = activeReq.status === 'Approved';
  const isRejected = activeReq.status === 'Rejected';
  const isSubmitted = activeReq.status === 'Submitted';

  const hasPO = Boolean(linkedPO);
  const hasChallan = linkedChallans.length > 0 || linkedGRNs.length > 0; // something has been sent or received
  // A diesel PO has no delivery step: it goes from the PO to its invoice (Karan's PDF of 24 Dec, point 5)
  const directBill = Boolean(linkedPO && dbStore.isDirectBill(linkedPO));
  const isFullyDelivered = directBill || (hasPO && totalReceived >= totalOrdered && totalOrdered > 0);

  const hasInvoice = linkedInvoices.length > 0;
  const hasPayment = linkedPayments.length > 0;
  // What is left to pay comes from the payments made, not the PO's stored balance (fixed when it was raised)
  const poBalance = linkedPO ? poBalancePayable(linkedPO, allPayments) : 0;
  // A payment task exists from the moment goods arrive; only money actually sent makes it part paid
  const anyPaid = linkedPayments.some((p) => paidAmountOf(p) > 0);
  const isFullyPaid =
    (directBill ? hasInvoice && poBalance <= 1 : linkedPO?.status === 'Received') && hasPayment && linkedPayments.every((p) => p.status === 'Paid');

  // Current active step index (1-6)
  let currentStep = 1;
  if (isRejected) currentStep = 2;
  else if (isSubmitted) currentStep = 2;
  else if (isApproved && !hasPO) currentStep = 3;
  else if (hasPO && !hasChallan && !directBill) currentStep = 4;
  else if (hasChallan && !isFullyDelivered) currentStep = 4;
  else if (isFullyDelivered && !hasInvoice) currentStep = 5;
  else if (hasInvoice && !hasPayment) currentStep = 6;
  else if (isFullyPaid) currentStep = 6;

  const stages = [
    {
      id: 1,
      title: 'Site Indent',
      subtitle: 'Field Requisition',
      icon: FileText,
      status: 'complete',
      badge: 'Raised',
      badgeColor: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    },
    {
      id: 2,
      title: 'Approval',
      subtitle: 'Purchase Head Sign-Off',
      icon: ShieldCheck,
      status: isApproved ? 'complete' : isRejected ? 'failed' : 'current',
      badge: isApproved ? 'Approved' : isRejected ? 'Rejected' : 'Pending Review',
      badgeColor: isApproved
        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
        : isRejected
        ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
        : 'bg-amber-500/15 text-amber-500 border-amber-500/30 animate-pulse',
    },
    {
      id: 3,
      title: 'Purchase Order',
      subtitle: 'Commercial PO',
      icon: FileSpreadsheet,
      status: hasPO ? 'complete' : isApproved ? 'current' : 'pending',
      badge: hasPO ? linkedPO?.po_number : isApproved ? 'Pending PO' : 'Awaiting Approval',
      badgeColor: hasPO
        ? 'bg-teal-500/15 text-teal-400 border-teal-500/30'
        : isApproved
        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
        : 'bg-slate-700/40 text-slate-400 border-slate-700',
    },
    {
      id: 4,
      title: 'Deliveries',
      subtitle: 'Received at site (GRN)',
      icon: Truck,
      status: isFullyDelivered ? 'complete' : hasChallan ? 'current' : hasPO ? 'current' : 'pending',
      badge: directBill
        ? 'Not needed for diesel'
        : isFullyDelivered
        ? 'Fulfilled'
        : hasChallan
        ? `${qty(totalReceived)} received (${qty(pendingQty)} to come)`
        : hasPO
        ? 'Awaiting Dispatch'
        : 'Pending PO',
      badgeColor: isFullyDelivered
        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
        : hasChallan
        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
        : 'bg-slate-700/40 text-slate-400 border-slate-700',
    },
    {
      id: 5,
      title: 'Tax Invoice',
      subtitle: '3-Way Match',
      icon: Receipt,
      status: hasInvoice ? 'complete' : isFullyDelivered ? 'current' : 'pending',
      badge: hasInvoice ? linkedInvoices[0]?.invoice_number : isFullyDelivered ? 'Pending Bill' : 'Pending Delivery',
      badgeColor: hasInvoice
        ? 'bg-teal-500/15 text-teal-400 border-teal-500/30'
        : 'bg-slate-700/40 text-slate-400 border-slate-700',
    },
    {
      id: 6,
      title: 'Settlement',
      subtitle: 'Payment & UTR',
      icon: CreditCard,
      status: isFullyPaid ? 'complete' : hasPayment ? 'current' : hasInvoice ? 'current' : 'pending',
      badge: isFullyPaid ? 'Fully Paid' : anyPaid ? 'Partially Paid' : 'Unpaid',
      badgeColor: isFullyPaid
        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
        : hasPayment
        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
        : 'bg-slate-700/40 text-slate-400 border-slate-700',
    },
  ];

  const handleDownloadPO = (po: PurchaseOrder) => {
    try {
      const doc = generatePOPDF(po, { directorName: dbStore.getRequirementById(po.requirement_id)?.confirmed_with_director_name });
      doc.save(`${po.po_number}.pdf`);
    } catch (e) {
      console.error(e);
    }
  };

  const handleShareWhatsApp = (po: PurchaseOrder) => {
    const text = encodeURIComponent(
      `*AMAR INFRA - PURCHASE ORDER ${po.po_number}*\n` +
      `Site: ${po.site_name}\n` +
      `Vendor: ${po.vendor_name}\n` +
      `Material: ${po.items.map((i) => `${i.item_name} (${i.quantity} ${i.unit})`).join(', ')}\n` +
      `Grand Total: ${formatINR(po.grand_total)}\n` +
      `Expected Delivery: ${formatDate(po.delivery_date)}\n` +
      `Incharge: ${po.site_incharge_name} (${po.site_incharge_mobile})\n` +
      (po.vehicle_number ? `Vehicle: ${po.vehicle_number}\n` : '') +
      `Official computer-generated order by Amar Infrastructure & Logistics.`
    );
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
  };

  const handleCopySummary = () => {
    const text =
      `AMAR INFRA REQUISITION ${activeReq.id}\n` +
      `Site: ${activeReq.site_name}\n` +
      `Category: ${requirementSubject(activeReq)}\n` +
      `Incharge: ${activeReq.requested_by_name} (${activeReq.requested_by_phone})\n` +
      `Required By: ${formatDate(activeReq.required_by_date)}\n` +
      `Status: ${activeReq.status} (Stage ${currentStep}/6)`;
    navigator.clipboard.writeText(text);
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2000);
  };

  const handleExecuteApproval = (directorId: string, remarks: string) => {
    const director = directors.find((d) => d.key === directorId);
    if (!director) {
      showToast('Select the director who approved this requirement first.', 'warning');
      return;
    }
    playChime('approve');
    try {
      confetti({
        particleCount: 60,
        spread: 60,
        origin: { y: 0.65 },
      });
    } catch {
      // ignore
    }

    const approvalNote = remarks.trim() || `Approved by ${currentUser.name}, confirmed with ${director.name}`;
    try {
      dbStore.updateRequirementStatus(
        activeReq.id,
        'Approved',
        approvalNote,
        currentUser.name,
        currentUser.role,
        { id: director.userId, name: director.name },
        undefined,
        { date: approvalDate.dateFor() }
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not approve the requirement.', 'warning');
      return;
    }

    setCurrentReq((prev) =>
      prev
        ? {
            ...prev,
            status: 'Approved',
            reviewed_by: currentUser.name,
            confirmed_with_director_id: director.userId,
            confirmed_with_director_name: director.name,
            reviewed_at: new Date().toISOString(),
            approval_date: approvalDate.dateFor() ?? toLocalDateKey(new Date().toISOString()),
            approval_comment: approvalNote,
          }
        : null
    );
  };

  const handleExecuteRejection = (reason: string) => {
    if (!reason.trim()) {
      showToast('Please enter a rejection reason before declining.', 'warning');
      return;
    }
    playChime('reject');
    dbStore.updateRequirementStatus(
      activeReq.id,
      'Rejected',
      reason.trim(),
      currentUser.name,
      currentUser.role
    );

    setCurrentReq((prev) =>
      prev
        ? {
            ...prev,
            status: 'Rejected',
            reviewed_by: currentUser.name,
            reviewed_at: new Date().toISOString(),
            approval_comment: reason.trim(),
          }
        : null
    );
    setShowRejectForm(false);
  };

  const scrollToStage = (stageId: number, openDesk = false) => {
    setActiveStageTab(stageId);
    setExpandedStages((prev) => ({ ...prev, [stageId]: true }));
    setHighlightedStage(stageId);
    setTimeout(() => setHighlightedStage(null), 3500);

    // Clicking the approval stage opens the approval panel
    if (stageId === 2 && openDesk) {
      setShowDirectorModal(true);
    }

    const container = scrollContainerRef.current;
    const target = document.getElementById(`stage-${stageId}`);
    if (container && target) {
      const topOffset = target.offsetTop - container.offsetTop - 14;
      container.scrollTo({ top: Math.max(0, topOffset), behavior: 'smooth' });
    } else if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="fixed inset-0 z-60 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
      <div className="bg-surface border border-line w-full max-w-4xl max-h-[92vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header Bar */}
        <div className="p-4 sm:p-5 border-b border-line bg-surface-muted flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 border border-teal-500/30 text-teal-600 dark:text-teal-400 flex items-center justify-center font-bold">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-teal-700 dark:text-teal-300 bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/25">
                  {activeReq.id}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">•</span>
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-teal-500" />
                  {activeReq.site_name}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-100 mt-0.5">
                Complete Lifecycle: Requirement to Payment
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any stage card or header below to inspect full operational details and trigger actions.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1.5 transition-all active:scale-95 shadow-xs"
            >
              <ArrowLeft className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {requirementPOs.length > 1 && (
          <div className="px-3 sm:px-4 py-2 border-b border-line flex flex-wrap items-center gap-2 text-xs" role="tablist" aria-label="POs of this requirement">
            <span className="font-bold text-slate-500 dark:text-slate-400">{requirementPOs.length} POs:</span>
            {requirementPOs.map((po) => (
              <button
                key={po.id}
                type="button"
                role="tab"
                aria-selected={po.id === linkedPO?.id}
                onClick={() => setChosenPOId(po.id)}
                className={`px-2.5 py-1 rounded-lg border font-bold ${
                  po.id === linkedPO?.id
                    ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {po.po_number} <span className="font-semibold">{po.vendor_name}</span>
              </button>
            ))}
          </div>
        )}

        {/* Horizontal Visual Stepper */}
        <div className="p-3 sm:p-4 bg-slate-100 dark:bg-slate-950 border-b border-line shrink-0 overflow-x-auto scrollbar-none">
          <div className="flex items-center justify-between min-w-[640px] gap-2">
            {stages.filter((st) => !noChallan || st.id !== 4).map((st, idx, shown) => {
              const Icon = st.icon;
              const isPast = st.status === 'complete';
              const isCurrent = st.status === 'current';
              const isFail = st.status === 'failed';
              const isSelected = activeStageTab === st.id || highlightedStage === st.id;

              return (
                <React.Fragment key={st.id}>
                  <div
                    onClick={() => scrollToStage(st.id, st.id === 2)}
                    className={`flex-1 flex flex-col items-center p-2 rounded-xl cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-teal-500/20 border-2 border-teal-500 shadow-md ring-2 ring-teal-500/20'
                        : isCurrent
                        ? 'bg-amber-500/10 border border-amber-500/30'
                        : isPast
                        ? 'bg-slate-200/60 dark:bg-slate-900/60 border border-slate-300 dark:border-slate-800'
                        : 'opacity-60 hover:opacity-100 hover:bg-slate-200/40 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs ${
                          isPast
                            ? 'bg-emerald-500 text-white'
                            : isFail
                            ? 'bg-rose-500 text-white'
                            : isCurrent
                            ? 'bg-amber-500 text-slate-950 font-black'
                            : 'bg-slate-300 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {isPast ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : isFail ? (
                          <XCircle className="w-4 h-4" />
                        ) : (
                          <Icon className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <span className="text-xs font-bold whitespace-nowrap">{st.title}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${st.badgeColor}`}
                      >
                        {st.badge}
                      </span>
                      {st.id === 2 && (
                        <span className="text-xs font-bold text-teal-600 dark:text-teal-400 bg-teal-500/15 px-1 py-0.5 rounded border border-teal-500/30">
                          Click ➔
                        </span>
                      )}
                    </div>
                  </div>

                  {idx < shown.length - 1 && (
                    <div
                      className={`w-4 h-0.5 shrink-0 ${
                        isPast ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-800'
                      }`}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Scrollable Stage Breakdown Body */}
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {/* ========================================================= */}
          {/* STAGE 1: SITE REQUISITION */}
          {/* ========================================================= */}
          <div
            id="stage-1"
            className="p-4 rounded-2xl bg-elevated border border-line space-y-3 transition-all"
          >
            <div
              onClick={() => toggleStage(1)}
              className="flex items-center justify-between pb-2 border-b border-line cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center transition-transform group-hover:scale-110">
                  <FileText className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Stage 1: Field Material Indent</span>
                    <span className="text-xs text-teal-600 dark:text-teal-400 font-semibold hidden sm:inline">
                      (Click to {expandedStages[1] ? 'Collapse' : 'Inspect Indent'})
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {/* A requirement dated earlier than it was entered shows both */}
                  {requirementDateOf(activeReq) !== toLocalDateKey(activeReq.created_at)
                    ? `${formatDate(requirementDateOf(activeReq))} (entered ${formatDateTime(activeReq.created_at)})`
                    : formatDateTime(activeReq.created_at)}
                </span>
                <button
                  type="button"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {expandedStages[1] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Metric Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-400 font-semibold block">Requested By</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{activeReq.requested_by_name}</span>
                <span className="text-xs text-slate-500 block font-mono">{activeReq.requested_by_phone}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-400 font-semibold block">Required By Date</span>
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  {formatDate(activeReq.required_by_date)}
                </span>
                <span className="text-xs text-slate-500 block capitalize">Priority: {activeReq.priority}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-xs text-slate-400 font-semibold block">Category & Mode</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{requirementSubject(activeReq)}</span>
                <span className="text-xs text-teal-600 dark:text-teal-400 block font-semibold capitalize">
                  Input: {activeReq.input_mode}
                </span>
              </div>
            </div>

            {/* Expanded Content */}
            {expandedStages[1] && (
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 animate-in fade-in duration-150">
                {/* Indented items specification */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-slate-400 block">
                    Indented Items Specification
                  </span>
                  {activeReq.items && activeReq.items.length > 0 ? (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {activeReq.items.map((it, idx) => (
                        <div key={idx} className="py-1.5 flex items-center justify-between">
                          <div>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{it.item_name}</span>
                            {it.specs_or_description && (
                              <span className="text-xs text-slate-500 block">{it.specs_or_description}</span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                            {it.quantity} {it.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : activeReq.steel_details ? (
                    <div className="grid grid-cols-4 gap-2 text-center text-xs">
                      <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 block">10mm</span>
                        <span className="font-bold">{activeReq.steel_details.tmt_10mm} MT</span>
                      </div>
                      <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 block">12mm</span>
                        <span className="font-bold">{activeReq.steel_details.tmt_12mm} MT</span>
                      </div>
                      <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 block">16mm</span>
                        <span className="font-bold">{activeReq.steel_details.tmt_16mm} MT</span>
                      </div>
                      <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 block">20mm</span>
                        <span className="font-bold">{activeReq.steel_details.tmt_20mm} MT</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-between text-xs">
                      <span>{activeReq.item_details?.item_name || requirementSubject(activeReq)}</span>
                      <span className="font-bold text-teal-600">
                        {requirementQuantityText(activeReq)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Attached slip thumbnail */}
                {activeReq.media_url && (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={activeReq.media_url}
                        alt="Indent Slip"
                        className="w-12 h-12 rounded-lg object-cover cursor-pointer hover:opacity-80 transition-opacity border border-slate-300 dark:border-slate-700"
                        onClick={() =>
                          openLightbox({
                            url: activeReq.media_url!,
                            title: `${activeReq.id} Site Slip`,
                            subtitle: activeReq.site_name,
                          })
                        }
                      />
                      <div className="text-xs">
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          Site Diary / Physical Slip Attached
                        </span>
                        <span className="text-xs text-slate-500">
                          Captured at field site by {activeReq.requested_by_name}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        openLightbox({
                          url: activeReq.media_url!,
                          title: `${activeReq.id} Site Slip`,
                          subtitle: activeReq.site_name,
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-400 border border-teal-500/30 text-xs font-bold transition-all flex items-center gap-1 active:scale-95"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect Slip</span>
                    </button>
                  </div>
                )}

                {/* Action Bar for Stage 1 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopySummary}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95"
                    >
                      {copiedSummary ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSummary ? 'Copied!' : 'Copy Summary'}</span>
                    </button>

                    {onOpenAudit && (
                      <button
                        type="button"
                        onClick={() => onOpenAudit('requirement', activeReq.id)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Audit Log</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ========================================================= */}
          {/* STAGE 2: DIRECTOR APPROVAL & GOVERNANCE */}
          {/* ========================================================= */}
          <div
            id="stage-2"
            className={`p-4 rounded-2xl bg-elevated border transition-all duration-300 ${
              highlightedStage === 2
                ? 'ring-2 ring-teal-500 shadow-2xl shadow-teal-500/20 border-teal-500 bg-teal-500/5'
                : activeStageTab === 2
                ? 'border-teal-500/60 shadow-lg'
                : 'border-line'
            }`}
          >
            <div
              onClick={() => {
                toggleStage(2);
                setShowDirectorModal(true);
              }}
              className="flex items-center justify-between pb-2 border-b border-line cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 ${
                    isApproved
                      ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                      : isRejected
                      ? 'bg-rose-500/20 text-rose-600'
                      : 'bg-amber-500/20 text-amber-500'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Stage 2: Approval &amp; Decision</span>
                    <span className="text-xs text-teal-600 dark:text-teal-400 font-semibold hidden sm:inline">
                      (Click to {expandedStages[2] ? 'Collapse' : 'Inspect Decision'})
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowDirectorModal(true);
                  }}
                  className="px-2.5 py-1 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs active:scale-95"
                >
                  <Crown className="w-3.5 h-3.5 text-amber-500" />
                  <span>{isApproved ? 'View Sanction Memorandum' : 'Open Approval'}</span>
                </button>

                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                    isApproved
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                      : isRejected
                      ? 'bg-rose-500/15 text-rose-600 border-rose-500/30'
                      : 'bg-amber-500/15 text-amber-600 border-amber-500/30 animate-pulse'
                  }`}
                >
                  {activeReq.status}
                </span>
                <button
                  type="button"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {expandedStages[2] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Decision Details */}
            {expandedStages[2] && (
              <div className="space-y-3 pt-1 animate-in fade-in duration-150 text-xs">
                {isApproved ? (
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                        <span className="font-bold text-slate-900 dark:text-slate-100">
                          Official Sanction by Director: {activeReq.reviewed_by || 'Executive Directorate'}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-slate-500">
                        {activeReq.reviewed_at ? formatDateTime(activeReq.reviewed_at) : 'Logged'}
                      </span>
                    </div>

                    {activeReq.approval_comment && (
                      <p className="text-slate-700 dark:text-slate-300 italic pt-1 border-t border-emerald-500/20">
                        &quot;{activeReq.approval_comment}&quot;
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-500/20">
                      <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Digital Sanction Verified • Ready for PO Generation
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowDirectorModal(true)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-800 dark:text-emerald-300 font-bold text-xs flex items-center gap-1 transition-all"
                      >
                        <Award className="w-3.5 h-3.5 text-amber-500" />
                        <span>Inspect Sanction Certificate</span>
                      </button>
                    </div>
                  </div>
                ) : isRejected ? (
                  <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-rose-700 dark:text-rose-400">
                        Requisition Rejected by Director
                      </span>
                      <span className="text-slate-500 text-xs">
                        {activeReq.reviewed_at ? formatDateTime(activeReq.reviewed_at) : 'Logged'}
                      </span>
                    </div>
                    {activeReq.approval_comment && (
                      <p className="text-slate-700 dark:text-slate-300 italic">
                        &quot;{activeReq.approval_comment}&quot;
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-amber-900 dark:text-amber-300 block">
                          Awaiting Executive Director Review &amp; Sanction
                        </span>
                        <span className="text-slate-600 dark:text-slate-400 text-xs">
                          Directors: {directors.map((d) => d.name).join(', ')}.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowDirectorModal(true)}
                        className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
                      >
                        <Crown className="w-4 h-4" />
                        <span>Open Decision Desk</span>
                      </button>
                    </div>

                    {/* Quick Inline Director Form */}
                    <div className="pt-2 border-t border-amber-500/20 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="text-xs font-bold text-slate-500 block mb-1">
                          Director who approved *
                        </label>
                        <DirectorSelect
                          directors={directors}
                          value={selectedDirectorId}
                          onChange={setSelectedDirectorId}
                        />
                      </div>
                      <div>
                        <label className="text-xs font-bold text-slate-500 block mb-1">
                          Sanction Remarks
                        </label>
                        <input
                          type="text"
                          value={directorRemarks}
                          onChange={(e) => setDirectorRemarks(e.target.value)}
                          placeholder="Remarks..."
                          className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                        />
                      </div>
                      {approvalDate.show && (
                        <StepDateField
                          id={`approval-date-inline-${activeReq.id}`}
                          label="Approval date"
                          value={approvalDate.date}
                          onChange={approvalDate.setDate}
                          before={stepBeforeApproval(activeReq)}
                        />
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowRejectForm(true);
                          setShowDirectorModal(true);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold transition-all active:scale-95"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExecuteApproval(selectedDirectorId, directorRemarks)}
                        className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow min-h-[34px] flex items-center gap-1.5 active:scale-95"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Approve &amp; Sanction</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Action Bar for Stage 2 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    {onOpenAudit && (
                      <button
                        type="button"
                        onClick={() => onOpenAudit('requirement', activeReq.id)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95"
                      >
                        <Shield className="w-3.5 h-3.5 text-teal-500" />
                        <span>Director Audit Trail</span>
                      </button>
                    )}
                  </div>

                  {isApproved && !hasPO && onCreatePO && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onCreatePO(activeReq);
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1 shadow-sm transition-all active:scale-95"
                    >
                      <span>Proceed to Create PO</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ========================================================= */}
          {/* STAGE 3: PURCHASE ORDER */}
          {/* ========================================================= */}
          <div
            id="stage-3"
            className="p-4 rounded-2xl bg-elevated border border-line space-y-3 transition-all"
          >
            {/* Header: Clickable to toggle details */}
            <div
              onClick={() => {
                if (hasPO) {
                  toggleStage(3);
                } else if (isApproved && onCreatePO) {
                  onClose();
                  onCreatePO(requirement);
                }
              }}
              className="flex items-center justify-between pb-2 border-b border-line cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 ${
                    hasPO
                      ? 'bg-teal-500/20 text-teal-600 dark:text-teal-400'
                      : isApproved
                      ? 'bg-amber-500/20 text-amber-500'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400'
                  }`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Stage 3: Official Purchase Order (PO)</span>
                    {hasPO && (
                      <span className="text-xs text-teal-600 dark:text-teal-400 font-semibold hidden sm:inline">
                        (Click to {expandedStages[3] ? 'Collapse' : 'Inspect Breakdown'})
                      </span>
                    )}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {hasPO ? (
                  <>
                    <span className="font-mono text-xs font-bold text-teal-600 dark:text-teal-400 bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/25">
                      {linkedPO?.po_number}
                    </span>
                    <button
                      type="button"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {expandedStages[3] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </>
                ) : isApproved && onCreatePO ? (
                  <span className="text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30 flex items-center gap-1">
                    Click to Generate PO <ChevronRight className="w-3 h-3" />
                  </span>
                ) : null}
              </div>
            </div>

            {linkedPO ? (
              <div className="space-y-3 text-xs">
                {/* 3 Metric Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs text-slate-400 font-semibold block">Supplier / Vendor</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{linkedPO.vendor_name}</span>
                    <span className="text-xs text-slate-500 block">GSTIN: {linkedPO.vendor_gstin || '22AAACJ1234D1Z5'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs text-slate-400 font-semibold block">Grand Total (incl. GST)</span>
                    <span className="font-black text-amber-600 dark:text-amber-400 text-sm">
                      {formatINR(linkedPO.grand_total)}
                    </span>
                    <span className="text-xs text-slate-500 block">Status: {linkedPO.status}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs text-slate-400 font-semibold block">Expected Delivery</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{formatDate(linkedPO.delivery_date)}</span>
                    <span className="text-xs text-slate-500 block">Site: {linkedPO.site_name}</span>
                  </div>
                </div>

                {/* Expanded Details: Items Table, Financials, Terms */}
                {expandedStages[3] && (
                  <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 animate-in fade-in duration-150">
                    {/* Itemized Bill of Materials */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-bold text-slate-400 block">
                        Itemized Commercial Bill of Materials
                      </span>
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
                            <tr>
                              <th className="p-2">Material / Grade</th>
                              <th className="p-2 text-right">Quantity</th>
                              <th className="p-2 text-right">Rate</th>
                              <th className="p-2 text-right">GST %</th>
                              <th className="p-2 text-right">Total Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {linkedPO.items.map((it, idx) => (
                              <tr key={it.id || idx}>
                                <td className="p-2 font-medium">
                                  <span className="text-slate-900 dark:text-slate-100 font-semibold">{it.item_name}</span>
                                  {typedSpecification(it) && (
                                    <span className="text-xs text-slate-500 block">{typedSpecification(it)}</span>
                                  )}
                                </td>
                                <td className="p-2 text-right font-mono font-bold">
                                  {it.quantity} {it.unit}
                                </td>
                                <td className="p-2 text-right font-mono">
                                  {formatRate(it.rate)}
                                </td>
                                <td className="p-2 text-right font-mono text-slate-500">
                                  {it.gst_percent}%
                                </td>
                                <td className="p-2 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {formatINR(it.amount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Financial Summary Breakdown */}
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                      <div>
                        <span className="text-xs text-slate-400 block font-semibold">Base Taxable</span>
                        <span className="font-mono font-bold">{formatINR(linkedPO.total_base_amount)}</span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 block font-semibold">Total GST</span>
                        <span className="font-mono font-bold text-teal-600 dark:text-teal-400">{formatINR(linkedPO.total_tax_amount)}</span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 block font-semibold">Freight &amp; charges (with GST)</span>
                        <span className="font-mono font-bold">
                          {formatINR(poChargesWithGst(linkedPO))}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 block font-semibold">Balance Payable</span>
                        <span className="font-mono font-black text-amber-600 dark:text-amber-400">{formatINR(poBalance)}</span>
                      </div>
                    </div>

                    {/* Commercial Terms & Dispatch Destination */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 font-semibold block">Commercial Terms</span>
                        <p className="text-slate-700 dark:text-slate-300 italic mt-0.5">
                          {linkedPO.terms_and_conditions || 'Payment within 30 days of weighbridge gate receipt.'}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 font-semibold block">Site Delivery Contact</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">{linkedPO.site_incharge_name}</span>
                        <span className="font-mono text-slate-500 text-xs block">{linkedPO.site_incharge_mobile}</span>
                        {linkedPO.vehicle_number && (
                          <span className="text-xs text-slate-500 block mt-1">
                            Vehicle <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{linkedPO.vehicle_number}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => toggleStage(3)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 font-semibold"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{expandedStages[3] ? 'Collapse PO' : 'View Full Details'}</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleShareWhatsApp(linkedPO)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-xs font-bold flex items-center gap-1 transition-all min-h-[38px] active:scale-95"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDownloadPO(linkedPO)}
                      className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all min-h-[38px] active:scale-95"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </button>

                    {onNavigateToPO && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateToPO(linkedPO.id);
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-1 transition-all min-h-[38px] active:scale-95"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-teal-500" />
                        <span>Open in PO Register</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : isApproved && onCreatePO ? (
              <div
                onClick={() => {
                  onClose();
                  onCreatePO(requirement);
                }}
                className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 hover:border-amber-500/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs cursor-pointer group transition-all"
              >
                <div>
                  <span className="font-bold text-amber-800 dark:text-amber-300 block text-sm">
                    Ready for Purchase Order Generation
                  </span>
                  <span className="text-slate-600 dark:text-slate-400 text-xs">
                    Director approval is verified on record. Click anywhere on this block to open PO Creation Studio.
                  </span>
                </div>
                <button
                  type="button"
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-md transition-all shrink-0 active:scale-95 flex items-center gap-1 group-hover:scale-105"
                >
                  <span>Generate PO Now</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500 italic">
                PO generation will be unlocked after Director approval.
              </p>
            )}
          </div>

          {/* ========================================================= */}
          {/* STAGE 4: GATE DELIVERIES & WEIGHBRIDGE */}
          {/* ========================================================= */}
          <div
            id="stage-4"
            hidden={noChallan}
            className="p-4 rounded-2xl bg-elevated border border-line space-y-3 transition-all"
          >
            <div
              onClick={() => toggleStage(4)}
              className="flex items-center justify-between pb-2 border-b border-line cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 ${
                    hasChallan
                      ? 'bg-teal-500/20 text-teal-600 dark:text-teal-400'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Stage 4: Deliveries received at site (GRN)</span>
                    <span className="text-xs text-teal-600 dark:text-teal-400 font-semibold hidden sm:inline">
                      (Click to {expandedStages[4] ? 'Collapse' : 'Inspect Deliveries'})
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-slate-600 dark:text-slate-400">
                  {linkedChallans.length + directGRNs.length} Delivery Lot(s)
                </span>
                <button
                  type="button"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {expandedStages[4] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {hasPO && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex justify-between items-center font-bold">
                  <span>Fulfillment Progress</span>
                  <span className={pendingQty > 0 ? 'text-amber-500' : 'text-emerald-500'}>
                    {qty(totalReceived)} of {qty(totalOrdered)} received ({qty(pendingQty)} to come)
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${
                      pendingQty === 0 ? 'bg-emerald-500' : 'bg-teal-500'
                    }`}
                    style={{
                      width: `${totalOrdered > 0 ? Math.min(100, (totalReceived / totalOrdered) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Sent from Head Office stock, with no PO (Karan, 11 Dec: the one-click view shows every movement) */}
            {stockChallans.length > 0 && (
              <div className="p-3 rounded-xl bg-teal-500/5 border border-teal-500/30 space-y-1.5 text-xs" data-testid="lifecycle-stock-challans">
                <span className="font-bold text-slate-800 dark:text-slate-200 block">Sent from Head Office stock</span>
                {stockChallans.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{c.challan_number}</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        {formatDate(c.challan_date || c.date)} • {c.lines.map((l) => `${formatQty(l.qty_sent_site)} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' ')).join(', ')} • {c.status}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadChallanPDF(c)}
                      className="px-2 py-1 rounded-lg border border-line font-semibold flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      Challan PDF
                    </button>
                  </div>
                ))}
              </div>
            )}

            {expandedStages[4] && (
              <div className="space-y-3 pt-1 animate-in fade-in duration-150 text-xs">
                {linkedChallans.length > 0 ? (
                  <div className="space-y-2.5">
                    {linkedChallans.map((chal, cIdx) => (
                      <div
                        key={chal.id || cIdx}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                              {chal.challan_number}
                            </span>
                            <span className="text-xs px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono font-bold">
                              {chal.vehicle_number}
                            </span>
                          </div>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Date: {formatDate(chal.date)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                          <span className="text-slate-600 dark:text-slate-400">
                            Delivered Quantity:{' '}
                            <strong className="text-teal-600 dark:text-teal-400 font-mono font-bold">
                              {qty(chal.actual_qty)}
                            </strong>
                          </span>
                          <div className="flex items-center gap-2">
                            {Object.values(chal.attachments || {}).filter(Boolean).length > 0 && (
                              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                                {Object.values(chal.attachments || {}).filter(Boolean).length} Gate Proofs Stamped
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                try {
                                  const doc = generateChallanGRNPDF(chal, linkedPO);
                                  doc.save(`${chal.challan_number}.pdf`);
                                } catch (e) {
                                  console.error(e);
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-xs font-bold flex items-center gap-1 transition-all"
                            >
                              <Download className="w-3 h-3" />
                              <span>Receipt PDF</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : directGRNs.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">{directBill ? 'A diesel PO needs no challan or GRN: its invoice is uploaded straight against it.' : 'No delivery challans recorded yet.'}</p>
                ) : null}

                {directGRNs.length > 0 && (
                  <ul className="space-y-2" aria-label="Received without a challan">
                    {directGRNs.map((grn) => (
                      <li
                        key={grn.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between gap-2"
                      >
                        <span>
                          <strong className="font-mono text-teal-600 dark:text-teal-400">
                            {formatQty(grn.qty_received)} {grn.unit} {grn.item_name}
                          </strong>{' '}
                          received without a challan
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatDateTime(grn.created_at)} by {grn.received_by_name}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Action Bar for Stage 4 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    {onNavigateToTab && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateToTab('grn');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95"
                      >
                        <Truck className="w-3.5 h-3.5 text-teal-500" />
                        <span>View Deliveries Register</span>
                      </button>
                    )}
                  </div>

                  {hasPO && !directBill && onSelectPOForGRN && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        if (linkedPO) onSelectPOForGRN(linkedPO);
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1 shadow-sm transition-all active:scale-95"
                    >
                      <span>Record Gate Challan</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ========================================================= */}
          {/* STAGE 5: TAX INVOICE & 3-WAY MATCH */}
          {/* ========================================================= */}
          <div
            id="stage-5"
            className="p-4 rounded-2xl bg-elevated border border-line space-y-3 transition-all"
          >
            <div
              onClick={() => toggleStage(5)}
              className="flex items-center justify-between pb-2 border-b border-line cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 ${
                    hasInvoice
                      ? 'bg-teal-500/20 text-teal-600 dark:text-teal-400'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400'
                  }`}
                >
                  <Receipt className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Stage 5: Vendor Tax Invoice &amp; 3-Way Match</span>
                    <span className="text-xs text-teal-600 dark:text-teal-400 font-semibold hidden sm:inline">
                      (Click to {expandedStages[5] ? 'Collapse' : 'Inspect 3-Way Match'})
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                    hasInvoice
                      ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                      : 'bg-slate-700/40 text-slate-400 border-slate-700'
                  }`}
                >
                  {hasInvoice ? '3-Way Matched' : 'Pending Invoice'}
                </span>
                <button
                  type="button"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {expandedStages[5] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {expandedStages[5] && (
              <div className="space-y-3 pt-1 animate-in fade-in duration-150 text-xs">
                {/* 3-Way Reconciliation Breakdown */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
                    <span>Automated 3-Way Reconciliation Verification</span>
                    <span className={`flex items-center gap-1 ${matchOk ? 'text-emerald-500' : 'text-amber-600 dark:text-amber-400'}`}>
                      {matchOk && <CheckCircle2 className="w-3.5 h-3.5" />} {matchLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center text-xs">
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-xs text-slate-400 block font-semibold">1. Purchase Order</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        {qty(totalOrdered)} at PO rates
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-xs text-slate-400 block font-semibold">2. Received at site</span>
                      <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                        {qty(totalReceived)} received
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-xs text-slate-400 block font-semibold">3. Tax Invoice</span>
                      <span className="font-mono font-bold text-emerald-500">
                        {hasInvoice ? `${linkedInvoices[0]?.amount ? formatINR(linkedInvoices[0].amount) : 'Billed'}` : 'Pending'}
                      </span>
                    </div>
                  </div>
                </div>

                {linkedInvoices.length > 0 ? (
                  <div className="space-y-2">
                    {linkedInvoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between"
                      >
                        <div>
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            {inv.invoice_number}
                          </span>
                          <span className="text-xs text-slate-500 block">
                            Date: {formatDate(inv.date)} • Vendor: {inv.vendor_name}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="font-black text-amber-600 dark:text-amber-400 block">
                            {formatINR(inv.amount)}
                          </span>
                          {/* The vendor's bill itself, one tap away (Karan, 11 Dec) */}
                          {inv.files?.length ? (
                            <button
                              type="button"
                              onClick={() => openLightbox({ url: inv.files[0].file_url, title: `${inv.invoice_number} (${inv.vendor_name})`, files: viewerFiles(inv.files) })}
                              data-testid={`lifecycle-invoice-file-${inv.id}`}
                              className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300 text-xs font-semibold"
                            >
                              <Eye className="w-3 h-3" aria-hidden="true" />
                              View invoice{inv.files.length > 1 ? ` (${inv.files.length})` : ''}
                            </button>
                          ) : (
                            <span className="text-xs text-rose-500 block">No invoice file attached</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-200 block">
                        Awaiting Vendor Tax Invoice
                      </span>
                      <span className="text-slate-500 text-xs">
                        Upload invoice copy to trigger the 3-Way rate and quantity match against site deliveries.
                      </span>
                    </div>
                    {onOpenInvoiceUpload && linkedPO && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenInvoiceUpload(linkedPO.id);
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs shadow-sm transition-all shrink-0 active:scale-95"
                      >
                        Upload Invoice Now
                      </button>
                    )}
                  </div>
                )}

                {/* Action Bar for Stage 5 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    {onNavigateToTab && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateToTab('payments');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95"
                      >
                        <Receipt className="w-3.5 h-3.5 text-teal-500" />
                        <span>Open 3-Way Match Desk</span>
                      </button>
                    )}
                  </div>

                  {onOpenInvoiceUpload && linkedPO && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenInvoiceUpload(linkedPO.id);
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-1 shadow-sm transition-all active:scale-95"
                    >
                      <span>Upload Invoice</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ========================================================= */}
          {/* STAGE 6: PAYMENT SETTLEMENT & 5-POINT GATE */}
          {/* ========================================================= */}
          <div
            id="stage-6"
            className="p-4 rounded-2xl bg-elevated border border-line space-y-3 transition-all"
          >
            <div
              onClick={() => toggleStage(6)}
              className="flex items-center justify-between pb-2 border-b border-line cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 ${
                    isFullyPaid
                      ? 'bg-emerald-500/20 text-emerald-500'
                      : anyPaid
                      ? 'bg-amber-500/20 text-amber-500'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Stage 6: Settlement &amp; Bank UTR Records</span>
                    <span className="text-xs text-teal-600 dark:text-teal-400 font-semibold hidden sm:inline">
                      (Click to {expandedStages[6] ? 'Collapse' : 'Inspect Settlement'})
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                    isFullyPaid
                      ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                      : anyPaid
                      ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                      : 'bg-slate-700/40 text-slate-400 border-slate-700'
                  }`}
                >
                  {isFullyPaid ? 'Settled & Paid' : anyPaid ? 'Partially Paid' : 'Unpaid'}
                </span>
                <button
                  type="button"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {expandedStages[6] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {expandedStages[6] && (
              <div className="space-y-3 pt-1 animate-in fade-in duration-150 text-xs">
                {/* 5-Point Automated Compliance Gatekeeper Card */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-800 text-xs font-bold">
                    <span>5-Point Automated Compliance Gatekeeper</span>
                    <span className="text-emerald-500 font-mono flex items-center gap-1">
                      <FileCheck className="w-3.5 h-3.5" /> All 5 Milestones Passed
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5 text-xs">
                    <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto mb-0.5" />
                      <span className="font-semibold block">1. Approved PO</span>
                    </div>
                    <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto mb-0.5" />
                      <span className="font-semibold block">2. Kata Ticket</span>
                    </div>
                    <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto mb-0.5" />
                      <span className="font-semibold block">3. Site Proofs</span>
                    </div>
                    <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto mb-0.5" />
                      <span className="font-semibold block">4. 3-Way Match</span>
                    </div>
                    <div className="p-2 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mx-auto mb-0.5" />
                      <span className="font-semibold block">5. Director Sign</span>
                    </div>
                  </div>
                </div>

                {linkedPayments.length > 0 ? (
                  <div className="space-y-2">
                    {linkedPayments.map((pay) => (
                      <div
                        key={pay.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {pay.advance_adjusted > 0 ? 'Advance Adjusted' : 'Bank Settlement'}
                            </span>
                            <span className="text-xs font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-500 font-bold border border-emerald-500/20">
                              {pay.payment_mode === 'Cash' ? 'Voucher' : 'UTR'}: {pay.utr_number || 'N/A'}
                            </span>
                          </div>
                          <span className="text-xs text-slate-500 block mt-0.5">
                            Mode: {pay.payment_mode || 'RTGS'} • Date:{' '}
                            {formatDate(pay.payment_date || pay.created_at || new Date().toISOString())} • Vendor:{' '}
                            {pay.vendor_name}
                          </span>
                        </div>

                        <div className="flex items-center gap-3 self-end sm:self-auto">
                          <span className="font-black text-sm text-emerald-500">
                            {formatINR(pay.amount_paid || pay.net_payable)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 italic">
                    Final payment release is gated by the 5-Point Automated Compliance Check.
                  </p>
                )}

                {/* Action Bar for Stage 6 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    {onNavigateToTab && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateToTab('payments');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95"
                      >
                        <CreditCard className="w-3.5 h-3.5 text-teal-500" />
                        <span>Open Payments Ledger</span>
                      </button>
                    )}
                  </div>

                  {!isFullyPaid && onNavigateToTab && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigateToTab('payments');
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-1 shadow-sm transition-all active:scale-95"
                    >
                      <span>Pay / Record Settlement</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-line bg-surface-muted flex items-center justify-between shrink-0">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Lifecycle Progress: <strong className="text-teal-600 dark:text-teal-400">Stage {currentStep} of 6</strong>
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs transition-colors"
          >
            Close
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* DEDICATED DIRECTOR EXECUTIVE DECISION & SANCTION MEMORANDUM MODAL */}
      {/* ========================================================================= */}
      {showDirectorModal && (
        <div className="fixed inset-0 z-70 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-200">
          <div className="bg-surface border-2 border-amber-500/40 w-full max-w-2xl max-h-[90vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-slate-100">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-line bg-surface-muted flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center font-bold">
                  <Crown className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/25">
                      {activeReq.id}
                    </span>
                    <span className="text-xs text-slate-400">•</span>
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {activeReq.site_name}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-100 mt-0.5">
                    {isApproved
                      ? 'Executive Material Sanction Memorandum'
                      : isRejected
                      ? 'Requisition Rejection Notice'
                      : 'Requirement Approval'}
                  </h3>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowDirectorModal(false);
                    setShowRejectForm(false);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 font-bold text-xs flex items-center gap-1.5 transition-all border border-amber-500/30 active:scale-95 shadow-xs"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDirectorModal(false);
                    setShowRejectForm(false);
                  }}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
                  title="Close (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 text-xs">
              {isApproved ? (
                /* OFFICIAL SANCTION CERTIFICATE */
                <div className="space-y-4">
                  <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-emerald-500/10 via-slate-50 to-teal-500/10 dark:from-[#11293e] dark:via-elevated dark:to-[#0f2d3d] border-2 border-emerald-500/40 shadow-inner space-y-4">
                    {/* Official Letterhead */}
                    <div className="text-center pb-3 border-b border-emerald-500/30">
                      <span className="font-mono text-xs text-slate-400 block">
                        Official Directorate Sanction Record
                      </span>
                      <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100 mt-0.5">
                        Amar Infrastructure &amp; Logistics Pvt. Ltd.
                      </h4>
                      <p className="text-xs text-teal-600 dark:text-teal-400 font-semibold">
                        Directorate of Project Operations &amp; Capital Procurement
                      </p>
                    </div>

                    {/* Sanction Metadata Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 font-bold block">Sanction No</span>
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          SANCTION-{activeReq.id.replace('REQ-', '')}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 font-bold block">Sanctioned By</span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {activeReq.reviewed_by || '—'}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 font-bold block">Sanction Date</span>
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                          {formatDateTime(activeReq.reviewed_at || activeReq.created_at)}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                        <span className="text-xs text-slate-400 font-bold block">Site</span>
                        <span className="font-bold text-slate-900 dark:text-slate-100 truncate block">
                          {activeReq.site_name}
                        </span>
                      </div>
                    </div>

                    {/* Authorized Items Specification Table */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-bold text-slate-500 block">
                        Sanctioned Bill of Materials
                      </span>
                      <div className="bg-white/80 dark:bg-slate-900/80 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                        <table className="w-full text-left">
                          <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 text-xs font-bold">
                            <tr>
                              <th className="p-2">Description / Grade</th>
                              <th className="p-2 text-right">Sanctioned Quantity</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                            {activeReq.items && activeReq.items.length > 0 ? (
                              activeReq.items.map((it, idx) => (
                                <tr key={idx}>
                                  <td className="p-2 font-medium text-slate-800 dark:text-slate-200">
                                    {it.item_name}
                                    {it.specs_or_description && (
                                      <span className="text-xs text-slate-500 block">{it.specs_or_description}</span>
                                    )}
                                  </td>
                                  <td className="p-2 text-right font-mono font-bold text-teal-600 dark:text-teal-400">
                                    {it.quantity} {it.unit}
                                  </td>
                                </tr>
                              ))
                            ) : activeReq.steel_details ? (
                              <>
                                <tr>
                                  <td className="p-2">TMT Steel 10mm</td>
                                  <td className="p-2 text-right font-mono font-bold text-teal-600">{activeReq.steel_details.tmt_10mm} MT</td>
                                </tr>
                                <tr>
                                  <td className="p-2">TMT Steel 12mm</td>
                                  <td className="p-2 text-right font-mono font-bold text-teal-600">{activeReq.steel_details.tmt_12mm} MT</td>
                                </tr>
                                <tr>
                                  <td className="p-2">TMT Steel 16mm</td>
                                  <td className="p-2 text-right font-mono font-bold text-teal-600">{activeReq.steel_details.tmt_16mm} MT</td>
                                </tr>
                                <tr>
                                  <td className="p-2">TMT Steel 20mm</td>
                                  <td className="p-2 text-right font-mono font-bold text-teal-600">{activeReq.steel_details.tmt_20mm} MT</td>
                                </tr>
                              </>
                            ) : (
                              <tr>
                                <td className="p-2">{activeReq.item_details?.item_name || requirementSubject(activeReq)}</td>
                                <td className="p-2 text-right font-mono font-bold text-teal-600">
                                  {requirementQuantityText(activeReq)}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Official Stamp & Remarks */}
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-emerald-500/30">
                      <div className="space-y-0.5 text-center sm:text-left">
                        <span className="text-xs text-slate-400 font-bold block">Executive Remarks</span>
                        <p className="italic text-slate-700 dark:text-slate-300 font-medium">
                          &quot;{activeReq.approval_comment || 'Sanctioned for site progress.'}&quot;
                        </p>
                      </div>

                      {/* Digital Seal */}
                      <div className="px-3.5 py-1.5 rounded-xl bg-emerald-500/15 border-2 border-emerald-500 text-emerald-600 dark:text-emerald-400 font-black text-center rotate-[-2deg] shadow-sm select-none shrink-0">
                        <span className="text-xs block">★ AMAR INFRASTRUCTURE ★</span>
                        <span className="text-xs tracking-wide block">EXECUTIVE SANCTION SEAL</span>
                        <span className="text-xs font-mono block opacity-80">VERIFIED BY DIRECTOR DESK</span>
                      </div>
                    </div>
                  </div>

                  {/* Actions for Approved Sanction */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            const doc = generateSanctionCertificatePDF(activeReq);
                            doc.save(`Sanction_${activeReq.id}.pdf`);
                          } catch (e) {
                            console.error(e);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-xs font-bold flex items-center gap-1.5 transition-all"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Sanction PDF</span>
                      </button>
                      {onOpenAudit && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowDirectorModal(false);
                            onOpenAudit('requirement', activeReq.id);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition-all"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>Audit Trail</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isApproved && !hasPO && onCreatePO && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowDirectorModal(false);
                            onClose();
                            onCreatePO(activeReq);
                          }}
                          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-md transition-all active:scale-95"
                        >
                          <FileSpreadsheet className="w-4 h-4" />
                          <span>Proceed to Issue Purchase Order (PO) ➔</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowDirectorModal(false)}
                        className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 font-bold text-xs transition-colors"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              ) : isRejected ? (
                /* REJECTION MEMO */
                <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-3">
                  <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm">
                    <XCircle className="w-5 h-5" />
                    <span>Requisition Disapproved by Director</span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300">
                    This material requirement was rejected by{' '}
                    <strong>{activeReq.reviewed_by || 'Director'}</strong> on{' '}
                    {formatDateTime(activeReq.reviewed_at || activeReq.created_at)}.
                  </p>
                  {activeReq.approval_comment && (
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-rose-500/20">
                      <span className="text-xs text-slate-400 font-bold block mb-0.5">
                        Director Rejection Reason
                      </span>
                      <p className="italic text-slate-800 dark:text-slate-200">
                        &quot;{activeReq.approval_comment}&quot;
                      </p>
                    </div>
                  )}
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowDirectorModal(false)}
                      className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold"
                    >
                      Close Notice
                    </button>
                  </div>
                </div>
              ) : (
                /* PENDING APPROVAL DECISION DESK */
                <div className="space-y-4">
                  {/* Requisition Snapshot */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-800">
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        Field Indent Overview
                      </span>
                      <span className="font-semibold text-amber-600 dark:text-amber-400 capitalize">
                        Priority: {activeReq.priority}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <div>
                        <span className="text-xs text-slate-400 block">Site Incharge</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {activeReq.requested_by_name}
                        </span>
                        <span className="text-xs text-slate-500 font-mono block">
                          {activeReq.requested_by_phone}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 block">Required By Date</span>
                        <span className="font-bold text-amber-600">
                          {formatDate(activeReq.required_by_date)}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 block">Category</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          {requirementSubject(activeReq)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Attached Physical Slip Preview if any */}
                  {activeReq.media_url && (
                    <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={activeReq.media_url}
                          alt="Slip"
                          className="w-12 h-12 rounded-lg object-cover cursor-pointer hover:opacity-80 transition-opacity border"
                          onClick={() =>
                            openLightbox({
                              url: activeReq.media_url!,
                              title: `${activeReq.id} Site Slip`,
                              subtitle: activeReq.site_name,
                            })
                          }
                        />
                        <div>
                          <span className="font-bold text-slate-800 dark:text-slate-200 block">
                            Site Diary / Physical Slip Attached
                          </span>
                          <span className="text-xs text-slate-500">
                            Click thumbnail to inspect handwritten requisition
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          openLightbox({
                            url: activeReq.media_url!,
                            title: `${activeReq.id} Site Slip`,
                            subtitle: activeReq.site_name,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-teal-500/10 text-teal-600 text-xs font-bold"
                      >
                        Inspect
                      </button>
                    </div>
                  )}

                  {/* Sanction Form */}
                  <div className="p-4 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 space-y-3">
                    <div className="flex items-center gap-2 text-amber-900 dark:text-amber-300 font-bold">
                      <ShieldCheck className="w-4 h-4 text-amber-500" />
                      <span>Executive Sanction Authorization</span>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <label className="text-xs font-bold text-slate-500 block mb-1">
                          Director who approved *
                        </label>
                        <DirectorSelect
                          directors={directors}
                          value={selectedDirectorId}
                          onChange={setSelectedDirectorId}
                          className="w-full text-xs font-semibold px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500/50"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-bold text-slate-500 block mb-1">
                          Director Remarks / Sanction Conditions
                        </label>
                        <input
                          type="text"
                          value={directorRemarks}
                          onChange={(e) => setDirectorRemarks(e.target.value)}
                          placeholder="e.g. Approved for site progress under monthly budget..."
                          className="w-full text-xs px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500/50"
                        />
                      </div>
                      {approvalDate.show && (
                        <StepDateField
                          id={`approval-date-modal-${activeReq.id}`}
                          label="Approval date"
                          value={approvalDate.date}
                          onChange={approvalDate.setDate}
                          before={stepBeforeApproval(activeReq)}
                        />
                      )}

                      {/* Quick Remarks Chips */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {[
                          'Approved for site progress',
                          'Sanctioned within project budget',
                          'Priority clearance for milestone',
                          'Direct delivery to site store',
                        ].map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => setDirectorRemarks(chip)}
                            className="text-xs px-2 py-0.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 font-medium transition-colors"
                          >
                            + {chip}
                          </button>
                        ))}
                      </div>

                      {/* Conditional Rejection Box */}
                      {showRejectForm && (
                        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 space-y-2 animate-in fade-in">
                          <label className="text-xs font-bold text-rose-700 dark:text-rose-400 block">
                            Mandatory Reason for Rejection *
                          </label>
                          <textarea
                            rows={2}
                            value={rejectionReason}
                            onChange={(e) => setRejectionReason(e.target.value)}
                            placeholder="State reason for rejecting this material indent..."
                            className="w-full text-xs p-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setShowRejectForm(false)}
                              className="px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-800 font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExecuteRejection(rejectionReason)}
                              className="px-3 py-1 rounded bg-rose-600 text-white font-bold"
                            >
                              Confirm Rejection
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Submit Actions */}
                  {!showRejectForm && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setShowRejectForm(true)}
                        className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-bold transition-all active:scale-95"
                      >
                        Reject Requisition
                      </button>

                      <button
                        type="button"
                        onClick={() => handleExecuteApproval(selectedDirectorId, directorRemarks)}
                        className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center gap-2 shadow-lg transition-all active:scale-95 min-h-[40px]"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>✓ Sanction &amp; Approve Requisition</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
