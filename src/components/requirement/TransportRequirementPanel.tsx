'use client';

import { isViewOnly } from '@/lib/view-only';
import type { VehicleRestLine } from '@/lib/stock-issue';
import React, { useState } from 'react';
import { CheckCircle2, PackageOpen, XCircle } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { formatQty } from '@/lib/amounts';
import { isTDOwnRequirement, mayApproveTDRequirement, mayIssueFromStock, tdApproverText } from '@/lib/transport-dept';
import { StockIssueDialog } from './StockIssueDialog';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import type { Challan, SiteRequirement } from '@/types';

const STAGE: Record<string, { text: string; tone: string }> = {
  Dispatched: { text: 'On its way', tone: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30' },
  Received: { text: 'Received at site', tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
  Discrepancy: { text: 'Received, short', tone: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  Rejected: { text: 'Rejected, back in stock', tone: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30' },
};

const COMPLETE_TEXT = {
  marked: 'Marked complete',
  'all-sent': 'Sent in full from stock',
  covered: 'Everything sent or ordered',
  ordered: 'Ordered',
} as const;

function StockChallanRow({ challan }: { challan: Challan }) {
  const stage = STAGE[challan.status ?? 'Dispatched'] ?? STAGE.Dispatched;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
      <span className="min-w-0">
        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{challan.challan_number}</span>
        <span className="text-slate-500 dark:text-slate-400">
          {' '}
          from stock: {challan.lines.map((l) => `${formatQty(l.qty_sent_site)} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' ')).join(', ')}
        </span>
      </span>
      <span className="flex items-center gap-2">
        <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${stage.tone}`}>{stage.text}</span>
        {/* While deleting is on: for whoever issued it and the Director (QA 1112, T17) */}
        <DeleteEntryButton kind="challan" record={challan as unknown as { id: string } & Record<string, unknown>} />
      </span>
    </li>
  );
}

/**
 * What a requirement for the Transport Department adds to its row (client's note "Transport department.pdf"):
 *  - T.D's own requirement (case 4) is approved here by the account the Director named, or the Director, with no
 *    "which Director" question;
 *  - once approved, T.D issues it from stock (case 1), orders it (case 2) or both (case 3): every stock challan with
 *    its stage, and per typed line what was asked, sent from stock, ordered and left, until it is served in full or
 *    marked complete.
 */
export function TransportRequirementPanel({
  req,
  onRaisePO,
}: {
  req: SiteRequirement;
  /** Issue PO on this requirement, offered after a stock challan that leaves some still to find (client 11 Dec, item 2.3). */
  onRaisePO?: (req: SiteRequirement, vehicleRest?: VehicleRestLine[]) => void;
}) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const [issuing, setIssuing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [note, setNote] = useState('');
  const users = dbStore.getUsers();
  const me = users.find((u) => u.id === currentUser?.id) ?? currentUser;
  const isTD = Boolean(currentUser && dbStore.isForTD(req));
  const canIssueStore = Boolean(currentUser && req.status === 'Approved' && mayIssueFromStock(me));
  if (!currentUser || (!isTD && !canIssueStore)) return null;
  const tdOwn = isTDOwnRequirement(req, dbStore.getSites());
  const serving = req.status === 'Approved' ? dbStore.getServing(req) : null;
  const purchaseSide = currentUser.role !== 'site_engineer' && !isViewOnly(currentUser);

  const decide = (status: 'Approved' | 'Rejected') => {
    try {
      dbStore.updateRequirementStatus(
        req.id,
        status,
        status === 'Approved' ? `Approved by ${currentUser.name} for the Transport Department` : `Rejected by ${currentUser.name}`,
        currentUser.name,
        currentUser.role,
        undefined,
        currentUser.id
      );
      showToast(status === 'Approved' ? `${req.id} approved` : `${req.id} rejected`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save.', 'warning');
    }
  };

  const markComplete = () => {
    try {
      dbStore.markRequirementComplete(req.id, note, currentUser);
      setCompleting(false);
      setNote('');
      showToast(`${req.id} marked complete`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not mark it complete.', 'warning');
    }
  };

  return (
    <div className="w-full space-y-2" data-testid={`td-panel-${req.id}`}>
      {tdOwn && req.status === 'Submitted' && (
        <div className="flex flex-wrap items-center gap-2">
          {mayApproveTDRequirement(currentUser, users) ? (
            <>
              <button
                type="button"
                onClick={() => decide('Approved')}
                data-testid="td-approve"
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                Approve for T.D
              </button>
              <button
                type="button"
                onClick={() => decide('Rejected')}
                className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1 active:scale-95"
              >
                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                Reject
              </button>
            </>
          ) : (
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">Waiting for approval by {tdApproverText(users)}</span>
          )}
        </div>
      )}
      {tdOwn && req.td_approver_name && req.status === 'Approved' && (
        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400" data-testid="td-approver">
          Approved by {req.td_approver_name} (T.D approver)
        </p>
      )}

      {serving && (
        <>
          {serving.stockChallans.length > 0 && (
            <ul className="space-y-1 text-xs" aria-label={`Sent from stock for ${req.id}`} data-testid={`stock-challans-${req.id}`}>
              {serving.stockChallans.map((c) => (
                <StockChallanRow key={c.id} challan={c} />
              ))}
            </ul>
          )}
          {serving.lines.length > 0 && (serving.stockChallans.length > 0 || serving.pos.length > 0) && (
            <table className="w-full text-xs" aria-label={`What is left on ${req.id}`} data-testid={`serving-${req.id}`}>
              <thead className="text-left text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-1 font-semibold">Item</th>
                  <th className="py-1 font-semibold text-right">Asked</th>
                  <th className="py-1 font-semibold text-right">From stock</th>
                  <th className="py-1 font-semibold text-right">Ordered</th>
                  <th className="py-1 font-semibold text-right">Left</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {serving.lines.map((l) => (
                  <tr key={l.key}>
                    <td className="py-1">{l.item}</td>
                    <td className="py-1 text-right font-mono">
                      {formatQty(l.asked)} {l.unit}
                    </td>
                    <td className="py-1 text-right font-mono">{formatQty(l.fromStock)}</td>
                    <td className="py-1 text-right font-mono">{formatQty(l.ordered)}</td>
                    <td className={`py-1 text-right font-mono font-bold ${l.left > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}`}>{formatQty(l.left)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {serving.complete ? (
              <span className="px-2 py-0.5 rounded-full text-xs font-bold border bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" data-testid="served-complete">
                {COMPLETE_TEXT[serving.completeBy!]}
                {serving.completeBy === 'marked' && req.served_complete_by ? ` by ${req.served_complete_by}: ${req.served_complete_note ?? ''}` : ''}
              </span>
            ) : (
              <>
                {mayIssueFromStock(users.find((u) => u.id === currentUser.id) ?? currentUser) && (
                  <button
                    type="button"
                    onClick={() => setIssuing(true)}
                    data-testid="issue-from-stock"
                    className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95"
                  >
                    <PackageOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    Issue from stock
                  </button>
                )}
                {purchaseSide && (serving.stockChallans.length > 0 || serving.pos.length > 0) &&
                  (completing ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <label className="sr-only" htmlFor={`complete-note-${req.id}`}>
                        Why nothing more is needed
                      </label>
                      <input
                        id={`complete-note-${req.id}`}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Why nothing more is needed"
                        className="h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs min-w-[12rem]"
                      />
                      <button type="button" onClick={markComplete} disabled={!note.trim()} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">
                        Mark complete
                      </button>
                      <button type="button" onClick={() => setCompleting(false)} className="px-2 py-1.5 text-xs font-bold text-slate-500">
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setCompleting(true)} className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold">
                      Mark complete
                    </button>
                  ))}
              </>
            )}
          </div>
        </>
      )}
      {issuing && <StockIssueDialog req={req} onClose={() => setIssuing(false)} onRaisePO={onRaisePO} />}
    </div>
  );
}
