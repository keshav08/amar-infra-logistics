'use client';

import React, { useState } from 'react';
import { isViewOnly } from '@/lib/view-only';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { isAdvanceOpen } from '@/lib/finance';
import { formatDate, formatINR, playChime } from '@/lib/utils';
import type { AdvancePaymentRecord, PurchaseOrder } from '@/types';
import { Banknote, CheckCircle2, XCircle } from 'lucide-react';
import { AdvancePayForm } from './AdvancePayForm';
import { RecordAdvanceForm } from './RecordAdvanceForm';

const STAGES_TAKING_ADVANCE: PurchaseOrder['status'][] = ['Pending Approval', 'Issued', 'Partially Received'];

const inputClass =
  'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100';
const primaryButton =
  'px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1 active:scale-95 disabled:opacity-50';
const quietButton =
  'px-3 py-1.5 rounded-xl border border-line text-slate-700 dark:text-slate-300 text-xs font-semibold active:scale-95';

function statusLine(advance: AdvancePaymentRecord): { text: string; tone: string } {
  switch (advance.status) {
    case 'Requested':
      return { text: `Waiting for the Director, asked by ${advance.requested_by_name ?? 'the purchase team'}`, tone: 'text-amber-700 dark:text-amber-400' };
    case 'Approved':
      return { text: `Approved by ${advance.approved_by_name ?? 'the Director'}: to pay`, tone: 'text-teal-700 dark:text-teal-300' };
    case 'Rejected':
      return { text: `Rejected by ${advance.rejected_by_name ?? 'the Director'}: ${advance.rejected_reason ?? ''}`, tone: 'text-rose-600 dark:text-rose-400' };
    case 'Closed':
      return { text: advance.closed_reason ?? 'Closed: not paid before the bill came.', tone: 'text-slate-500 dark:text-slate-400' };
    default: {
      const day = advance.paid_on || advance.paid_at;
      return {
        text: `Paid${day ? ` ${formatDate(day)}` : ''}${advance.utr_reference ? `, UTR ${advance.utr_reference}` : ''}${
          advance.approved_by_name ? `, approved by ${advance.approved_by_name}` : ''
        }`,
        tone: 'text-emerald-700 dark:text-emerald-400',
      };
    }
  }
}

/**
 * The advances on one PO. An advance is recorded once (client 11 Dec, item 1): an amount or a percentage of the PO
 * value, the Director who approved it, and whether it is paid already or to be paid. One to be paid is paid here or in
 * Payments. An older advance still asked for waits for the Director to approve or reject it. A paid advance comes off
 * the bills.
 */
export function POAdvanceSection({ po }: { po: PurchaseOrder }) {
  const { currentUser } = useAuth();
  const advances = dbStore.getAdvancesForPO(po.id);
  const isDirector = currentUser.role === 'director';
  const canAsk = currentUser.role !== 'site_engineer' && !isViewOnly(currentUser) && STAGES_TAKING_ADVANCE.includes(po.status) && !advances.some(isAdvanceOpen);
  const actor = { id: currentUser.id, name: currentUser.name, role: currentUser.role };

  const [mode, setMode] = useState<'idle' | 'record' | 'reject' | 'pay'>('idle');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  if (currentUser.role === 'site_engineer') return null;
  if (advances.length === 0 && !canAsk) return null;

  const open = advances.find(isAdvanceOpen);

  const run = (action: () => void) => {
    setError('');
    try {
      action();
      playChime('success');
      setMode('idle');
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
  };

  return (
    <div data-testid="po-advance">
      <span className="text-slate-400 block text-xs font-bold mb-1">Advance</span>
      <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
        {advances.map((advance) => {
          const line = statusLine(advance);
          return (
            <div key={advance.id} data-testid={`advance-${advance.id}`} data-status={advance.status}>
              <div className="flex justify-between gap-2 font-semibold text-slate-800 dark:text-slate-200">
                <span>
                  {formatINR(advance.amount)}
                  {advance.percent_of_po !== undefined && <span className="font-normal text-slate-500"> ({advance.percent_of_po}% of PO)</span>}
                </span>
                <span className="font-mono text-slate-500">{advance.id}</span>
              </div>
              <span className={`block ${line.tone}`}>{line.text}</span>
              {advance.notes && <span className="block text-slate-500 dark:text-slate-400">{advance.notes}</span>}
            </div>
          );
        })}

        {mode === 'idle' && (
          <div className="flex flex-wrap gap-2">
            {canAsk && (
              <button
                type="button"
                onClick={() => setMode('record')}
                className={quietButton}
              >
                <span className="flex items-center gap-1"><Banknote className="w-3.5 h-3.5" />Record advance</span>
              </button>
            )}
            {open?.status === 'Requested' && isDirector && (
              <>
                <button type="button" onClick={() => run(() => dbStore.approvePOAdvance(open.id, actor))} className={primaryButton}>
                  <CheckCircle2 className="w-3.5 h-3.5" />Approve advance
                </button>
                <button type="button" onClick={() => setMode('reject')} className={quietButton}>
                  <span className="flex items-center gap-1"><XCircle className="w-3.5 h-3.5" />Reject</span>
                </button>
              </>
            )}
            {open?.status === 'Approved' && (
              <button type="button" onClick={() => setMode('pay')} className={primaryButton}>
                <Banknote className="w-3.5 h-3.5" />Pay advance
              </button>
            )}
          </div>
        )}

        {mode === 'record' && (
          <RecordAdvanceForm
            po={po}
            actor={actor}
            onRecorded={() => {
              playChime('success');
              setMode('idle');
            }}
            onCancel={() => setMode('idle')}
          />
        )}

        {mode === 'reject' && open && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => dbStore.rejectPOAdvance(open.id, reason, actor));
            }}
          >
            <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is rejected" aria-label="Why the advance is rejected" className={inputClass} required />
            <div className="flex gap-2">
              <button type="submit" className={primaryButton}>Reject advance</button>
              <button type="button" onClick={() => setMode('idle')} className={quietButton}>Cancel</button>
            </div>
          </form>
        )}

        {mode === 'pay' && open && (
          <AdvancePayForm
            advance={open}
            actor={actor}
            onPaid={() => {
              playChime('success');
              setMode('idle');
            }}
            onCancel={() => setMode('idle')}
          />
        )}

        {error && <p role="alert" className="text-rose-600 dark:text-rose-400">{error}</p>}
      </div>
    </div>
  );
}
