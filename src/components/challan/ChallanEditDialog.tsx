'use client';

import React, { useState } from 'react';
import { MAX_PERSON_NAME } from '@/lib/utils';
import { Check, Clock, Pencil, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { cancelsChallan, challanEditProblem, quantityLocked } from '@/lib/challan-edit';
import { formatQty } from '@/lib/amounts';
import { formatDateTime, todayDateKey } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import type { Challan, ChallanEditChanges } from '@/types';

/**
 * Changing a saved challan (Sunny, 20 Dec): the vehicle, date, e-way bill, remarks and what each line sends, and on a
 * challan of several POs which POs stay on it. The Director's change is made at once; anyone else's goes to the
 * Director, and the challan shows it waiting until the Director approves or refuses it.
 */

const box = 'w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs';

/** "Change" on a challan still on its way, for the purchase team and the Director. */
export function ChallanEditButton({ challan, className }: { challan: Challan; className?: string }) {
  const { currentUser } = useAuth();
  const [open, setOpen] = useState(false);
  if (!currentUser || currentUser.role === 'site_engineer') return null;
  const members = dbStore.getChallanGroup(challan);
  if (challanEditProblem(members) || members[0]?.pending_edit) return null;
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        data-testid={`challan-edit-${challan.id}`}
        aria-label={`Change challan ${challan.challan_number}`}
        className={
          className ??
          'px-2.5 py-1 rounded-xl border border-line text-slate-700 dark:text-slate-200 bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1 active:scale-95'
        }
      >
        <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Change
      </button>
      {open && <ChallanEditDialog challan={challan} onClose={() => setOpen(false)} />}
    </>
  );
}

export function ChallanEditDialog({ challan, onClose }: { challan: Challan; onClose: () => void }) {
  const { currentUser } = useAuth();
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: `challan-edit-${challan.id}`, priority: 60 });
  const members = dbStore.getChallanGroup(challan);
  const lead = members[0] ?? challan;
  const isDirector = currentUser?.role === 'director';
  const [vehicle, setVehicle] = useState(lead.vehicle_number);
  const [date, setDate] = useState(lead.challan_date || lead.date);
  const [eway, setEway] = useState(lead.eway_bill_number ?? '');
  const [remarks, setRemarks] = useState(lead.remarks ?? '');
  const [takenBy, setTakenBy] = useState(lead.taken_by_name ?? '');
  const [qty, setQty] = useState<Record<string, number | undefined>>(() =>
    Object.fromEntries(members.flatMap((c) => c.lines.map((l) => [l.id, l.qty_sent_site])))
  );
  const [removing, setRemoving] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const merged = members.length > 1;

  const changes = (): ChallanEditChanges => ({
    ...(vehicle.trim() !== lead.vehicle_number ? { vehicle_number: vehicle.trim() } : {}),
    ...(date !== (lead.challan_date || lead.date) ? { date } : {}),
    ...(eway.trim() !== (lead.eway_bill_number ?? '') ? { eway_bill_number: eway.trim() } : {}),
    ...(takenBy.trim() !== (lead.taken_by_name ?? '') ? { taken_by_name: takenBy.trim() } : {}),
    ...(remarks.trim() !== (lead.remarks ?? '').trim() ? { remarks: remarks.trim() } : {}),
    lines: members
      .filter((c) => !removing.has(c.id))
      .flatMap((c) => c.lines)
      .filter((l) => qty[l.id] !== undefined && Math.abs((qty[l.id] ?? 0) - l.qty_sent_site) > 1e-9)
      .map((l) => ({ line_id: l.id, qty_sent_site: qty[l.id] ?? 0 })),
    ...(removing.size > 0 ? { remove_challan_ids: [...removing] } : {}),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!currentUser) return;
    const missing = members.filter((c) => !removing.has(c.id)).flatMap((c) => c.lines).find((l) => qty[l.id] === undefined);
    if (missing) return setError(`${missing.item_name}: enter the quantity sent (0 or more).`);
    setSaving(true);
    try {
      dbStore.requestChallanEdit(lead.id, changes(), reason, currentUser);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the change.');
      setSaving(false);
    }
  };

  const cancelling = cancelsChallan(members, { remove_challan_ids: [...removing] });
  const toggleRemove = (id: string) =>
    setRemoving((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/60" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Change challan ${lead.challan_number}`}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        data-testid="challan-edit-dialog"
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Pencil className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" /> Change challan {lead.challan_number}
            </h2>
            <p className="text-slate-600 dark:text-slate-300 mt-0.5">
              {merged ? `${members.length} POs: ${members.map((c) => c.po_number).join(', ')}` : lead.po_id ? lead.po_number : lead.site_from_name} to {lead.site_to_name}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200">
          {isDirector
            ? 'You are the Director: the change is made as soon as you save it.'
            : 'The change goes to the Director. The challan stays as it is until the Director approves it.'}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="font-bold">
            Vehicle number
            <input value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} className={`mt-1 ${box} font-mono`} aria-label="Vehicle number" />
          </label>
          <label className="font-bold">
            Taken by
            <input value={takenBy} onChange={(e) => setTakenBy(e.target.value)} maxLength={MAX_PERSON_NAME} className={`mt-1 ${box}`} aria-label="Taken by" />
          </label>
          <label className="font-bold">
            Challan date
            <DateField value={date} max={todayDateKey()} onChange={(d) => setDate(d || date)} aria-label="Challan date" className={`mt-1 ${box} pr-9`} />
          </label>
          <label className="font-bold">
            E-way bill
            <input value={eway} onChange={(e) => setEway(e.target.value)} className={`mt-1 ${box}`} aria-label="E-way bill" />
          </label>
          <label className="font-bold">
            Remarks
            <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className={`mt-1 ${box}`} aria-label="Remarks" />
          </label>
        </div>

        {members.map((c) => {
          const off = removing.has(c.id);
          return (
            <div key={c.id} className={`rounded-xl border border-line overflow-hidden ${off ? 'opacity-60' : ''}`}>
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-slate-50 dark:bg-slate-800/60">
                <span className="font-mono font-bold">{c.po_id ? c.po_number : 'From store'}{merged && <span className="ml-1.5 font-sans font-semibold">{c.vendor_name}</span>}</span>
                {merged && (
                  <label className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                    <input type="checkbox" checked={off} onChange={() => toggleRemove(c.id)} aria-label={`Take ${c.po_number} off this challan`} />
                    Take off this challan
                  </label>
                )}
              </div>
              <table className="w-full text-left">
                <thead>
                  <tr className="text-slate-500 dark:text-slate-400">
                    <th className="p-2">Item</th>
                    <th className="p-2 text-right">Sent now</th>
                    <th className="p-2 text-right">Change to</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {c.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="p-2 font-semibold">
                        {l.item_name}
                        {quantityLocked(l) && <span className="block font-normal text-slate-500">Part kept at Head Office: quantity fixed</span>}
                      </td>
                      <td className="p-2 text-right font-mono">{formatQty(l.qty_sent_site)}</td>
                      <td className="p-2 text-right">
                        <NumberField
                          decimals={3}
                          value={qty[l.id] ?? 0}
                          disabled={off || quantityLocked(l)}
                          onValueChange={(v) => setQty((prev) => ({ ...prev, [l.id]: v ?? undefined }))}
                          aria-label={`${c.po_number} ${l.item_name} quantity sent`}
                          className="w-24 h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}

        {!merged && (
          <label className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
            <input type="checkbox" checked={removing.has(lead.id)} onChange={() => toggleRemove(lead.id)} aria-label="Cancel this challan" />
            Cancel this challan: nothing was sent on it (what it carried is outstanding again)
          </label>
        )}
        {merged && cancelling && <p className="font-semibold text-rose-700 dark:text-rose-300">Every PO is taken off: the challan is cancelled.</p>}

        <label className="block font-bold">
          Why is it being changed?
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={`mt-1 ${box}`} aria-label="Reason for the change" placeholder="e.g. vehicle changed at the shop" />
        </label>

        {error && (
          <p role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-semibold">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-xl border border-line font-bold">
            Back
          </button>
          <button type="submit" disabled={saving} data-testid="challan-edit-save" className="h-10 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-bold">
            {isDirector ? 'Save change' : 'Send to Director for approval'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** A change waiting on a challan: the Director approves or refuses it; whoever asked can take it back. */
export function PendingChallanEdit({ challan }: { challan: Challan }) {
  const { currentUser } = useAuth();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const holder = dbStore.getChallanGroup(challan)[0] ?? challan;
  const request = holder.pending_edit;
  if (!request || !currentUser) return null;
  const isDirector = currentUser.role === 'director';
  const act = (run: () => void) => {
    setError('');
    try {
      run();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not do that.');
    }
  };
  return (
    <div data-testid={`challan-pending-edit-${holder.id}`} className="w-full rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-1.5 text-xs text-amber-900 dark:text-amber-100">
      <p className="font-bold flex items-center gap-1.5">
        <Clock className="w-3.5 h-3.5" aria-hidden="true" /> Change waiting for the Director: {request.summary}
      </p>
      <p>
        Asked by {request.requested_by_name}, {formatDateTime(request.requested_at)}. Reason: {request.reason}
      </p>
      {isDirector ? (
        <div className="flex flex-wrap items-center gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note to whoever asked" className="h-8 px-2 rounded-lg border border-amber-500/40 bg-white dark:bg-slate-900 flex-1 min-w-[140px]" />
          <button
            type="button"
            data-testid="challan-edit-approve"
            onClick={() => act(() => dbStore.decideChallanEdit(holder.id, true, currentUser, note))}
            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1"
          >
            <Check className="w-3.5 h-3.5" /> Approve
          </button>
          <button
            type="button"
            data-testid="challan-edit-refuse"
            onClick={() => act(() => dbStore.decideChallanEdit(holder.id, false, currentUser, note))}
            className="h-8 px-3 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 bg-white dark:bg-slate-900 font-bold"
          >
            Refuse
          </button>
        </div>
      ) : request.requested_by_id === currentUser.id ? (
        <button type="button" onClick={() => act(() => dbStore.withdrawChallanEdit(holder.id, currentUser))} className="h-8 px-3 rounded-lg border border-amber-500/40 bg-white dark:bg-slate-900 font-bold">
          Take the change back
        </button>
      ) : null}
      {error && (
        <p role="alert" className="font-semibold text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}

/** The Director's list of challan changes waiting, at the top of the Challan tab. */
export function PendingChallanEditsPanel() {
  const { currentUser } = useAuth();
  const pending = dbStore.getPendingChallanEdits();
  if (currentUser?.role !== 'director' || pending.length === 0) return null;
  return (
    <section aria-label="Challan changes waiting for you" data-testid="challan-edits-panel" className="rounded-2xl border border-amber-500/40 bg-surface p-3 space-y-2">
      <h3 className="text-xs font-bold text-amber-700 dark:text-amber-300">
        {pending.length} challan {pending.length === 1 ? 'change' : 'changes'} waiting for you
      </h3>
      <ul className="space-y-2">
        {pending.map((c) => (
          <li key={c.id} className="space-y-1">
            <span className="text-xs font-mono font-bold">
              {c.challan_number} · {c.group_po_numbers?.length ? c.group_po_numbers.join(', ') : c.po_id ? c.po_number : 'From store'} · {c.site_to_name}
            </span>
            <PendingChallanEdit challan={c} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The changes made to a challan, approved or refused, under it. */
export function ChallanEditHistory({ challan }: { challan: Challan }) {
  const holder = dbStore.getChallanGroup(challan)[0] ?? challan;
  const history = holder.edit_history ?? [];
  if (history.length === 0) return null;
  return (
    <details className="w-full text-xs text-slate-500 dark:text-slate-400">
      <summary className="cursor-pointer font-semibold">Changes ({history.length})</summary>
      <ul className="mt-1 space-y-0.5">
        {history.map((h) => (
          <li key={`${h.id}-${h.decided_at}`}>
            {h.decision === 'Approved' ? 'Changed' : 'Refused'}: {h.summary}. Asked by {h.requested_by_name}
            {h.decision === 'Approved' && h.requested_by_name === h.decided_by_name ? '' : `, ${h.decision.toLowerCase()} by ${h.decided_by_name}`} on {formatDateTime(h.decided_at)}
            {h.note ? ` (${h.note})` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}
