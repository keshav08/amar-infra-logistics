'use client';

import React, { useEffect, useState } from 'react';
import { Banknote, Search, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { bankDetailsProblem, canEditBankDetails, hasBankDetails, maskAccount, tidyBankDetails } from '@/lib/party-bank';
import type { VendorMaster } from '@/types';

type Show = 'missing' | 'saved' | 'all';
const PAGE = 50;

/**
 * Party bank details (19 Dec): the Director's screen to enter and change the account each party is paid into. The
 * bank file (Payments, "Bank file") pays only parties with an account number and IFSC here.
 */
export function PartyBankDetailsModal({ isOpen, onClose, initialShow = 'missing' }: { isOpen: boolean; onClose: () => void; initialShow?: Show }) {
  useModalDismiss({ isOpen, onDismiss: onClose, modalId: 'party-bank-details', priority: 20 });
  if (!isOpen) return null;
  return <PartyBankDetailsScreen onClose={onClose} initialShow={initialShow} />;
}

function PartyBankDetailsScreen({ onClose, initialShow }: { onClose: () => void; initialShow: Show }) {
  const { currentUser } = useAuth();
  const [, setTick] = useState(0);
  useEffect(() => dbStore.subscribe(() => setTick((v) => v + 1)), []);
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<Show>(initialShow);
  const [limit, setLimit] = useState(PAGE);
  const [editingId, setEditingId] = useState<string | null>(null);
  const mayEdit = canEditBankDetails(currentUser);

  const vendors = dbStore.getVendors().filter((v) => !(v as { deleted_at?: string }).deleted_at);
  const savedCount = vendors.filter((v) => hasBankDetails(v)).length;
  const q = query.trim().toLowerCase();
  const list = [...vendors]
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'en', { sensitivity: 'base' }))
    .filter((v) => (show === 'all' ? true : show === 'saved' ? hasBankDetails(v) : !hasBankDetails(v)))
    .filter((v) => !q || [v.name, v.account_number, v.ifsc, v.bank_name, v.assigned_owner].some((f) => (f ?? '').toLowerCase().includes(q)));

  const tabs: { id: Show; label: string; count: number }[] = [
    { id: 'missing', label: 'No bank details', count: vendors.length - savedCount },
    { id: 'saved', label: 'Saved', count: savedCount },
    { id: 'all', label: 'All', count: vendors.length },
  ];

  return (
    <div className="fixed inset-0 z-70 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4" data-testid="party-bank-details">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="party-bank-title"
        className="w-full max-w-3xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 max-h-[92vh] flex flex-col gap-3 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Banknote className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h3 id="party-bank-title" className="font-bold text-sm">
                Party bank details
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {savedCount} of {vendors.length} parties have an account and IFSC. The bank file pays only these.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        {!mayEdit && (
          <p role="note" className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300">
            Only the Director enters or changes bank details. Ask the Director to add the ones missing.
          </p>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Search parties</span>
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
              placeholder="Search party, account, IFSC"
              className="w-full h-10 sm:h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-2"
              data-testid="party-bank-search"
            />
          </label>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800" role="group" aria-label="Show">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={show === tab.id}
                onClick={() => {
                  setShow(tab.id);
                  setLimit(PAGE);
                }}
                className={`px-2.5 h-8 rounded-lg font-bold whitespace-nowrap ${
                  show === tab.id ? 'bg-teal-600 text-white shadow' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                data-testid={`party-bank-show-${tab.id}`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
        </div>

        <ul className="overflow-y-auto -mx-1 px-1 divide-y divide-slate-200 dark:divide-slate-800 min-h-0 flex-1">
          {list.length === 0 && (
            <li className="py-8 text-center text-slate-500 dark:text-slate-400">
              {query ? 'No party matches this search.' : show === 'missing' ? 'Every party has bank details.' : 'No parties here.'}
            </li>
          )}
          {list.slice(0, limit).map((v) => (
            <li key={v.id} className="py-2.5" data-testid={`party-bank-row-${v.id}`}>
              {editingId === v.id ? (
                <BankDetailsForm vendor={v} onDone={() => setEditingId(null)} />
              ) : (
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-bold truncate">{v.name}</p>
                    {hasBankDetails(v) ? (
                      <p className="text-slate-600 dark:text-slate-300 font-mono truncate">
                        A/c {maskAccount(v.account_number)} · {v.ifsc}
                        {v.bank_name ? <span className="font-sans"> · {v.bank_name}</span> : null}
                      </p>
                    ) : (
                      <p className="text-amber-700 dark:text-amber-400">No bank details: left out of the bank file</p>
                    )}
                  </div>
                  {mayEdit && (
                    <button
                      type="button"
                      onClick={() => setEditingId(v.id)}
                      className="h-8 px-3 rounded-lg font-bold border border-teal-600 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950 shrink-0"
                      data-testid={`party-bank-edit-${v.id}`}
                    >
                      {hasBankDetails(v) ? 'Change' : 'Add'}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
          {list.length > limit && (
            <li className="py-3 text-center">
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="font-bold text-teal-700 dark:text-teal-400 hover:underline">
                Show more ({list.length - limit} left)
              </button>
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}

function BankDetailsForm({ vendor, onDone }: { vendor: VendorMaster; onDone: () => void }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const had = hasBankDetails(vendor);
  const [bankName, setBankName] = useState(vendor.bank_name ?? '');
  const [account, setAccount] = useState(had ? vendor.account_number : '');
  const [confirm, setConfirm] = useState('');
  const [ifsc, setIfsc] = useState(had ? vendor.ifsc : '');
  const [error, setError] = useState('');
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const accountChanged = tidyBankDetails({ bank_name: '', account_number: account, ifsc: '' }).account_number !== (had ? vendor.account_number : '');

  const save = (details: { bank_name: string; account_number: string; ifsc: string }, needsConfirm: boolean) => {
    const problem = bankDetailsProblem(details, needsConfirm ? confirm : undefined);
    if (problem) return setError(problem);
    if (!details.account_number.trim() && !details.ifsc.trim() && !details.bank_name.trim() && !had) return setError('Type the account number.');
    try {
      dbStore.setPartyBankDetails(vendor.id, details, currentUser);
      showToast(details.account_number.trim() ? `Bank details saved for ${vendor.name}.` : `Bank details taken off ${vendor.name}.`, 'success');
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bank details were not saved.');
    }
  };

  const input = 'w-full h-10 sm:h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2';
  const id = (f: string) => `bank-${f}-${vendor.id}`;
  return (
    <form
      className="space-y-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
      onSubmit={(e) => {
        e.preventDefault();
        save({ bank_name: bankName, account_number: account, ifsc }, accountChanged);
      }}
      data-testid={`party-bank-form-${vendor.id}`}
    >
      <p className="font-bold">{vendor.name}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label htmlFor={id('account')} className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Account number
          </label>
          <input id={id('account')} value={account} onChange={(e) => setAccount(e.target.value)} inputMode="numeric" autoComplete="off" autoFocus className={`${input} font-mono`} />
        </div>
        <div>
          <label htmlFor={id('confirm')} className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Account number again
          </label>
          <input
            id={id('confirm')}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            onPaste={(e) => e.preventDefault()}
            inputMode="numeric"
            autoComplete="off"
            disabled={!accountChanged}
            placeholder={accountChanged ? 'Type it again to check' : 'Unchanged'}
            className={`${input} font-mono disabled:opacity-60`}
          />
        </div>
        <div>
          <label htmlFor={id('ifsc')} className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
            IFSC
          </label>
          <input id={id('ifsc')} value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} autoComplete="off" maxLength={11} placeholder="SBIN0001234" className={`${input} font-mono uppercase`} />
        </div>
        <div>
          <label htmlFor={id('bank')} className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Bank and branch <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input id={id('bank')} value={bankName} onChange={(e) => setBankName(e.target.value)} autoComplete="off" className={input} />
        </div>
      </div>
      <p className="text-slate-500 dark:text-slate-400">The bank pays into this account in the party&apos;s name, {vendor.name}.</p>
      {error && (
        <p role="alert" className="text-rose-600 dark:text-rose-400 font-semibold">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="h-9 px-4 rounded-lg bg-teal-600 text-white font-bold hover:bg-teal-500">
          Save
        </button>
        <button type="button" onClick={onDone} className="h-9 px-3 rounded-lg font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
          Cancel
        </button>
        {had &&
          (confirmingRemove ? (
            <span className="inline-flex items-center gap-2 ml-auto">
              <span>Take these details off?</span>
              <button
                type="button"
                onClick={() => save({ bank_name: '', account_number: '', ifsc: '' }, false)}
                className="h-9 px-3 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-500"
              >
                Remove
              </button>
              <button type="button" onClick={() => setConfirmingRemove(false)} className="h-9 px-3 rounded-lg font-bold hover:bg-slate-200 dark:hover:bg-slate-800">
                Keep
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmingRemove(true)} className="h-9 px-3 rounded-lg font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950 ml-auto">
              Remove details
            </button>
          ))}
      </div>
    </form>
  );
}
