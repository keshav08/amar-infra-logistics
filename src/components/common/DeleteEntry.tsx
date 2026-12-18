'use client';

import React, { useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { DELETABLE_KIND_LABEL, entryCreatorId, type DeletableKind, type DeletePlan } from '@/lib/entry-delete';
import { formatINR } from '@/lib/utils';
import { formatQty } from '@/lib/amounts';

/**
 * Deleting a wrong entry while the Director's switch is on (Changes.pdf 3.1). The button shows only to whoever made
 * the entry and to the Director; the dialog lists everything that goes with it, with numbers and amounts, and asks
 * for the remark before anything is deleted.
 */

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
    : '';

/** The red banner on every screen while deleting is on, naming who turned it on and when. */
export function DeletingBanner() {
  const settings = dbStore.getAppSettings();
  if (!settings.allow_deleting_entries) return null;
  const by = settings.deleting_turned_on_by;
  return (
    <div role="status" data-testid="deleting-banner" className="w-full bg-rose-700 text-white text-xs font-bold px-3 py-2 text-center">
      Deleting is on{by ? ` (turned on by ${by}, ${when(settings.deleting_turned_on_at)})` : ''}. Whoever made an entry, and the
      Director, can delete it with everything after it.
    </div>
  );
}

/** The amber banner on every screen while stock count update is on (client 15 Dec, item 4). */
export function StockCountBanner() {
  const settings = dbStore.getAppSettings();
  if (!settings.allow_stock_count) return null;
  const by = settings.stock_count_turned_on_by;
  return (
    <div role="status" data-testid="stock-count-banner" className="w-full bg-amber-600 text-white text-xs font-bold px-3 py-2 text-center">
      Stock count update is on{by ? ` (turned on by ${by}, ${when(settings.stock_count_turned_on_at)})` : ''}. T.D and the Director can
      enter counted quantities on the Stock page.
    </div>
  );
}

/** "Delete" on an entry: only while deleting is on, and only for whoever made it and the Director. */
export function DeleteEntryButton({
  kind,
  record,
  className,
  onDeleted,
}: {
  kind: DeletableKind;
  record: { id: string } & Record<string, unknown>;
  className?: string;
  onDeleted?: (plan: DeletePlan) => void;
}) {
  const { currentUser } = useAuth();
  const [open, setOpen] = useState(false);
  if (!dbStore.isDeletingOn() || !currentUser) return null;
  const isDirector = currentUser.role === 'director';
  if (kind === 'payment') {
    // Only money actually paid can be deleted from a payment row, and only by the Director
    if (!isDirector || !(Number(record.amount_paid) > 0)) return null;
  } else if (!isDirector && entryCreatorId(kind, record) !== currentUser.id) {
    return null;
  }
  const label = kind === 'payment' ? 'Delete payment' : `Delete ${DELETABLE_KIND_LABEL[kind]}`;
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        aria-label={`${label} ${record.id}`}
        data-testid={`delete-${kind}-${record.id}`}
        className={
          className ??
          'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold'
        }
      >
        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
        {label}
      </button>
      {open && <DeleteEntryDialog kind={kind} id={record.id} onClose={() => setOpen(false)} onDeleted={onDeleted} />}
    </>
  );
}

/** Lists what goes, what comes back and any money paid, and deletes once a remark is given. */
export function DeleteEntryDialog({
  kind,
  id,
  onClose,
  onDeleted,
}: {
  kind: DeletableKind;
  id: string;
  onClose: () => void;
  onDeleted?: (plan: DeletePlan) => void;
}) {
  const { currentUser } = useAuth();
  const [remark, setRemark] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const planned = useMemo(() => {
    try {
      return { plan: dbStore.planDeletion(kind, id), problem: '' };
    } catch (err) {
      return { plan: null, problem: err instanceof Error ? err.message : 'This entry cannot be deleted.' };
    }
  }, [kind, id]);
  const plan = planned.plan;
  const refusal = plan && currentUser ? dbStore.deleteRefusal(plan, currentUser) : planned.problem;
  const count = plan ? plan.entries.length + 1 : 0;
  const title = plan ? (kind === 'payment' ? `Delete the payment on ${id}?` : `Delete ${plan.root.label}?`) : 'Delete';
  const backToWaiting = plan ? plan.rebuilt.flatMap((p) => p.grn_ids) : [];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError('');
    if (!plan || refusal || !currentUser) return;
    if (!remark.trim()) {
      setError(`Write a remark: why is this ${kind === 'payment' ? 'payment' : DELETABLE_KIND_LABEL[kind]} being deleted?`);
      return;
    }
    setDeleting(true);
    try {
      const done = dbStore.deleteEntry(kind, id, remark, currentUser);
      onDeleted?.(done);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Please try again.');
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/60">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        data-testid="delete-entry-dialog"
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              {title}
            </h2>
            {plan && (
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                {plan.root.detail}
                {plan.root.amount !== undefined ? `, ${formatINR(plan.root.amount)}` : ''}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} disabled={deleting} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {plan && kind === 'payment' && (
          <p className="text-xs text-slate-700 dark:text-slate-300">
            Only the payment goes: its amount, date and UTR. The bill stays approved and is owed again, and the site&apos;s spend falls by{' '}
            {formatINR(plan.paid)}.
          </p>
        )}

        {plan && plan.entries.length > 0 && (
          <table className="w-full text-xs" data-testid="delete-entry-list">
            <caption className="text-left font-bold text-slate-700 dark:text-slate-200 pb-1">These go with it</caption>
            <thead className="sr-only">
              <tr>
                <th>Entry</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {plan.entries.map((e) => (
                <tr key={`${e.kind}-${e.id}`}>
                  <td className="py-1.5 pr-2">
                    <span className="font-semibold">{e.label}</span>
                    {e.detail ? <span className="text-slate-500 dark:text-slate-400">, {e.detail}</span> : null}
                  </td>
                  <td className="py-1.5 text-right font-mono whitespace-nowrap">{e.amount !== undefined ? formatINR(e.amount) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {plan && kind !== 'payment' && (
          <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-1 list-disc pl-4" data-testid="delete-entry-effects">
            {plan.backToAwaitingPO.map((reqId) => (
              <li key={reqId}>{reqId} goes back to Awaiting PO.</li>
            ))}
            {backToWaiting.length > 0 && <li>{backToWaiting.join(', ')} go back to &quot;waiting for an invoice&quot;.</li>}
            {plan.creditorsFall > 0 && <li>Creditors falls by {formatINR(plan.creditorsFall)}.</li>}
            {plan.entries.length === 0 && backToWaiting.length === 0 && plan.backToAwaitingPO.length === 0 && <li>Nothing else goes with it.</li>}
          </ul>
        )}

        {plan && plan.stockChanges.length > 0 && (
          <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-1 list-disc pl-4" data-testid="delete-entry-stock">
            {plan.stockChanges.map((c) => (
              <li key={c.item}>
                Head Office stock of {c.item}: {formatQty(c.before)} → {formatQty(c.after)}
                {c.unit ? ` ${c.unit}` : ''}
                {c.after > c.before ? ' (back in stock)' : c.after < c.before ? ' (comes off stock)' : ''}.
              </li>
            ))}
          </ul>
        )}

        {plan && plan.paid > 0 && (
          <p role="note" className="text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl p-2.5">
            {formatINR(plan.paid)} has actually been paid in this chain. Only the Director can confirm this delete.
          </p>
        )}

        {plan && (plan.keptAsCredit.length > 0 || plan.keptAdvances.length > 0) && (
          // Money paid is not undone by a delete: it stays in Paid (QA 1112, J5)
          <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-1 list-disc pl-4" data-testid="delete-entry-kept">
            {plan.keptAsCredit.map((k) => (
              <li key={k.id}>
                {formatINR(k.amount)} paid on {k.id} stays in Paid: {k.vendorName} owes it back, and the row stays in Payments.
              </li>
            ))}
            {plan.keptAdvances.map((a) => (
              <li key={a.id}>
                Advance {a.id}, {formatINR(a.amount)} paid, stays in Payments.
              </li>
            ))}
          </ul>
        )}

        {refusal ? (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {refusal}
          </p>
        ) : (
          <div className="space-y-1">
            <label htmlFor="delete-remark" className="block text-xs font-bold">
              Remark *
            </label>
            <textarea
              id="delete-remark"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              rows={2}
              required
              aria-invalid={tried && !remark.trim()}
              placeholder={`Why is this ${kind === 'payment' ? 'payment' : DELETABLE_KIND_LABEL[kind]} being deleted?`}
              className="w-full rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs"
            />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nothing is erased: the entries leave every list and total, and stay in the audit log and the Director&apos;s Deleted entries.
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={deleting} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          {!refusal && plan && (
            <button type="submit" disabled={deleting} className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold">
              {deleting ? 'Deleting…' : kind === 'payment' ? 'Delete payment' : count === 1 ? 'Delete 1 entry' : `Delete ${count} entries`}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/** The Director's list of deletes made, newest first, each with its remark and full list. */
export function DeletedEntriesList() {
  const logs = dbStore.getDeletedEntries();
  const [openId, setOpenId] = useState<string | null>(null);
  const older = dbStore.olderHistoryToCome() && (
    <p className="text-xs text-slate-500 dark:text-slate-400">Older deletes show once this device has loaded from the server.</p>
  );
  if (logs.length === 0) return older || <p className="text-xs text-slate-500 dark:text-slate-400">Nothing has been deleted.</p>;
  return (
    <>
    {older}
    <ul className="divide-y divide-slate-200 dark:divide-slate-800 text-xs" data-testid="deleted-entries">
      {logs.map((log) => {
        const meta = (log.metadata ?? {}) as { root?: { label?: string }; entries?: Array<{ label: string; detail?: string; amount?: number }>; remark?: string; paid?: number };
        const more = meta.entries?.length ?? 0;
        const isOpen = openId === log.id;
        return (
          <li key={log.id} className="py-2">
            <button
              type="button"
              onClick={() => setOpenId(isOpen ? null : log.id)}
              aria-expanded={isOpen}
              className="w-full grid grid-cols-[5.5rem_1fr_auto] gap-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/60 rounded-lg px-1 py-0.5"
            >
              <span className="text-slate-500 dark:text-slate-400">{when(log.created_at)}</span>
              <span className="font-semibold">
                {meta.root?.label ?? log.entity_id}
                {more > 0 ? ` and ${more} more` : ''}
              </span>
              <span>{log.actor_name}</span>
            </button>
            {isOpen && (
              <div className="mt-1.5 ml-1 space-y-1 text-slate-600 dark:text-slate-300">
                <p>
                  <span className="font-bold">Remark:</span> {meta.remark ?? log.comment}
                </p>
                {(meta.paid ?? 0) > 0 && <p className="font-bold text-rose-700 dark:text-rose-300">Paid in the chain: {formatINR(meta.paid ?? 0)}</p>}
                {more > 0 && (
                  <ul className="list-disc pl-4">
                    {meta.entries!.map((e, i) => (
                      <li key={i}>
                        {e.label}
                        {e.detail ? `, ${e.detail}` : ''}
                        {e.amount !== undefined ? `, ${formatINR(e.amount)}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
    </>
  );
}
