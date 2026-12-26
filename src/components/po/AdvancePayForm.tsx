'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { formatINR, todayDateKey } from '@/lib/utils';
import type { AdvancePaymentRecord, PaymentMode, UserRole } from '@/types';
import { Loader2 } from 'lucide-react';
import { ADVANCE_PAYMENT_MODES, paidOnProblem } from '@/lib/advance-record';
import { DateField } from '@/components/common/DateField';
import { uploadProblem } from '@/lib/upload-helper';
import { uploadAdvanceSlip } from './advance-slip';
import { referenceLabel } from '@/lib/payment-reference';

const inputClass =
  'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100';
const primaryButton =
  'px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1 active:scale-95 disabled:opacity-50';
const quietButton =
  'px-3 py-1.5 rounded-xl border border-line text-slate-700 dark:text-slate-300 text-xs font-semibold active:scale-95';

/**
 * Paying an approved advance: the mode, the bank reference, the day it went (today or earlier: client 11 Dec, item 1,
 * A3) and, if there is one, the payment slip. Used on the PO's Advance section and on the Payments tab.
 */
export function AdvancePayForm({
  advance,
  actor,
  onPaid,
  onCancel,
}: {
  advance: AdvancePaymentRecord;
  actor: { id: string; name: string; role: UserRole };
  onPaid: () => void;
  onCancel: () => void;
}) {
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utr, setUtr] = useState('');
  const [datePaid, setDatePaid] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  const uploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      setProofUrl(await uploadAdvanceSlip(file, { siteName: advance.site_name, label: advance.po_number ?? advance.id }));
    } catch (err) {
      setError(uploadProblem(err, 'Could not read the payment slip. Please try again.'));
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <form
      className="space-y-2 text-xs"
      data-testid="advance-pay-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        try {
          const dateProblem = paidOnProblem(datePaid);
          if (dateProblem) throw new Error(dateProblem);
          dbStore.payPOAdvance(advance.id, { payment_mode: paymentMode, utr_reference: utr, proof_url: proofUrl || undefined, date_paid: datePaid }, actor);
          onPaid();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
        }
      }}
    >
      <span className="block font-semibold text-slate-800 dark:text-slate-200">
        Pay {formatINR(advance.amount)} to {advance.vendor_name ?? 'the vendor'}
      </span>
      <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as PaymentMode)} aria-label="Payment mode" className={inputClass}>
        {ADVANCE_PAYMENT_MODES.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <input
        type="text"
        value={utr}
        onChange={(e) => setUtr(e.target.value)}
        placeholder={referenceLabel(paymentMode)}
        aria-label={paymentMode === 'Cash' ? 'Voucher number' : 'Bank UTR or reference'}
        className={`${inputClass} font-mono`}
        required
      />
      <label className="block">
        <span className="block text-slate-500 dark:text-slate-400 mb-1">Date paid *</span>
        <DateField value={datePaid} onChange={setDatePaid} max={todayDateKey()} required className={inputClass} aria-label="Date paid" />
      </label>
      <label className="block cursor-pointer text-teal-700 dark:text-teal-300 font-semibold">
        {isUploading ? (
          <span className="flex items-center gap-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Uploading...
          </span>
        ) : proofUrl ? (
          'Payment slip attached'
        ) : (
          'Attach the payment slip (optional)'
        )}
        <input type="file" accept="image/*,application/pdf" onChange={uploadProof} className="hidden" />
      </label>
      {error && (
        <p role="alert" className="text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={isUploading} className={primaryButton}>
          Record payment
        </button>
        <button type="button" onClick={onCancel} className={quietButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}
