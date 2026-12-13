'use client';

import React, { useState } from 'react';
import { Eye, FileMinus2, Trash2 } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLightbox } from '@/context/LightboxContext';
import { creditNoteReasonLabel, isCreditNoteActive } from '@/lib/credit-notes';
import { formatDate, formatINR, playChime } from '@/lib/utils';
import type { PaymentRecord, VendorCreditNote } from '@/types';

/**
 * A bill's credit notes, in its opened row on Payments (client 11 Dec, item 11): each with its number, date, amount,
 * reason, file and what it did to the bill. The Director can delete one, with a reason (A4). "Upload credit note"
 * adds one.
 */
export function BillCreditNotes({ payment, onUpload }: { payment: PaymentRecord; onUpload?: () => void }) {
  const { currentUser } = useAuth();
  const { openLightbox } = useLightbox();
  const notes = dbStore
    .getCreditNotes()
    .filter((n) => n.payment_id === payment.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const isDirector = currentUser.role === 'director';
  const [deleting, setDeleting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  if (notes.length === 0 && !onUpload) return null;

  const remove = (note: VendorCreditNote) => {
    setError('');
    try {
      dbStore.deleteVendorCreditNote(note.id, reason, { id: currentUser.id, name: currentUser.name, role: currentUser.role });
      playChime('success');
      setDeleting(null);
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
  };

  return (
    <div className="col-span-2 md:col-span-4 border-t border-line pt-3 space-y-2" data-testid={`bill-credit-notes-${payment.id}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-slate-500 dark:text-slate-400 text-xs font-semibold">Vendor&apos;s credit notes</span>
        {onUpload && (
          <button
            type="button"
            onClick={onUpload}
            data-testid={`upload-credit-note-${payment.id}`}
            className="px-2.5 py-1 rounded-xl border border-line text-xs font-bold text-teal-700 dark:text-teal-300 flex items-center gap-1 active:scale-95"
          >
            <FileMinus2 className="w-3.5 h-3.5" aria-hidden="true" />
            Upload credit note
          </button>
        )}
      </div>
      {notes.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">None. A credit note from the vendor lowers this bill&apos;s Balance O/S.</p>
      ) : (
        <ul className="space-y-1.5">
          {notes.map((note) => {
            const active = isCreditNoteActive(note);
            return (
              <li key={note.id} className={`text-xs ${active ? '' : 'opacity-60'}`} data-testid={`credit-note-${note.id}`} data-status={note.status}>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className={`font-mono font-semibold ${active ? '' : 'line-through'}`}>{note.credit_note_number}</span>
                  <span className="text-slate-500 dark:text-slate-400">{formatDate(note.credit_note_date)}</span>
                  <span className="font-mono font-bold text-rose-700 dark:text-rose-300">{formatINR(note.amount)}</span>
                  <span>{creditNoteReasonLabel(note.reason)}</span>
                  {note.short_grn_id && <span className="text-slate-500 dark:text-slate-400">covers short receipt {note.short_grn_id}</span>}
                  {note.return_id && (
                    <span className="text-slate-500 dark:text-slate-400">
                      replaces our debit note of {formatINR(note.replaces_debit_note ?? 0)}
                      {note.replaces_debit_note !== undefined && note.replaces_debit_note !== note.amount
                        ? ` (difference ${formatINR(note.amount - note.replaces_debit_note)})`
                        : ''}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 text-slate-500 dark:text-slate-400">
                  <span>
                    {active
                      ? `${note.owes_back > 0 ? `${formatINR(note.applied)} off the bill; vendor owes back ${formatINR(note.owes_back)}` : `${formatINR(note.applied)} off the bill`}`
                      : `Deleted by ${note.removed_by_name ?? 'the Director'}: ${note.removed_reason ?? ''}`}
                    {note.reason_note ? `. ${note.reason_note}` : ''}. By {note.created_by_name}.
                  </span>
                  <button
                    type="button"
                    onClick={() => openLightbox({ url: note.file_url, title: `Credit note ${note.credit_note_number}`, subtitle: note.vendor_name })}
                    className="flex items-center gap-1 text-teal-700 dark:text-teal-300 font-semibold"
                  >
                    <Eye className="w-3 h-3" /> View
                  </button>
                  {active && isDirector && deleting !== note.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleting(note.id);
                        setReason('');
                        setError('');
                      }}
                      data-testid={`delete-credit-note-${note.id}`}
                      className="flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  )}
                </div>
                {deleting === note.id && (
                  <form
                    className="mt-1.5 flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      remove(note);
                    }}
                  >
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Why it is deleted"
                      aria-label="Why the credit note is deleted"
                      className="flex-1 min-w-40 h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      required
                    />
                    <button type="submit" className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold active:scale-95">
                      Delete credit note
                    </button>
                    <button type="button" onClick={() => setDeleting(null)} className="px-3 py-1.5 rounded-xl border border-line text-xs font-semibold">
                      Cancel
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}
