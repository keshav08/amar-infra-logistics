'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Edit } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { sayStore } from '@/lib/store-purchase-hindi';
import { isViewOnly } from '@/lib/view-only';
import { formatQty } from '@/lib/amounts';
import { chargeRowsOf } from '@/lib/po-charges';
import { inchargeText, storeNameOf } from '@/lib/store-purchase';
import { poDateOf } from '@/lib/step-dates';
import { formatDate, formatINR, formatRate, playChime } from '@/lib/utils';
import type { PurchaseOrder } from '@/types';
import { POQuotesView } from './POQuotesEditor';

/**
 * Purchases for our own store that wait for a Director (Sunny, 27 Dec: "Director approves first"), above the PO list
 * with everything needed to decide. The Director approves or rejects; whoever raised one sees it waiting.
 */
export function StoreApprovals({ pos, highlightedPOId, onEdit, onApproved }: { pos: PurchaseOrder[]; highlightedPOId?: string | null; onEdit: (po: PurchaseOrder) => void; onApproved: (po: PurchaseOrder) => void }) {
  if (pos.length === 0) return null;
  return (
    <section aria-label="Store purchases waiting for the Director" className="space-y-3" data-testid="store-approvals">
      {pos.map((po) => (
        <StoreApprovalCard key={po.id} po={po} highlighted={po.id === highlightedPOId} onEdit={() => onEdit(po)} onApproved={() => onApproved(po)} />
      ))}
    </section>
  );
}

function StoreApprovalCard({ po, highlighted, onEdit, onApproved }: { po: PurchaseOrder; highlighted: boolean; onEdit: () => void; onApproved: () => void }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const say = sayStore(useLanguage().language);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  // In the middle of the screen, so the round "New PO" button of a phone does not lie over "Reject PO" (demo test, 27 Dec)
  const rejectForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (rejecting) rejectForm.current?.scrollIntoView({ block: 'center' });
  }, [rejecting]);
  const isDirector = currentUser.role === 'director';
  const charges = chargeRowsOf(po).filter((c) => c.amount > 0);
  const attempt = (act: () => void) => {
    setError('');
    try {
      act();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'It could not be saved.');
    }
  };
  const approve = () =>
    attempt(() => {
      dbStore.approvePO(po.id, currentUser.name, currentUser.role);
      playChime('approve');
      showToast(say('{po} approved and issued.', { po: po.po_number }), 'success');
      onApproved();
    });
  const reject = (e: React.FormEvent) => {
    e.preventDefault();
    attempt(() => {
      dbStore.rejectStorePO(po.id, reason, currentUser);
      showToast(say('{po} rejected. {name} is told why.', { po: po.po_number, name: po.created_by_name }), 'success');
    });
  };
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="font-bold text-right">{value}</dd>
    </div>
  );

  return (
    <article
      id={`po-card-${po.id}`}
      data-testid={`store-approval-${po.id}`}
      className={`rounded-2xl bg-surface border border-amber-500/40 shadow-sm p-4 space-y-3 text-sm text-slate-900 dark:text-slate-100 ${highlighted ? 'ring-2 ring-teal-500/60' : ''}`}
    >
      <div>
        <span className="inline-block px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs font-bold">{isDirector ? say('Waiting for your approval') : say('Waiting for the Director')}</span>
        <h2 className="mt-2 text-lg font-black">{say('Purchase for {store}', { store: say(storeNameOf(po)) })}</h2>
        <p className="text-slate-600 dark:text-slate-300">
          <span className="font-mono">{po.po_number}</span>. {say('For our own stock. No site has asked for it.')}
        </p>
      </div>
      <dl className="space-y-1.5 border-t border-line pt-3">
        {row(say('Raised by'), `${po.created_by_name}, ${formatDate(poDateOf(po))}`)}
        {row(say('Store incharge'), inchargeText(po))}
        {row(say('Party'), po.vendor_name)}
        {po.advance_amount_paid > 0 && row(say('Advance already paid'), formatINR(po.advance_amount_paid))}
        {po.remarks?.trim() && row(say('Remarks'), po.remarks.trim())}
      </dl>
      <div className="border-t border-line pt-3">
        <h3 className="font-bold">{say('Items')}</h3>
        <ul className="divide-y divide-line">
          {po.items.map((l) => (
            <li key={l.id} className="py-2 flex justify-between gap-3">
              <span>
                <strong className="block">{l.item_name}</strong>
                <span className="text-slate-600 dark:text-slate-300">
                  {say('{qty} at {rate}, GST {gst}%', { qty: `${formatQty(l.quantity)} ${l.unit}`, rate: formatRate(l.rate), gst: l.gst_percent })}
                </span>
              </span>
              <strong className="whitespace-nowrap">{formatINR(l.amount)}</strong>
            </li>
          ))}
          {charges.map((c) => (
            <li key={c.id} className="py-2 flex justify-between gap-3">
              <span>
                {c.name?.trim() || (c.kind === 'freight' ? 'Freight' : 'Other charge')}, GST {c.gst_percent}%
              </span>
              <strong>{formatINR(c.amount)}</strong>
            </li>
          ))}
        </ul>
        <p className="border-t border-line pt-2 flex justify-between gap-3 text-base font-black">
          <span>{say('Total with GST')}</span>
          <span>{formatINR(po.grand_total)}</span>
        </p>
      </div>
      <POQuotesView po={po} />
      {error && (
        <p role="alert" className="font-bold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      {isDirector && rejecting ? (
        <form ref={rejectForm} onSubmit={reject} className="space-y-2.5">
          <label className="block font-bold">
            {say('Why is it rejected?')}
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              autoFocus
              placeholder={say('{name} will see this', { name: po.created_by_name })}
              className="mt-1 w-full rounded-xl border border-line bg-surface-muted p-2.5 font-normal"
            />
          </label>
          {po.advance_amount_paid > 0 && <p>{say('An advance of {amount} is already paid on this PO. Rejecting it does not bring the money back.', { amount: formatINR(po.advance_amount_paid) })}</p>}
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={() => setRejecting(false)} className="min-h-[48px] rounded-xl border border-line font-bold">
              {say('Go back')}
            </button>
            <button type="submit" disabled={!reason.trim()} className="min-h-[48px] rounded-xl bg-rose-700 text-white font-bold disabled:opacity-50">
              {say('Reject PO')}
            </button>
          </div>
        </form>
      ) : isDirector ? (
        <div className="grid sm:grid-cols-2 gap-2.5">
          <button type="button" onClick={approve} className="min-h-[48px] rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-black flex items-center justify-center gap-2">
            <Check className="w-5 h-5" aria-hidden="true" />
            {say('Approve and issue PO')}
          </button>
          <button type="button" onClick={() => setRejecting(true)} className="min-h-[48px] rounded-xl border border-line font-bold text-rose-700 dark:text-rose-400">
            {say('Reject')}
          </button>
        </div>
      ) : null}
      {!rejecting && currentUser.role !== 'site_engineer' && !isViewOnly(currentUser) && (
        <button type="button" onClick={onEdit} className="min-h-[40px] text-teal-700 dark:text-teal-400 font-bold flex items-center gap-1.5">
          <Edit className="w-4 h-4" aria-hidden="true" />
          {say('Edit')}
        </button>
      )}
    </article>
  );
}
