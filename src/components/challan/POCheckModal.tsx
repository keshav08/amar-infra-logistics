'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, FileDown, MinusCircle, X, XCircle } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useModalDismiss } from '@/lib/modal-stack';
import { checkTally, poEndToEnd, type CheckStatus, type POCheck } from '@/lib/po-check';
import { formatQty } from '@/lib/amounts';
import { formatDate, formatINR } from '@/lib/utils';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import type { PurchaseOrder } from '@/types';

/**
 * One screen to check a PO end to end (Sunny, 20 Dec): PO → challans → receipts → invoices → payments, line by line
 * and in money, with each check marked passed, to look at, or wrong.
 */

const STEPS: POCheck['step'][] = ['PO', 'Challan', 'Receipt', 'Invoice', 'Payment'];
const RANK: Record<CheckStatus, number> = { na: 0, ok: 1, warn: 2, fail: 3 };

const tone: Record<CheckStatus, { text: string; chip: string; label: string }> = {
  ok: { text: 'text-emerald-700 dark:text-emerald-300', chip: 'bg-emerald-500/10 border-emerald-500/30', label: 'OK' },
  warn: { text: 'text-amber-700 dark:text-amber-300', chip: 'bg-amber-500/10 border-amber-500/30', label: 'Look at' },
  fail: { text: 'text-rose-700 dark:text-rose-300', chip: 'bg-rose-500/10 border-rose-500/30', label: 'Wrong' },
  na: { text: 'text-slate-500 dark:text-slate-400', chip: 'bg-slate-500/5 border-slate-500/20', label: 'Not yet' },
};

function StatusIcon({ status }: { status: CheckStatus }) {
  const cls = `w-4 h-4 shrink-0 ${tone[status].text}`;
  if (status === 'ok') return <CheckCircle2 className={cls} aria-hidden="true" />;
  if (status === 'warn') return <AlertTriangle className={cls} aria-hidden="true" />;
  if (status === 'fail') return <XCircle className={cls} aria-hidden="true" />;
  return <MinusCircle className={cls} aria-hidden="true" />;
}

/** "Check end to end" on a PO. */
export function POCheckButton({ po, className }: { po: PurchaseOrder; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        data-testid={`po-check-${po.id}`}
        aria-label={`Check ${po.po_number} end to end`}
        className={
          className ??
          'px-3 py-1.5 rounded-xl border border-line bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 active:scale-95'
        }
      >
        <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" /> Check end to end
      </button>
      {open && <POCheckModal po={po} onClose={() => setOpen(false)} />}
    </>
  );
}

export function POCheckModal({ po, onClose }: { po: PurchaseOrder; onClose: () => void }) {
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: `po-check-${po.id}`, priority: 55 });
  const view = poEndToEnd(dbStore.getPOs().find((p) => p.id === po.id) ?? po, {
    challans: dbStore.getChallans(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    returns: dbStore.getPurchaseReturns(),
  });
  const tally = checkTally(view.checks);
  const stepStatus = (step: POCheck['step']): CheckStatus =>
    view.checks.filter((c) => c.step === step).reduce<CheckStatus>((worst, c) => (RANK[c.status] > RANK[worst] ? c.status : worst), 'na');
  const hasReturns = view.lines.some((l) => l.returned > 0);

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-2 sm:p-4 bg-slate-950/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${po.po_number} end to end`}
        data-testid="po-check-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-4 text-xs text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" /> {po.po_number}: end to end
            </h2>
            <p className="text-slate-600 dark:text-slate-300">
              {po.vendor_name} → {po.site_name} · {view.po.status} · PO date {formatDate(po.created_at)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* The chain at a glance: each step takes the colour of its worst check */}
        <ol className="grid grid-cols-5 gap-1.5" aria-label="Steps">
          {STEPS.map((step) => {
            const s = stepStatus(step);
            return (
              <li key={step} data-testid={`po-check-step-${step}`} data-status={s} className={`rounded-xl border p-2 text-center ${tone[s].chip}`}>
                <span className="flex justify-center">
                  <StatusIcon status={s} />
                </span>
                <span className="block font-bold mt-0.5">{step}</span>
                <span className={`block ${tone[s].text}`}>{tone[s].label}</span>
              </li>
            );
          })}
        </ol>

        <p data-testid="po-check-tally" className="font-bold">
          {tally.ok} OK · {tally.warn} to look at · {tally.fail} wrong
        </p>

        <ul className="space-y-1.5" aria-label="Checks">
          {view.checks.map((c, i) => (
            <li key={i} className={`rounded-xl border p-2 flex items-start gap-2 ${tone[c.status].chip}`} data-status={c.status}>
              <StatusIcon status={c.status} />
              <span>
                <span className="font-bold">
                  {c.step}: {c.label}
                </span>{' '}
                <span className="text-slate-700 dark:text-slate-300">{c.detail}</span>
              </span>
            </li>
          ))}
        </ul>

        <section aria-label="Quantities" className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="p-2">Item</th>
                <th className="p-2 text-right">Ordered</th>
                <th className="p-2 text-right">Sent</th>
                <th className="p-2 text-right">On the way</th>
                <th className="p-2 text-right">Received</th>
                {hasReturns && <th className="p-2 text-right">Returned</th>}
                <th className="p-2 text-right">Still to send</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {view.lines.map((l) => (
                <tr key={l.lineId}>
                  <td className="p-2 font-semibold">{l.itemName}</td>
                  <td className="p-2 text-right font-mono">
                    {formatQty(l.ordered)} {l.unit}
                  </td>
                  <td className={`p-2 text-right font-mono ${l.sent > l.ordered + 1e-9 ? 'text-rose-600 font-bold' : ''}`}>{formatQty(l.sent)}</td>
                  <td className="p-2 text-right font-mono text-blue-600 dark:text-blue-400">{formatQty(l.inTransit)}</td>
                  <td className="p-2 text-right font-mono text-emerald-700 dark:text-emerald-400">{formatQty(l.received)}</td>
                  {hasReturns && <td className="p-2 text-right font-mono text-rose-600">{formatQty(l.returned)}</td>}
                  <td className={`p-2 text-right font-mono font-bold ${l.outstandingToSend > 0 ? 'text-amber-600' : 'text-slate-400'}`}>{formatQty(l.outstandingToSend)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-label="Money" className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {(
            [
              ['PO value', view.money.ordered],
              ['Received value', view.money.received],
              ['Invoiced', view.money.invoiced],
              ['Paid', view.money.paid],
              ['Still owed', view.money.owed],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl border border-line p-2">
              <span className="block text-slate-500 dark:text-slate-400">{label}</span>
              <span className="block font-mono font-bold">{formatINR(value)}</span>
            </div>
          ))}
        </section>

        <section aria-label="Documents" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <h3 className="font-bold">Challans ({view.challans.length})</h3>
            {view.challans.length === 0 ? (
              <p className="text-slate-500">None.</p>
            ) : (
              view.challans.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-line p-1.5">
                  <span>
                    <span className="font-mono font-bold">{c.challan_number}</span> · {formatDate(c.challan_date || c.date)} · {c.vehicle_number} · {c.status ?? 'Received'}
                    {c.pending_edit ? ' · change waiting' : ''}
                  </span>
                  <button
                    type="button"
                    aria-label={`Download challan ${c.challan_number}`}
                    onClick={() => {
                      const members = c.challan_group_id ? dbStore.getChallanGroup(c).map((m) => ({ challan: m, po: dbStore.getPOs().find((p) => p.id === m.po_id) })) : undefined;
                      downloadDeliveryChallanPDF(members?.[0]?.challan ?? c, members?.[0]?.po ?? po, members);
                    }}
                    className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="space-y-1">
            <h3 className="font-bold">Receipts at site ({view.grns.length})</h3>
            {view.grns.length === 0 ? (
              <p className="text-slate-500">None.</p>
            ) : (
              view.grns.map((g) => (
                <div key={g.id} className="rounded-lg border border-line p-1.5">
                  {formatDate(g.received_date || g.created_at)} · {g.item_name} {formatQty(g.qty_received)} {g.unit} · {g.site_name}
                  {g.received_by_name ? ` · ${g.received_by_name}` : ''}
                </div>
              ))
            )}
          </div>
          <div className="space-y-1">
            <h3 className="font-bold">Invoices ({view.invoices.length})</h3>
            {view.invoices.length === 0 ? (
              <p className="text-slate-500">None.</p>
            ) : (
              view.invoices.map((i) => (
                <div key={i.id} className="rounded-lg border border-line p-1.5">
                  <span className="font-mono font-bold">{i.invoice_number}</span> · {formatDate(i.date)} · {formatINR(i.amount)} · {i.files?.length ? `${i.files.length} file(s)` : 'no file'}
                </div>
              ))
            )}
          </div>
          <div className="space-y-1">
            <h3 className="font-bold">Payments ({view.payments.length})</h3>
            {view.payments.length === 0 ? (
              <p className="text-slate-500">None.</p>
            ) : (
              view.payments.map((p) => (
                <div key={p.id} className="rounded-lg border border-line p-1.5">
                  {p.status} · to pay {formatINR(p.amount_to_pay)} · paid {formatINR(p.amount_paid || 0)}
                  {p.approved_by ? ` · approved by ${p.approved_by}` : ''}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
