'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { bankDetailsProblem, hasBankDetails, maskedAccount, mayEditPartyBank } from '@/lib/party-bank';
import type { VendorMaster } from '@/types';

type Vendor = Pick<VendorMaster, 'id' | 'name' | 'bank_name' | 'account_number' | 'ifsc'>;

const inputClass =
  'h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 font-mono text-slate-900 dark:text-slate-100 aria-[invalid=true]:border-rose-500';

/**
 * A party's bank details, where the bank file sends its money (QA 1812). Everyone who sees the party sees whether they
 * are in, with the account number masked; only the Director enters or changes them (Sunny, 19 Dec), typing the
 * account number twice.
 */
export function PartyBankDetails({ vendor }: { vendor: Vendor }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const mayEdit = mayEditPartyBank(currentUser);
  const [editing, setEditing] = useState(false);
  const [bankName, setBankName] = useState('');
  const [account, setAccount] = useState('');
  const [accountAgain, setAccountAgain] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [error, setError] = useState('');
  const present = hasBankDetails(vendor);

  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    setBankName(vendor.bank_name ?? '');
    setAccount(vendor.account_number && present ? vendor.account_number : '');
    setAccountAgain('');
    setIfsc(vendor.ifsc && present ? vendor.ifsc : '');
    setError('');
    setEditing(true);
  };

  const save = () => {
    const details = { bank_name: bankName, account_number: account, ifsc };
    const problem = bankDetailsProblem(details, accountAgain);
    if (problem) return setError(problem);
    try {
      const saved = dbStore.setPartyBankDetails(vendor.id, details, currentUser);
      setEditing(false);
      showToast(
        saved.account_number ? `${vendor.name}: bank details saved (${maskedAccount(saved.account_number)}, ${saved.ifsc}).` : `Bank details taken off ${vendor.name}.`,
        'success'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bank details were not saved.');
    }
  };

  if (editing) {
    const id = `bank-${vendor.id}`;
    return (
      <span
        className="block mt-1 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-xs"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setEditing(false);
          }
        }}
        data-testid={`bank-editor-${vendor.id}`}
      >
        <span className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="flex flex-col gap-0.5 font-semibold text-slate-600 dark:text-slate-300" htmlFor={`${id}-name`}>
            Bank name
            <input id={`${id}-name`} value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="State Bank of India" className={inputClass} autoFocus />
          </label>
          <label className="flex flex-col gap-0.5 font-semibold text-slate-600 dark:text-slate-300" htmlFor={`${id}-ifsc`}>
            IFSC
            <input
              id={`${id}-ifsc`}
              value={ifsc}
              onChange={(e) => setIfsc(e.target.value.toUpperCase())}
              placeholder="SBIN0001234"
              maxLength={11}
              autoCapitalize="characters"
              className={`${inputClass} uppercase`}
            />
          </label>
          <label className="flex flex-col gap-0.5 font-semibold text-slate-600 dark:text-slate-300" htmlFor={`${id}-acc`}>
            Account number
            <input id={`${id}-acc`} value={account} onChange={(e) => setAccount(e.target.value)} inputMode="numeric" autoComplete="off" className={inputClass} />
          </label>
          <label className="flex flex-col gap-0.5 font-semibold text-slate-600 dark:text-slate-300" htmlFor={`${id}-acc2`}>
            Account number again
            <input
              id={`${id}-acc2`}
              value={accountAgain}
              onChange={(e) => setAccountAgain(e.target.value)}
              onPaste={(e) => e.preventDefault()}
              inputMode="numeric"
              autoComplete="off"
              className={inputClass}
            />
          </label>
        </span>
        {error && (
          <span role="alert" className="block mt-1.5 text-rose-600 dark:text-rose-400 font-semibold">
            {error}
          </span>
        )}
        <span className="flex gap-1.5 mt-2">
          <button type="button" onClick={save} className="h-8 px-3 rounded-md bg-teal-600 text-white font-bold hover:bg-teal-500">
            Save bank details
          </button>
          <button type="button" onClick={() => setEditing(false)} className="h-8 px-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
            Cancel
          </button>
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-normal text-slate-500 dark:text-slate-400" data-testid={`bank-${vendor.id}`}>
      {present ? (
        <>
          Bank: {vendor.bank_name ? `${vendor.bank_name}, ` : ''}
          {mayEdit ? vendor.account_number : maskedAccount(vendor.account_number)}, {vendor.ifsc}
        </>
      ) : (
        <span className="text-amber-700 dark:text-amber-400 font-semibold">No bank details: left out of the bank file</span>
      )}
      {mayEdit && (
        <button type="button" onClick={start} className="font-bold text-teal-700 dark:text-teal-400 hover:underline">
          {present ? 'Change' : 'Add bank details'}
        </button>
      )}
    </span>
  );
}
