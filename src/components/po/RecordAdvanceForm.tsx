'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { advanceAmountFor, isAdvanceOpen } from '@/lib/finance';
import { EMPTY_ADVANCE_DETAILS, advanceDetailsInput, advanceFormProblem, type AdvanceDetails } from '@/lib/advance-record';
import { subtractMoney, sumMoney } from '@/lib/amounts';
import { formatINR } from '@/lib/utils';
import type { PurchaseOrder, UserRole } from '@/types';
import { NumberField } from '@/components/common/NumberField';
import { AdvanceDetailsFields } from './AdvanceDetailsFields';

const inputClass =
  'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100';
const primaryButton =
  'px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1 active:scale-95 disabled:opacity-50';
const quietButton =
  'px-3 py-1.5 rounded-xl border border-line text-slate-700 dark:text-slate-300 text-xs font-semibold active:scale-95';

/**
 * "Record advance" on a PO (client 11 Dec, item 1): an amount or a percentage of the PO value, the Director who
 * approved it, and whether it is paid already or to be paid. Used on the PO's Advance section and in Payments.
 */
export function RecordAdvanceForm({
  po,
  actor,
  onRecorded,
  onCancel,
}: {
  po: PurchaseOrder;
  actor: { id: string; name: string; role: UserRole };
  onRecorded: () => void;
  onCancel: () => void;
}) {
  const directors = dbStore.getDirectorChoices();
  const ownKey = actor.role === 'director' ? (directors.find((d) => d.userId === actor.id)?.key ?? '') : '';
  // Billed already: what is recorded comes off the bill, up to what it owes (Karan, 25 Dec)
  const billLimit = dbStore.billedAdvanceLimit(po);
  const [basis, setBasis] = useState<'amount' | 'percent'>('amount');
  const [value, setValue] = useState('');
  const [notes, setNotes] = useState('');
  const [details, setDetails] = useState<AdvanceDetails>({ ...EMPTY_ADVANCE_DETAILS, directorKey: ownKey, ...(billLimit !== null ? { paidState: 'paid' as const } : {}) });
  const [error, setError] = useState('');
  // What earlier advances leave of the PO: a second or third payment is recorded the same way (Karan, 25 Dec)
  const paidBefore = sumMoney(dbStore.getAdvancesForPO(po.id).filter((a) => a.status === 'Paid' || isAdvanceOpen(a)).map((a) => a.amount));
  const leftOfPO = Math.max(0, subtractMoney(po.grand_total, paidBefore));
  const left = billLimit === null ? leftOfPO : Math.min(leftOfPO, billLimit);
  const asked = value ? advanceAmountFor(po, basis === 'percent' ? { percent: Number(value) } : { amount: Number(value) }) : 0;

  return (
    <form
      className="space-y-2 text-xs"
      data-testid="advance-record-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError('');
        try {
          const problem = advanceFormProblem(details);
          if (problem) throw new Error(problem);
          dbStore.recordPOAdvance(
            po.id,
            { ...(basis === 'percent' ? { percent: Number(value) } : { amount: Number(value) }), notes, ...advanceDetailsInput(details) },
            actor
          );
          onRecorded();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
        }
      }}
    >
      {billLimit !== null && (
        <p className="text-slate-600 dark:text-slate-300" data-testid="advance-after-bill">
          The bill has come. Record money already given to the vendor: it comes off the bill, which owes {formatINR(billLimit)}.
        </p>
      )}
      <div className="flex gap-2" role="radiogroup" aria-label="Advance as">
        {(['amount', 'percent'] as const).map((b) => (
          <label
            key={b}
            className={`px-3 py-1.5 rounded-xl border cursor-pointer font-semibold ${
              basis === b ? 'border-teal-500 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-line'
            }`}
          >
            <input type="radio" name={`advance-basis-${po.id}`} checked={basis === b} onChange={() => setBasis(b)} className="sr-only" />
            {b === 'amount' ? 'Amount (₹)' : '% of PO value'}
          </label>
        ))}
      </div>
      <NumberField
        decimals={2}
        max={basis === 'percent' ? 100 : left}
        value={Number(value) || undefined}
        onValueChange={(v) => setValue(v === undefined ? '' : String(v))}
        placeholder={basis === 'percent' ? 'e.g. 20' : 'e.g. 100000'}
        aria-label={basis === 'percent' ? 'Advance as a percentage of the PO value' : 'Advance amount in rupees'}
        className={inputClass}
        required
      />
      {paidBefore > 0 && (
        <span className="block text-slate-600 dark:text-slate-300" data-testid="advance-paid-before">
          {formatINR(paidBefore)} recorded before, {formatINR(leftOfPO)} left of {formatINR(po.grand_total)}
        </span>
      )}
      {left > 0 && !(basis === 'amount' && Number(value) === left) && (
        <button
          type="button"
          data-testid="advance-fill-po-amount"
          onClick={() => {
            setBasis('amount');
            setValue(String(left));
          }}
          className={quietButton}
        >
          {billLimit !== null ? 'All that is owed' : paidBefore > 0 ? 'Rest of the PO' : 'Full PO amount'} {formatINR(left)}
        </button>
      )}
      {basis === 'percent' && asked > 0 && (
        <span className="block text-slate-600 dark:text-slate-300">
          {formatINR(asked)} of {formatINR(po.grand_total)}
        </span>
      )}
      <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Why an advance (optional)" aria-label="Why an advance" className={inputClass} />
      <AdvanceDetailsFields
        value={details}
        onChange={(patch) => setDetails((d) => ({ ...d, ...patch }))}
        directors={directors}
        tone="page"
        slipLabel={po.po_number}
        siteName={po.site_name}
        paidOnly={billLimit !== null}
      />
      {error && (
        <p role="alert" className="text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={primaryButton}>
          Record advance
        </button>
        <button type="button" onClick={onCancel} className={quietButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}
