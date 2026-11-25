'use client';

import React from 'react';
import { useAuth } from '@/context/AuthContext';
import { dbStore } from '@/lib/db-store';
import {
  Crown,
  ShoppingBag,
  HardHat,
  Receipt,
  Plus,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
} from 'lucide-react';
import { ActiveTab } from './BottomNav';

interface RoleContextBannerProps {
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenCreateRequirement?: () => void;
  onOpenCreatePO?: () => void;
}

export function RoleContextBanner({
  onNavigateTab,
  onOpenCreateRequirement,
  onOpenCreatePO,
}: RoleContextBannerProps) {
  const { currentUser } = useAuth();

  const requirements = dbStore.getRequirements(currentUser.site_id);
  const pendingDirectorReqs = requirements.filter((r) => r.status === 'Submitted');
  const approvedReqsAwaitingPO = requirements.filter((r) => r.status === 'Approved' && !r.po_id);

  const payments = dbStore.getPayments(currentUser.site_id);
  const pendingPayments = payments.filter((p) => p.status === 'Pending' || p.status === 'Approved');

  const getRoleConfig = () => {
    switch (currentUser.role) {
      case 'director':
        return {
          icon: <Crown className="w-4 h-4 text-amber-500" />,
          badgeColor: 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30',
          roleTitle: 'Director / Owner (Executive Command)',
          subtext: `Full multi-site authority • ${pendingDirectorReqs.length} requisitions & ${pendingPayments.length} payments pending review`,
          actionLabel: pendingDirectorReqs.length > 0 ? `Review Approvals (${pendingDirectorReqs.length})` : 'Executive Overview',
          actionTab: pendingDirectorReqs.length > 0 ? ('requirements' as ActiveTab) : ('dashboard' as ActiveTab),
          actionIcon: <AlertCircle className="w-3.5 h-3.5" />,
          isPrimaryCta: pendingDirectorReqs.length > 0,
        };
      case 'purchaser':
        return {
          icon: <ShoppingBag className="w-4 h-4 text-blue-500" />,
          badgeColor: 'bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30',
          roleTitle: 'Authorised Purchaser (Procurement)',
          subtext: `${approvedReqsAwaitingPO.length} approved requisitions ready for PO issuance • ${payments.length} vendors active`,
          actionLabel: onOpenCreatePO ? 'Create Purchase Order' : 'View PO Cart',
          actionTab: 'pos' as ActiveTab,
          actionIcon: <Plus className="w-3.5 h-3.5" />,
          isPrimaryCta: true,
          customAction: onOpenCreatePO,
        };
      case 'site_engineer':
        return {
          icon: <HardHat className="w-4 h-4 text-emerald-500" />,
          badgeColor: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
          roleTitle: 'Site Incharge / Field Engineer',
          subtext: `${currentUser.site_name || 'Assigned Site'} • Multi-modal entry (Typed, Voice & Kata Slips)`,
          actionLabel: onOpenCreateRequirement ? '+ Raise Requirement' : 'New Requirement',
          actionTab: 'requirements' as ActiveTab,
          actionIcon: <Plus className="w-3.5 h-3.5" />,
          isPrimaryCta: true,
          customAction: onOpenCreateRequirement,
        };
      case 'store_accounts':
        return {
          icon: <Receipt className="w-4 h-4 text-purple-500" />,
          badgeColor: 'bg-purple-500/15 text-purple-700 dark:text-purple-400 border-purple-500/30',
          roleTitle: 'Store & Accounts (Audit & Ledger)',
          subtext: `Reconciliation desk • ${pendingPayments.length} invoices awaiting 3-way match & UTR entry`,
          actionLabel: 'Verify 3-Way Match',
          actionTab: 'payments' as ActiveTab,
          actionIcon: <CheckCircle2 className="w-3.5 h-3.5" />,
          isPrimaryCta: pendingPayments.length > 0,
        };
      case 'project_manager':
        return {
          icon: <HardHat className="w-4 h-4 text-teal-500" />,
          badgeColor: 'bg-teal-500/15 text-teal-700 dark:text-teal-400 border-teal-500/30',
          roleTitle: 'Project Manager (Operations)',
          subtext: `Site milestone oversight • ${pendingDirectorReqs.length} material indents pending`,
          actionLabel: 'Review Site Indents',
          actionTab: 'requirements' as ActiveTab,
          actionIcon: <ArrowRight className="w-3.5 h-3.5" />,
          isPrimaryCta: true,
        };
    }
  };

  const config = getRoleConfig();

  return (
    <div className="bg-white/80 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800/80 px-3 sm:px-6 py-2 select-none backdrop-blur-md">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        {/* Left: Role Info & Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
            {config.icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-extrabold text-xs text-slate-900 dark:text-slate-100">
                {currentUser.name}
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${config.badgeColor}`}
              >
                {config.roleTitle}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {config.subtext}
            </p>
          </div>
        </div>

        {/* Right: Quick Action Tailored to Role */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => {
              if (config.customAction) {
                config.customAction();
              } else {
                onNavigateTab(config.actionTab);
              }
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 shadow-sm min-h-[34px] ${
              config.isPrimaryCta
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-black'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white border border-slate-200 dark:border-slate-700'
            }`}
          >
            {config.actionIcon}
            <span>{config.actionLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

