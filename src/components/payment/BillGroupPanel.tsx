'use client';

import React, { useState } from 'react';
import { CheckCircle2, Layers, ShieldCheck } from 'lucide-react';
import { isViewOnly } from '@/lib/view-only';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatINR, todayDateKey } from '@/lib/utils';
import { billGroupOutstanding } from '@/lib/invoice-group';
import { outstandingAmountOf, paymentReleaseAllowed } from '@/lib/finance';
import { sumMoney } from '@/lib/amounts';
import { NumberField } from '@/components/common/NumberField';
import type { PaymentMode, PaymentRecord } from '@/types';

const MODES: PaymentMode[] = ['NEFT/RTGS', 'UPI', 'Cheque', 'Cash'];
const box = 'h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs';

/**
 * Bills logged as one vendor invoice for several POs (client 15 Dec, item 2), shown together above the Payments
 * ledger: the Director approves the bill whole, and one payment on it is split across its POs, oldest PO first.
 * Each PO's row stays in the ledger below, tagged with the bill.
 */
export function BillGroupPanel({ payments }: { payments: PaymentRecord[] }) {
  const { currentUser } = useAuth();
  const [paying, setPaying] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<PaymentMode>('NEFT/RTGS');
  const [utr, setUtr] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const groupIds = [...new Set(payments.filter((p) => p.bill_group_id && !p.chain_deleted).map((p) => p.bill_group_id!))];
  const groups = groupIds
    .map((id) => {
      const rows = dbStore.getBillGroupRows(id);
      const invoice = dbStore.getInvoices().find((i) => i.bill_group_id === id);
      return { id, rows, invoice, owed: billGroupOutstanding(rows) };
    })
    .filter((g) => g.rows.length > 0 && g.owed > 0);
  if (groups.length === 0 && !done) return null;

  const approve = (id: string) => {
    setError('');
    try {
      dbStore.approveBillGroup(id, currentUser.name, currentUser.role);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not approve the bill.');
    }
  };

  const openPay = (id: string, owed: number) => {
    setError('');
    setDone('');
    setPaying(id);
    setAmount(owed);
    setUtr('');
  };

  const pay = (e: React.FormEvent, group: (typeof groups)[number]) => {
    e.preventDefault();
    setError('');
    // The pre-payment checklist must pass on every PO of the bill, as for a payment on one row
    const failing = group.rows.find((r) => outstandingAmountOf(r) > 0 && !dbStore.getFinalChecklistStatus(r.po_id).is_all_passed);
    if (failing) {
      setError(`The pre-payment checklist has not passed for ${failing.po_number}. Open Release Pay on its row to see what is missing.`);
      return;
    }
    const unverified = group.rows.filter((r) => outstandingAmountOf(r) > 0).map((r) => dbStore.paymentVerifyHold(r)).find(Boolean);
    if (unverified) {
      setError(`This bill cannot be paid yet: ${unverified}`);
      return;
    }
    if (!utr.trim()) {
      setError('Bank UTR or Cheque/Ref number is mandatory.');
      return;
    }
    try {
      const paid = dbStore.payBillGroup(group.id, amount ?? 0, mode, utr.trim(), '', currentUser.name, undefined, {
        date: todayDateKey(),
        actorRole: currentUser.role,
        actorId: currentUser.id,
      });
      setDone(`${formatINR(amount ?? 0)} paid on invoice ${group.invoice?.invoice_number ?? ''}: ${paid.map((p) => p.po_number).join(', ')}.`);
      setPaying(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Payment recording failed.');
    }
  };

  return (
    <section className="bg-surface border border-teal-500/30 rounded-2xl shadow-sm p-3 sm:p-4 space-y-2 text-xs" data-testid="bill-groups">
      <h3 className="font-bold text-sm flex items-center gap-2">
        <Layers className="w-4 h-4 text-teal-600" aria-hidden="true" /> One invoice, several POs
      </h3>
      {error && <p className="text-rose-600 dark:text-rose-400 font-semibold" role="alert" data-testid="bill-group-pay-error">{error}</p>}
      {done && <p className="text-emerald-700 dark:text-emerald-300 font-semibold" data-testid="bill-group-paid">{done}</p>}
      <ul className="space-y-2">
        {groups.map((g) => {
          const pending = g.rows.some((r) => r.status === 'Pending');
          const allApproved = g.rows.every((r) => outstandingAmountOf(r) <= 0 || paymentReleaseAllowed(r));
          return (
            <li key={g.id} className="rounded-xl border border-line p-2.5 space-y-2" data-testid="bill-group" data-bill={g.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold">{g.rows[0].vendor_name}</span>
                  <span className="font-mono ml-2">Invoice {g.invoice?.invoice_number}</span>
                  <span className="block text-slate-500">
                    {g.rows.map((r) => `${r.po_number} ${formatINR(outstandingAmountOf(r))}`).join(' • ')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-right">
                    <span className="block text-slate-500">Bill {formatINR(g.invoice?.group_amount ?? sumMoney(g.rows.map((r) => r.amount_to_pay)))}</span>
                    <span className="block font-bold">Owed {formatINR(g.owed)}</span>
                  </span>
                  {pending && currentUser.role === 'director' ? (
                    <button
                      type="button"
                      onClick={() => approve(g.id)}
                      data-testid="bill-group-approve"
                      className="px-3 py-1 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Approve bill
                    </button>
                  ) : !allApproved ? (
                    <span className="px-2.5 py-1 rounded-full font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30">Awaiting approval</span>
                  ) : isViewOnly(currentUser) ? null : (
                    <button
                      type="button"
                      onClick={() => openPay(g.id, g.owed)}
                      data-testid="bill-group-pay"
                      className="px-3 py-1 rounded-xl font-bold bg-teal-600 hover:bg-teal-700 text-white flex items-center gap-1"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> Pay bill
                    </button>
                  )}
                </div>
              </div>
              {paying === g.id && (
                <form onSubmit={(e) => pay(e, g)} className="flex flex-wrap items-end gap-2" data-testid="bill-group-pay-form">
                  <label className="flex flex-col gap-1 font-semibold">
                    Amount
                    <NumberField decimals={2} value={amount} onValueChange={setAmount} className={`${box} w-32 text-right font-mono`} data-testid="bill-group-pay-amount" />
                  </label>
                  <label className="flex flex-col gap-1 font-semibold">
                    Mode
                    <select value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)} className={box}>
                      {MODES.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 font-semibold">
                    UTR / Ref *
                    <input value={utr} onChange={(e) => setUtr(e.target.value)} className={box} data-testid="bill-group-pay-utr" />
                  </label>
                  <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold" data-testid="bill-group-pay-save">
                    Record payment
                  </button>
                  <button type="button" onClick={() => setPaying(null)} className="h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold">
                    Cancel
                  </button>
                  <p className="basis-full text-slate-500">Split across the POs oldest first, each up to what it owes. TDS or a dated payment: pay on each PO’s row instead.</p>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
