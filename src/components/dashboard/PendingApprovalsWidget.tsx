'use client';

import React, { useState, useEffect } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { SiteRequirement, PaymentRecord, SiteMaster, UserProfile } from '@/types';
import { formatINR, playChime } from '@/lib/utils';
import {
  Check,
  X,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { requirementQuantityText } from '@/lib/requirement-quantity';
import { awaitsPaymentApproval } from '@/lib/finance';
import { requirementDateOf } from '@/lib/requirement-date';
import { dateColumn, sortRows } from '@/lib/list-sort';
import { requirementSubject } from '@/lib/purchase-person';
import { roleName } from '@/lib/role-name';

// Each section of the widget lists its newest item first.
const SITE_NEWEST = dateColumn<SiteMaster>('date', 'Date', (site) => site.requested_at ?? site.approved_at);
// The requirement's own date, then the moment it was entered, so the same day keeps the latest on top
const REQUIREMENT_NEWEST = dateColumn<SiteRequirement>('date', 'Date', (req) => `${requirementDateOf(req)} ${req.created_at ?? ''}`);
const PAYMENT_NEWEST = dateColumn<PaymentRecord>('date', 'Date', (pay) => pay.created_at);
// An account has no created date: `updated_at` is set when it registers (and on each later change).
const USER_NEWEST = dateColumn<UserProfile>('date', 'Date', (u) => u.updated_at ?? u.approved_at);

interface PendingApprovalsWidgetProps {
  onOpenRequirement: (req: SiteRequirement) => void;
  onOpenPayment: (pay: PaymentRecord) => void;
  onOpenAddSite?: () => void;
  selectedSiteId?: string;
}

export function PendingApprovalsWidget({
  onOpenRequirement,
  onOpenPayment,
  onOpenAddSite,
  selectedSiteId,
}: PendingApprovalsWidgetProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const [, setTick] = useState(0);
  const [rejectingSiteId, setRejectingSiteId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    return dbStore.subscribe(() => setTick((v) => v + 1));
  }, []);

  const pendingRequirements = sortRows(
    currentUser.role === 'purchase_head' || currentUser.role === 'director'
      ? dbStore.getRequirements(selectedSiteId).filter((r) => r.status === 'Submitted')
      : [],
    REQUIREMENT_NEWEST,
    'desc'
  );

  // Payments to approve: the vendor's invoice is in. One still waiting for its invoice is not up for approval yet.
  const pendingPayments = sortRows(dbStore.getPayments(selectedSiteId).filter(awaitsPaymentApproval), PAYMENT_NEWEST, 'desc');

  // Pending expandable sites (visible to Director for approval)
  const pendingSites = sortRows(currentUser.role === 'director' ? dbStore.getPendingSites() : [], SITE_NEWEST, 'desc');

  // Pending new user accounts (Site Engineer & Purchase Head -> Director; Purchase Associate -> Director or Purchase Head)
  const pendingUsers = sortRows(dbStore.getPendingUsersForRole(currentUser.role), USER_NEWEST, 'desc');

  const totalPending =
    pendingRequirements.length + pendingPayments.length + pendingSites.length + pendingUsers.length;

  if (totalPending === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 text-center text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2 shadow-sm">
        <Check className="w-4 h-4 text-emerald-500 stroke-[3]" />
        <span className="text-xs font-semibold">All approvals up to date. Zero bottlenecks.</span>
      </div>
    );
  }

  const handleQuickApproveReq = (e: React.MouseEvent, req: SiteRequirement) => {
    e.stopPropagation();
    playChime('approve');
    dbStore.updateRequirementStatus(
      req.id,
      'Approved',
      'Approved inline from Executive Dashboard',
      currentUser.name,
      currentUser.role
    );
  };

  const handleQuickRejectReq = (e: React.MouseEvent, req: SiteRequirement) => {
    e.stopPropagation();
    playChime('reject');
    dbStore.updateRequirementStatus(
      req.id,
      'Rejected',
      'Rejected inline from Executive Dashboard',
      currentUser.name,
      currentUser.role
    );
  };

  const handleQuickApprovePay = (e: React.MouseEvent, pay: PaymentRecord) => {
    e.stopPropagation();
    playChime('approve');
    dbStore.approvePayment(pay.id, currentUser.name, currentUser.role);
  };

  const handleQuickApproveSite = (e: React.MouseEvent, siteId: string) => {
    e.stopPropagation();
    playChime('approve');
    try {
      confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    } catch {}
    dbStore.approveSite(siteId, currentUser.name);
  };

  const handleConfirmRejectSite = (e: React.MouseEvent, siteId: string) => {
    e.stopPropagation();
    playChime('notification');
    dbStore.rejectSite(siteId, currentUser.name, rejectReason.trim() || 'Declined by administrator');
    setRejectingSiteId(null);
    setRejectReason('');
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-amber-500/30 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3.5">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-ping" />
          <h3 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-slate-100">
            {t('pending_approvals')} ({totalPending})
          </h3>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400">Inline One-Click Decision</span>
      </div>

      <div className="space-y-2.5">
        {/* Pending Sites Awaiting Admin Approval */}
        {pendingSites.map((site) => (
          <div
            key={site.id}
            onClick={() => onOpenAddSite && onOpenAddSite()}
            className="p-3 rounded-2xl bg-amber-500/5 dark:bg-amber-950/20 border border-amber-500/40 hover:border-amber-500 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer group active:scale-[0.99]"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-black text-amber-950 dark:text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/30">
                  {site.code}
                </span>
                <span className="font-bold text-slate-900 dark:text-slate-100 text-xs">
                  New site proposal
                </span>
                <span className="text-xs font-black bg-amber-500 text-slate-950 px-1.5 py-0.5 rounded">
                  Admin Sign-off Required
                </span>
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-200">{site.name}</span>
                <span>•</span>
                <span>{site.state}</span>
                <span>•</span>
                <span>Proposed by: {site.requested_by_name || 'Project Team'}</span>
                <span>•</span>
                <span className="text-amber-600 dark:text-amber-400 font-bold">
                  Budget: {formatINR(site.allocated_budget)}
                </span>
              </div>
            </div>

            {/* Quick Actions */}
            {rejectingSiteId === site.id ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex flex-wrap items-center gap-1.5 self-end sm:self-auto"
              >
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Decline reason..."
                  className="h-8 px-2.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setRejectingSiteId(null)}
                  className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={(e) => handleConfirmRejectSite(e, site.id)}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold"
                >
                  Confirm
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRejectingSiteId(site.id);
                    setRejectReason('');
                  }}
                  className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold transition-all min-h-[38px] min-w-[38px] flex items-center justify-center active:scale-95"
                  title="Decline Site"
                >
                  <X className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => handleQuickApproveSite(e, site.id)}
                  className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-all shadow min-h-[38px] flex items-center gap-1 active:scale-95"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  <span>Approve & Activate Site</span>
                </button>
              </div>
            )}
          </div>
        ))}

        {/* Pending Requirements */}
        {pendingRequirements.map((req) => (
          <div
            key={req.id}
            onClick={() => onOpenRequirement(req)}
            className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-amber-500/40 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer group active:scale-[0.99]"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
                  {req.id}
                </span>
                <span className="font-bold text-slate-900 dark:text-slate-200 text-xs">{requirementSubject(req)}</span>
                {req.priority === 'urgent' && (
                  <span className="text-xs font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 px-1.5 py-0.5 rounded border border-rose-500/30">
                    Urgent
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span>{req.site_name}</span>
                <span>•</span>
                <span>By: {req.requested_by_name}</span>
                <span>•</span>
                <span className="text-amber-600 dark:text-amber-400 font-semibold">
                  {requirementQuantityText(req)}
                </span>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center gap-1.5 self-end sm:self-auto">
              <button
                onClick={(e) => handleQuickRejectReq(e, req)}
                className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold transition-all min-h-[38px] min-w-[38px] flex items-center justify-center active:scale-95"
                title="Reject"
              >
                <X className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => handleQuickApproveReq(e, req)}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow min-h-[38px] flex items-center gap-1 active:scale-95"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
                <span>Approve</span>
              </button>
            </div>
          </div>
        ))}

        {/* Pending Payments */}
        {pendingPayments.map((pay) => (
          <div
            key={pay.id}
            onClick={() => onOpenPayment(pay)}
            className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-purple-500/40 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer group active:scale-[0.99]"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-500/10 px-1.5 py-0.5 rounded border border-purple-500/20">
                  {pay.id}
                </span>
                <span className="font-bold text-slate-900 dark:text-slate-200 text-xs">Payment Release</span>
                <span className="text-xs text-slate-500">PO: {pay.po_number}</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span>{pay.site_name}</span>
                <span>•</span>
                <span>Vendor: {pay.vendor_name}</span>
                <span>•</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">{formatINR(pay.amount_to_pay)}</span>
              </div>
            </div>

            {/* Quick Action */}
            <div className="self-end sm:self-auto">
              {!dbStore.isViewOnlyDevice() && (
<button
                onClick={(e) => handleQuickApprovePay(e, pay)}
                className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow min-h-[38px] flex items-center gap-1 active:scale-95"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
                <span>Authorise Payment</span>
              </button>
)}
            </div>
          </div>
        ))}

        {/* Pending New User Account Approvals */}
        {pendingUsers.map((u) => (
          <div
            key={u.id}
            className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-teal-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-xs font-bold capitalize bg-teal-500/15 text-teal-600 dark:text-teal-400 border border-teal-500/30">
                  New User • {roleName(u.role)}
                </span>
                <span className="font-bold text-slate-900 dark:text-slate-100 text-xs">{u.name}</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                Contact: {u.phone}
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <button
                type="button"
                onClick={() => {
                  playChime('reject');
                  dbStore.rejectUser(u.id, currentUser.name, currentUser.role);
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1 active:scale-95"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reject</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playChime('approve');
                  dbStore.approveUser(u.id, currentUser.name, currentUser.role);
                }}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
                <span>Approve User</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

