'use client';

import React, { useState } from 'react';
import { Banknote, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { isPaymentVisibleToUser } from '@/lib/access-scope';
import { isAdvanceOpen } from '@/lib/finance';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, playChime } from '@/lib/utils';
import type { PurchaseOrder, UserProfile } from '@/types';
import { RecordAdvanceForm } from '@/components/po/RecordAdvanceForm';

/** The POs an advance can be recorded on from Payments: issued or part received, with no advance still open. */
export function posTakingAdvance(pos: PurchaseOrder[], user: UserProfile, users: UserProfile[], siteId?: string): PurchaseOrder[] {
  const open = new Set(dbStore.getAdvancePayments().filter(isAdvanceOpen).map((a) => a.po_id));
  return pos
    .filter(
      (po) =>
        (po.status === 'Issued' || po.status === 'Partially Received') &&
        !open.has(po.id) &&
        (!siteId || po.site_id === siteId) &&
        isPaymentVisibleToUser({ site_id: po.site_id, po_id: po.id }, user, users, pos)
    )
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

/** "Record advance" from Payments (client 11 Dec, item 1): pick the PO, then the same fields as on the PO. */
export function RecordAdvanceModal({ user, siteId, onClose }: { user: UserProfile; siteId?: string; onClose: () => void }) {
  const pos = posTakingAdvance(dbStore.getPOs(), user, dbStore.getUsers(), siteId);
  const [poId, setPoId] = useState('');
  const po = pos.find((p) => p.id === poId);
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'record-advance', priority: 15 });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/80 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Record advance"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-surface border border-line rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 space-y-3 text-slate-800 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <Banknote className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            Record advance
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        {pos.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No issued PO is waiting for an advance. An advance is recorded on an issued or part-received PO with no advance still open.
          </p>
        ) : (
          <>
            <label className="block text-xs">
              <span className="block text-slate-500 dark:text-slate-400 mb-1">Purchase order *</span>
              <select
                value={poId}
                onChange={(e) => setPoId(e.target.value)}
                data-testid="record-advance-po"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="" disabled>
                  Pick the PO
                </option>
                {pos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.po_number}: {p.vendor_name}, {formatINR(p.grand_total)} ({p.site_name})
                  </option>
                ))}
              </select>
            </label>
            {po && (
              <RecordAdvanceForm
                key={po.id}
                po={po}
                actor={{ id: user.id, name: user.name, role: user.role }}
                onRecorded={() => {
                  playChime('success');
                  onClose();
                }}
                onCancel={onClose}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
