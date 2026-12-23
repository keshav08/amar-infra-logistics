'use client';

import React, { useState } from 'react';
import { Truck, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { sortAZ } from '@/lib/sort-az';
import { takesTDSettings, type TDFlags } from '@/lib/transport-dept';
import type { UserProfile } from '@/types';

const ROLE_LABEL: Partial<Record<UserProfile['role'], string>> = { purchase_head: 'Purchase Head', purchaser: 'Purchase Associate' };

const COLUMNS: { key: keyof TDFlags; label: string; help: string }[] = [
  { key: 'transport_department', label: 'In T.D', help: 'Sees and serves the requirements sent to the Transport Department' },
  { key: 'may_issue_from_stock', label: 'Issues from stock', help: 'May issue from its own store: T.D\'s, the mess\'s, or the main store (Piyush Sir\'s)' },
  { key: 'mess_store', label: 'Mess store', help: 'Keeps the mess\'s own stock: sees and issues only that. Without this or In T.D, an account that issues from stock keeps the main store' },
  { key: 'approves_td_requirements', label: "Approves T.D's requirements", help: 'Approves what T.D buys for itself, at Transport Dept' },
  { key: 'may_enter_opening_stock', label: 'Enters opening stock', help: 'May enter the opening stock at Head Office' },
  {
    key: 'full_rights',
    label: 'Full rights: A to Z',
    help: 'Also approves requirements (naming the Director), receives goods (GRN), and back-dates each step while past dates are on',
  },
];

const flagsOf = (u: UserProfile): TDFlags => ({
  transport_department: Boolean(u.transport_department),
  may_issue_from_stock: Boolean(u.may_issue_from_stock),
  approves_td_requirements: Boolean(u.approves_td_requirements),
  may_enter_opening_stock: Boolean(u.may_enter_opening_stock),
  full_rights: Boolean(u.full_rights),
  mess_store: Boolean(u.mess_store),
});

/**
 * The Director's Transport Department settings (client's note, decision B): which accounts are in T.D, which of them
 * may issue from Head Office stock, who approves T.D's own requirements and who may enter opening stock. With nobody
 * ticked, the Director does each step.
 */
export function TransportSettingsDialog({
  actor,
  onClose,
  onDone,
}: {
  actor: Pick<UserProfile, 'id' | 'name' | 'role'>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const accounts = sortAZ(
    dbStore.getUsers().filter((u) => takesTDSettings(u) && (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at),
    (u) => u.name
  );
  const [flags, setFlags] = useState<Record<string, TDFlags>>(() => Object.fromEntries(accounts.map((u) => [u.id, flagsOf(u)])));
  const [error, setError] = useState('');

  const toggle = (userId: string, key: keyof TDFlags) =>
    setFlags((prev) => {
      const next = { ...prev[userId], [key]: !prev[userId][key] };
      // One store each
      if (key === 'mess_store' && next.mess_store) next.transport_department = false;
      if (key === 'transport_department' && next.transport_department) next.mess_store = false;
      return { ...prev, [userId]: next };
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const changed = dbStore.setTransportSettings(
        accounts.map((u) => ({ userId: u.id, ...flags[u.id] })),
        actor
      );
      onDone(changed.length > 0 ? `Saved the Transport Department settings (${changed.length} ${changed.length === 1 ? 'account' : 'accounts'})` : 'Nothing changed');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the settings.');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Transport Department"
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        data-testid="transport-settings-dialog"
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Truck className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            Transport Department and stores
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Tick who does what. Where nobody is ticked, you do that step yourself: you can always issue from stock, approve
          T.D&apos;s requirements and enter opening stock.
        </p>
        {accounts.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No Purchase Head or Purchase Associate account is approved yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2 font-semibold">Account</th>
                  {COLUMNS.map((c) => (
                    <th key={c.key} className="py-1.5 px-1 font-semibold text-center" title={c.help}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {accounts.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2 pr-2">
                      <span className="font-semibold">{u.name}</span>
                      <span className="block text-slate-500 dark:text-slate-400">{ROLE_LABEL[u.role]}</span>
                    </td>
                    {COLUMNS.map((c) => {
                      return (
                        <td key={c.key} className="py-2 px-1 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(flags[u.id][c.key])}
                            onChange={() => toggle(u.id, c.key)}
                            aria-label={`${c.label}: ${u.name}`}
                            title={c.help}
                            className="w-4 h-4 accent-teal-600 disabled:opacity-40"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            Cancel
          </button>
          <button type="submit" className="px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold">
            Save settings
          </button>
        </div>
      </form>
    </div>
  );
}
