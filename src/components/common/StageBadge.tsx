'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import { stageTone, type LifecycleRecords, type RequirementStage, type StageTone } from '@/lib/lifecycle';

const TONE_CLASSES: Record<StageTone, string> = {
  neutral: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30',
  info: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30',
  warning: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  success: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  danger: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
};

/** Everything the lifecycle stage of a requirement or PO is derived from. */
export function getLifecycleRecords(): LifecycleRecords {
  return {
    challans: dbStore.getChallans(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
  };
}

export function StageBadge({ stage }: { stage: RequirementStage }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${TONE_CLASSES[stageTone(stage)]}`}
    >
      {stage}
    </span>
  );
}
