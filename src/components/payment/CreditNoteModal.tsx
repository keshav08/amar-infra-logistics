'use client';

import React, { useState } from 'react';
import { Eye, FileMinus2, Loader2, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { outstandingAmountOf } from '@/lib/finance';
import { subtractMoney } from '@/lib/amounts';
import {
  CREDIT_NOTE_REASONS,
  creditNoteEffect,
  creditNoteFormProblem,
  creditNoteTooBig,
  returnLabel,
  returnsForCreditNote,
  shortReceiptLabel,
  shortReceiptsForCreditNote,
} from '@/lib/credit-notes';
import { formatINR, playChime, todayDateKey } from '@/lib/utils';
import type { CreditNoteReason, PaymentRecord } from '@/types';
import { DateField } from '@/components/common/DateField';
import { NumberField } from '@/components/common/NumberField';
import { uploadProblem } from '@/lib/upload-helper';
import { uploadCreditNoteFile } from './credit-note-file';

const inputClass =
  'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100';
const label = 'block text-slate-500 dark:text-slate-400 mb-1';

/**
 * "Upload credit note" on a bill (client 11 Dec, item 11): the vendor's number, date, amount, reason and file, and for
 * short supply the short receipt it covers, for returned goods the return. It lowers the bill's Balance O/S at once.
 */
export function CreditNoteModal({ payment, onClose, onSaved }: { payment: PaymentRecord; onClose: () => void; onSaved?: () => void }) {
  const { currentUser } = useAuth();
  const { openLightbox } = useLightbox();
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'credit-note', priority: 15 });

  const notes = dbStore.getCreditNotes();
  const shortReceipts = shortReceiptsForCreditNote(payment.po_id, dbStore.getGRNs(), notes);
  const returns = returnsForCreditNote(payment.po_id, dbStore.getPurchaseReturns(), notes);
  const balanceNow = outstandingAmountOf(payment);

  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState<number | undefined>();
  const [reason, setReason] = useState<CreditNoteReason | ''>('');
  const [reasonNote, setReasonNote] = useState('');
  const [shortGrnId, setShortGrnId] = useState(shortReceipts[0]?.id ?? '');
  const [returnId, setReturnId] = useState(returns[0]?.id ?? '');
  const [fileUrl, setFileUrl] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  const ret = reason === 'damaged' ? returns.find((r) => r.id === returnId) : undefined;
  const effect = amount && amount > 0 ? creditNoteEffect(amount, balanceNow, ret?.debit_note_amount ?? 0) : undefined;
  const tooBig = amount ? creditNoteTooBig(amount, dbStore.creditNoteRoomOf(payment)) : null;
  const bill = payment.bill_number || payment.invoice_number;

  const attach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    setError('');
    try {
      setFileUrl(await uploadCreditNoteFile(file, { siteName: payment.site_name, label: number || bill || payment.id }));
    } catch (err) {
      setError(uploadProblem(err, 'Could not read the credit note file. Please try again.'));
    } finally {
      setIsUploading(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const input = {
      paymentId: payment.id,
      number,
      date,
      amount: amount ?? 0,
      reason,
      reasonNote,
      fileUrl,
      shortGrnId: reason === 'short_supply' ? shortGrnId || undefined : undefined,
      returnId: reason === 'damaged' ? returnId || undefined : undefined,
    };
    const problem = creditNoteFormProblem(input, todayDateKey());
    if (problem) {
      setError(problem);
      return;
    }
    try {
      dbStore.addVendorCreditNote(input, { id: currentUser.id, name: currentUser.name, role: currentUser.role });
      playChime('success');
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/80 backdrop-blur-sm">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Upload credit note"
        data-testid="credit-note-form"
        onClick={(e) => e.stopPropagation()}
        onSubmit={save}
        className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-surface border border-line rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 space-y-3 text-xs text-slate-800 dark:text-slate-100"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm flex items-center gap-2">
              <FileMinus2 className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              Upload credit note
            </h3>
            <p className="text-slate-500 dark:text-slate-400">
              {bill ? `Bill ${bill} • ` : ''}
              {payment.po_number}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <dl className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-surface-muted border border-line">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Vendor</dt>
            <dd className="font-semibold">{payment.vendor_name}</dd>
          </div>
          <div className="text-right">
            <dt className="text-slate-500 dark:text-slate-400">Balance O/S now</dt>
            <dd className="font-mono font-bold text-amber-700 dark:text-amber-400" data-testid="credit-note-balance-now" data-value={balanceNow}>
              {formatINR(balanceNow)}
            </dd>
          </div>
        </dl>

        <div className="grid grid-cols-2 gap-2">
          <label className="block col-span-2 sm:col-span-1">
            <span className={label}>Credit note no. *</span>
            <input
              type="text"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder="As printed on it"
              aria-label="Credit note number"
              className={`${inputClass} font-mono`}
              required
            />
          </label>
          <label className="block col-span-2 sm:col-span-1">
            <span className={label}>Date *</span>
            <DateField value={date} onChange={setDate} max={todayDateKey()} required className={inputClass} aria-label="Credit note date" />
          </label>
          <label className="block">
            <span className={label}>Amount (₹) *</span>
            <NumberField decimals={2} value={amount} onValueChange={setAmount} placeholder="e.g. 1,180" aria-label="Credit note amount" className={inputClass} />
          </label>
          <label className="block">
            <span className={label}>Reason *</span>
            <select value={reason} onChange={(e) => setReason(e.target.value as CreditNoteReason)} aria-label="Reason for the credit note" className={inputClass} required>
              <option value="" disabled>
                Pick the reason
              </option>
              {CREDIT_NOTE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {reason === 'short_supply' && shortReceipts.length > 0 && (
          <label className="block">
            <span className={label}>Short receipt it covers</span>
            <select value={shortGrnId} onChange={(e) => setShortGrnId(e.target.value)} aria-label="Short receipt it covers" className={inputClass}>
              <option value="">None of these</option>
              {shortReceipts.map((g) => (
                <option key={g.id} value={g.id}>
                  {shortReceiptLabel(g)}
                </option>
              ))}
            </select>
          </label>
        )}

        {reason === 'damaged' &&
          (returns.length > 0 ? (
            <label className="block">
              <span className={label}>Return it covers *</span>
              <select value={returnId} onChange={(e) => setReturnId(e.target.value)} aria-label="Return it covers" className={inputClass} required>
                {returns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {returnLabel(r)}
                  </option>
                ))}
              </select>
              <span className="block mt-1 text-slate-500 dark:text-slate-400">
                It replaces that return&apos;s debit note on the bill: only the difference changes the balance.
              </span>
            </label>
          ) : (
            <p className="p-2 rounded-lg bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30">
              No return on this PO is waiting for a credit note. Record the return first with &quot;Return goods to vendor&quot;, so the same goods
              are never taken off twice.
            </p>
          ))}

        <label className="block">
          <span className={label}>{reason === 'other' ? 'What it is for *' : 'Note (optional)'}</span>
          <input
            type="text"
            value={reasonNote}
            onChange={(e) => setReasonNote(e.target.value)}
            aria-label="Note on the credit note"
            className={inputClass}
            required={reason === 'other'}
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <label className="cursor-pointer px-3 py-2 rounded-xl border border-dashed border-slate-400 dark:border-slate-600 font-semibold text-teal-700 dark:text-teal-300">
            {isUploading ? (
              <span className="flex items-center gap-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Uploading...
              </span>
            ) : fileUrl ? (
              'Credit note attached: change'
            ) : (
              'Attach the credit note: photo or PDF *'
            )}
            <input type="file" accept="image/*,application/pdf" onChange={attach} className="hidden" aria-label="Credit note file" />
          </label>
          {fileUrl && (
            <button
              type="button"
              onClick={() => openLightbox({ url: fileUrl, title: `Credit note ${number}`.trim(), subtitle: payment.vendor_name })}
              className="flex items-center gap-1 text-teal-700 dark:text-teal-300 font-semibold"
            >
              <Eye className="w-3.5 h-3.5" /> Preview
            </button>
          )}
        </div>

        <p
          className={tooBig ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-600 dark:text-slate-300'}
          role={tooBig ? 'alert' : undefined}
          data-testid="credit-note-after"
          data-value={effect && !tooBig ? subtractMoney(balanceNow, effect.applied) : balanceNow}
        >
          {tooBig
            ? tooBig
            : !effect
            ? `After saving: Balance O/S ${formatINR(balanceNow)} less the credit note is what is left to pay.`
            : effect.applied < 0
              ? `The vendor's figure is ${formatINR(-effect.net)} below our debit note: Balance O/S rises to ${formatINR(subtractMoney(balanceNow, effect.applied))}.`
              : `After saving: Balance O/S ${formatINR(subtractMoney(balanceNow, effect.applied))}${
                  effect.owesBack > 0 ? `, and the vendor owes back ${formatINR(effect.owesBack)}` : ''
                }.`}
        </p>

        {error && error !== tooBig && (
          <p role="alert" className="text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl border border-line text-slate-700 dark:text-slate-300 font-semibold active:scale-95">
            Cancel
          </button>
          <button
            type="submit"
            disabled={isUploading}
            className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold active:scale-95 disabled:opacity-50"
          >
            Save credit note
          </button>
        </div>
      </form>
    </div>
  );
}
