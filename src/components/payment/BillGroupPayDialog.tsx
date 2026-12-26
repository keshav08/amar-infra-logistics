'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, todayDateKey } from '@/lib/utils';
import { billGroupOutstanding } from '@/lib/invoice-group';
import { outstandingAmountOf } from '@/lib/finance';
import { NumberField } from '@/components/common/NumberField';
import type { PaymentMode, PaymentRecord } from '@/types';
import { referenceExample, referenceLabel, referenceMissing } from '@/lib/payment-reference';

const MODES: PaymentMode[] = ['NEFT/RTGS', 'UPI', 'Cheque', 'Cash'];
const field = 'h-11 w-full px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm';

/**
 * Release Pay on a bill that covers several POs (client 15 Dec, item 2): one payment, split across its POs, oldest PO
 * first. It opens from the bill's own row; the box above the ledger that repeated these bills is gone (Karan, 26 Dec
 * evening). One PO alone, TDS or an earlier date go through that PO's own Release Pay.
 */
export function BillGroupPayDialog({ payment, onClose, onOnlyThisPO }: { payment: PaymentRecord; onClose: () => void; onOnlyThisPO: () => void }) {
  const { currentUser } = useAuth();
  const groupId = payment.bill_group_id!;
  const rows = dbStore.getBillGroupRows(groupId);
  const invoice = dbStore.getInvoices().find((i) => i.bill_group_id === groupId);
  const owed = billGroupOutstanding(rows);
  const [amount, setAmount] = useState<number | undefined>(owed);
  const [mode, setMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utr, setUtr] = useState('');
  const [error, setError] = useState('');
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: `bill-group-pay-${groupId}`, priority: 15 });

  const pay = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const open = rows.filter((r) => outstandingAmountOf(r) > 0);
    // The pre-payment checklist must pass on every PO of the bill, as for a payment on one row
    const failing = open.find((r) => !dbStore.getFinalChecklistStatus(r.po_id).is_all_passed);
    if (failing) {
      setError(`The pre-payment checklist has not passed for ${failing.po_number}. ${failing.id === payment.id ? 'Press' : 'Open Release Pay on its row and press'} "Pay only ${failing.po_number}" to see what is missing.`);
      return;
    }
    const unverified = open.map((r) => dbStore.paymentVerifyHold(r)).find(Boolean);
    if (unverified) {
      setError(`This bill cannot be paid yet: ${unverified}`);
      return;
    }
    if (!utr.trim()) {
      setError(referenceMissing(mode, 'payment'));
      return;
    }
    try {
      dbStore.payBillGroup(groupId, amount ?? 0, mode, utr.trim(), '', currentUser.name, undefined, { date: todayDateKey(), actorRole: currentUser.role, actorId: currentUser.id });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Payment recording failed.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center-safe justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto" data-testid="bill-group-dialog">
      <form onSubmit={pay} role="dialog" aria-modal="true" aria-labelledby="bill-group-title" className="w-full max-w-lg bg-surface text-fg border border-line rounded-2xl shadow-2xl p-4 sm:p-6 my-8 space-y-4 text-sm" data-testid="bill-group-pay-form">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="bill-group-title" className="font-bold text-base">Release Pay: one bill, {rows.length} POs</h3>
            <p className="text-xs text-fg-muted break-words">
              {payment.vendor_name}, invoice {invoice?.invoice_number ?? payment.bill_number}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid place-items-center w-10 h-10 shrink-0 rounded-lg text-fg-muted hover:text-fg">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <ul className="rounded-xl border border-line divide-y divide-line-subtle">
          {rows.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 px-3 py-2">
              <span className="font-mono">{r.po_number}</span>
              <span className="font-bold tabular-nums">{formatINR(outstandingAmountOf(r))}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 px-3 py-2 font-extrabold">
            <span>To pay</span>
            <span className="tabular-nums" data-testid="bill-group-owed">{formatINR(owed)}</span>
          </li>
        </ul>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="font-semibold space-y-1">
            <span className="block">Amount (₹) *</span>
            <NumberField decimals={2} value={amount} onValueChange={setAmount} className={`${field} font-mono`} data-testid="bill-group-pay-amount" />
          </label>
          <label className="font-semibold space-y-1">
            <span className="block">Payment mode</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)} className={field} data-testid="bill-group-pay-mode">
              {MODES.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="font-semibold space-y-1 sm:col-span-2">
            <span className="block">{referenceLabel(mode)} *</span>
            <input value={utr} onChange={(e) => setUtr(e.target.value)} placeholder={referenceExample(mode)} className={field} data-testid="bill-group-pay-utr" />
          </label>
        </div>
        <p className="text-xs text-fg-muted">The payment is split across the POs, the oldest first. For TDS or an earlier date, pay each PO on its own.</p>
        {error && <p className="text-rose-600 dark:text-rose-400 font-semibold" role="alert" data-testid="bill-group-pay-error">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onOnlyThisPO} className="min-h-11 px-4 rounded-xl border border-line font-bold" data-testid="bill-group-only-this">
            Pay only {payment.po_number}
          </button>
          <button type="submit" className="min-h-11 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold" data-testid="bill-group-pay-save">
            Record payment
          </button>
        </div>
      </form>
    </div>
  );
}
