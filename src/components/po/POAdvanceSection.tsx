'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { advanceAmountFor, isAdvanceOpen } from '@/lib/finance';
import { compressAndWatermarkImage, formatDate, formatINR, playChime } from '@/lib/utils';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import type { AdvancePaymentRecord, PaymentMode, PurchaseOrder } from '@/types';
import { Banknote, CheckCircle2, Loader2, XCircle } from 'lucide-react';

const STAGES_TAKING_ADVANCE: PurchaseOrder['status'][] = ['Pending Approval', 'Issued', 'Partially Received'];
const PAYMENT_MODES: PaymentMode[] = ['NEFT/RTGS', 'UPI', 'Cheque', 'Cash'];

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
    default:
      return {
        text: `Paid${advance.paid_at ? ` ${formatDate(advance.paid_at)}` : ''}${advance.utr_reference ? `, UTR ${advance.utr_reference}` : ''}`,
        tone: 'text-emerald-700 dark:text-emerald-400',
      };
  }
}

/**
 * The advances on one PO: the purchase team asks for one (an amount or a percentage of the PO value), the Director
 * approves or rejects it, and the purchase team pays it with the bank reference. A paid advance comes off the bills.
 */
export function POAdvanceSection({ po }: { po: PurchaseOrder }) {
  const { currentUser } = useAuth();
  const advances = dbStore.getAdvancesForPO(po.id);
  const isDirector = currentUser.role === 'director';
  const canAsk = currentUser.role !== 'site_engineer' && STAGES_TAKING_ADVANCE.includes(po.status) && !advances.some(isAdvanceOpen);
  const actor = { id: currentUser.id, name: currentUser.name, role: currentUser.role };

  const [mode, setMode] = useState<'idle' | 'ask' | 'reject' | 'pay'>('idle');
  const [basis, setBasis] = useState<'amount' | 'percent'>('amount');
  const [value, setValue] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utr, setUtr] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  if (currentUser.role === 'site_engineer') return null;
  if (advances.length === 0 && !canAsk) return null;

  const open = advances.find(isAdvanceOpen);
  const asked = value ? advanceAmountFor(po, basis === 'percent' ? { percent: Number(value) } : { amount: Number(value) }) : 0;

  const run = (action: () => void) => {
    setError('');
    try {
      action();
      playChime('success');
      setMode('idle');
      setValue('');
      setNotes('');
      setReason('');
      setUtr('');
      setProofUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
  };

  const uploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    const isPdf = file.type === 'application/pdf';
    try {
      // A photo of the slip is compressed on the phone first; a PDF goes as it is
      const dataUrl = isPdf
        ? await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = reject;
            reader.readAsDataURL(file);
          })
        : await compressAndWatermarkImage(file, po.site_name || 'Amar Infra');
      setProofUrl(
        await uploadDocumentToCloud(dataUrl, {
          fileName: `advance-${po.po_number}-${Date.now()}.${isPdf ? 'pdf' : 'jpg'}`,
          folder: 'advance-proofs',
        })
      );
    } catch {
      setError('Could not read the payment slip. Please try again.');
    } finally {
      setIsUploading(false);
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
              <button type="button" onClick={() => setMode('ask')} className={quietButton}>
                <span className="flex items-center gap-1"><Banknote className="w-3.5 h-3.5" />Ask for an advance</span>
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

        {mode === 'ask' && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() =>
                dbStore.requestPOAdvance(
                  po.id,
                  basis === 'percent' ? { percent: Number(value), notes } : { amount: Number(value), notes },
                  actor
                )
              );
            }}
          >
            <div className="flex gap-2" role="radiogroup" aria-label="Advance as">
              {(['amount', 'percent'] as const).map((b) => (
                <label key={b} className={`px-3 py-1.5 rounded-xl border cursor-pointer font-semibold ${basis === b ? 'border-teal-500 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-line'}`}>
                  <input type="radio" name={`advance-basis-${po.id}`} checked={basis === b} onChange={() => setBasis(b)} className="sr-only" />
                  {b === 'amount' ? 'Amount (₹)' : '% of PO value'}
                </label>
              ))}
            </div>
            <input
              type="number"
              inputMode="decimal"
              min="1"
              max={basis === 'percent' ? 100 : po.grand_total}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={basis === 'percent' ? 'e.g. 20' : 'e.g. 100000'}
              aria-label={basis === 'percent' ? 'Advance as a percentage of the PO value' : 'Advance amount in rupees'}
              className={inputClass}
              required
            />
            {basis === 'percent' && asked > 0 && (
              <span className="block text-slate-600 dark:text-slate-300">
                {formatINR(asked)} of {formatINR(po.grand_total)}
              </span>
            )}
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Why an advance (optional)" aria-label="Why an advance" className={inputClass} />
            <p className="text-slate-500 dark:text-slate-400">The Director approves it before it is paid.</p>
            <div className="flex gap-2">
              <button type="submit" className={primaryButton}>Ask the Director</button>
              <button type="button" onClick={() => setMode('idle')} className={quietButton}>Cancel</button>
            </div>
          </form>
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
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => dbStore.payPOAdvance(open.id, { payment_mode: paymentMode, utr_reference: utr, proof_url: proofUrl || undefined }, actor));
            }}
          >
            <span className="block font-semibold text-slate-800 dark:text-slate-200">Pay {formatINR(open.amount)} to {po.vendor_name}</span>
            <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as PaymentMode)} aria-label="Payment mode" className={inputClass}>
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <input type="text" value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="Bank UTR / reference" aria-label="Bank UTR or reference" className={`${inputClass} font-mono`} required />
            <label className="block cursor-pointer text-teal-700 dark:text-teal-300 font-semibold">
              {isUploading ? (
                <span className="flex items-center gap-1"><Loader2 className="w-3.5 h-3.5 animate-spin" />Uploading...</span>
              ) : proofUrl ? (
                'Payment slip attached'
              ) : (
                'Attach the payment slip (optional)'
              )}
              <input type="file" accept="image/*,application/pdf" onChange={uploadProof} className="hidden" />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={isUploading} className={primaryButton}>Record payment</button>
              <button type="button" onClick={() => setMode('idle')} className={quietButton}>Cancel</button>
            </div>
          </form>
        )}

        {error && <p role="alert" className="text-rose-600 dark:text-rose-400">{error}</p>}
      </div>
    </div>
  );
}
