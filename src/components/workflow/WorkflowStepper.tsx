'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { Check, ClipboardList, UserCheck, FileSpreadsheet, Truck, FileUp, CreditCard } from 'lucide-react';

import { useAuth } from '@/context/AuthContext';
import { dbStore } from '@/lib/db-store';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';

export type WorkflowStepId = 'requirement' | 'approval' | 'po' | 'challan' | 'invoice' | 'payment';

export interface WorkflowStepperProps {
  currentStep: WorkflowStepId;
  stepStatuses?: Partial<Record<WorkflowStepId, 'pending' | 'in_progress' | 'completed' | 'rejected'>>;
  compact?: boolean;
}

const STEPS: { id: WorkflowStepId; label: string; shortLabel: string; icon: React.ElementType }[] = [
  { id: 'requirement', label: 'Requirement', shortLabel: 'Request', icon: ClipboardList },
  { id: 'approval', label: 'Approval', shortLabel: 'Approve', icon: UserCheck },
  { id: 'po', label: 'PO', shortLabel: 'PO', icon: FileSpreadsheet },
  { id: 'challan', label: 'Challan (Delivery)', shortLabel: 'Challan', icon: Truck },
  { id: 'invoice', label: 'Invoice Upload', shortLabel: 'Invoice', icon: FileUp },
  { id: 'payment', label: 'Payment', shortLabel: 'Payment', icon: CreditCard },
];

export function WorkflowStepper({ currentStep, stepStatuses = {}, compact = false }: WorkflowStepperProps) {
  const { currentUser } = useAuth();
  // The person who buys only diesel has no challan step (Karan, 25 Dec)
  const noChallan = buysOnlyDiesel(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const steps = noChallan ? STEPS.filter((s) => s.id !== 'challan') : STEPS;
  const currentIndex = Math.max(0, steps.findIndex((s) => s.id === currentStep));
  const progressPercent = (currentIndex / (steps.length - 1)) * 100;

  return (
    <div className={`hidden sm:block w-full py-3 px-2 sm:px-4 bg-slate-50/80 dark:bg-surface/70 rounded-xl border border-slate-200/80 dark:border-line/80 ${compact ? 'py-2' : 'py-3'}`}>
      <div className="relative flex items-center justify-between max-w-4xl mx-auto">
        {/* Background Track */}
        <div className="absolute top-1/2 left-0 right-0 h-1 -translate-y-1/2 bg-slate-200 dark:bg-line z-0 mx-4" />

        {/* Animated Progress Line */}
        <motion.div
          className="absolute top-1/2 left-0 h-1 -translate-y-1/2 bg-teal-600 dark:bg-teal-400 z-0 mx-4"
          initial={false}
          animate={{ width: `calc(${progressPercent}% * 0.92)` }}
          transition={{ duration: 0.5, ease: 'easeInOut' }}
        />

        {/* Step Nodes */}
        {steps.map((step, idx) => {
          const isCompleted = idx < currentIndex || stepStatuses[step.id] === 'completed';
          const isCurrent = idx === currentIndex;

          return (
            <div key={step.id} className="relative z-10 flex flex-col items-center">
              <motion.div
                initial={false}
                animate={{
                  scale: isCurrent ? 1.15 : 1,
                  backgroundColor: isCompleted
                    ? 'rgb(15 118 110)' // teal-700
                    : isCurrent
                    ? 'rgb(45 212 191)' // teal-400
                    : 'rgb(226 232 240)', // slate-200
                }}
                transition={{ duration: 0.3 }}
                className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center shadow-md text-xs font-bold transition-colors ${
                  isCompleted
                    ? 'text-white'
                    : isCurrent
                    ? 'text-slate-950 font-black ring-4 ring-teal-500/20 dark:ring-teal-400/30'
                    : 'text-slate-500 dark:text-slate-400 dark:bg-elevated'
                }`}
              >
                {isCompleted ? (
                  <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
                ) : (
                  <span>{idx + 1}</span>
                )}
              </motion.div>

              {!compact && (
                <span
                  className={`mt-1.5 text-xs text-center font-medium max-w-[56px] sm:max-w-[85px] leading-tight break-words ${
                    isCurrent
                      ? 'font-bold text-teal-700 dark:text-teal-300'
                      : isCompleted
                      ? 'text-slate-700 dark:text-slate-300'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  <span className="sm:hidden">{step.shortLabel}</span>
                  <span className="hidden sm:inline">{step.label}</span>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

