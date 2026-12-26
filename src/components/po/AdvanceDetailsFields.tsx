'use client';

import React, { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ADVANCE_PAYMENT_MODES, type AdvanceDetails } from '@/lib/advance-record';
import type { DirectorChoice } from '@/lib/directors';
import { todayDateKey } from '@/lib/utils';
import type { PaymentMode } from '@/types';
import { DateField } from '@/components/common/DateField';
import { DirectorSelect } from '@/components/requirement/DirectorSelect';
import { uploadProblem } from '@/lib/upload-helper';
import { uploadAdvanceSlip } from './advance-slip';
import { referenceExample, referenceLabel } from '@/lib/payment-reference';

const TONES = {
  /** The PO form's dark panel. */
  dark: {
    label: 'block text-slate-400 mb-1 text-xs',
    box: 'w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 text-xs focus:outline-none focus:border-amber-500',
    pillOn: 'bg-teal-600 text-white border-teal-500',
    pillOff: 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200',
    hint: 'text-xs text-slate-400',
    link: 'text-amber-400',
  },
  /** The PO view and Payments, light or dark. */
  page: {
    label: 'block text-slate-500 dark:text-slate-400 mb-1 text-xs',
    box: 'w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100',
    pillOn: 'bg-teal-600 text-white border-teal-500',
    pillOff: 'border-line text-slate-700 dark:text-slate-300',
    hint: 'text-xs text-slate-500 dark:text-slate-400',
    link: 'text-teal-700 dark:text-teal-300',
  },
} as const;

/**
 * Who approved an advance and whether it is paid already (client 11 Dec, item 1): the Director named, then for a paid
 * advance the mode, bank reference, the day it went (today or earlier) and the slip. Nothing is picked for the person.
 */
export function AdvanceDetailsFields({
  value,
  onChange,
  directors,
  tone,
  slipLabel,
  siteName,
  paidOnly = false,
}: {
  value: AdvanceDetails;
  onChange: (patch: Partial<AdvanceDetails>) => void;
  directors: DirectorChoice[];
  tone: keyof typeof TONES;
  /** Names the slip's file: the PO number, or the draft's id before it has one. */
  slipLabel: string;
  siteName?: string;
  /** On a new PO, and on one already billed, only money that has gone is recorded. */
  paidOnly?: boolean;
}) {
  const t = TONES[tone];
  const id = useId();
  const [uploading, setUploading] = useState(false);
  const [slipError, setSlipError] = useState('');
  const pill = (on: boolean) => `px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${on ? t.pillOn : t.pillOff}`;

  const attachSlip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setSlipError('');
    try {
      onChange({ proofUrl: await uploadAdvanceSlip(file, { siteName, label: slipLabel }) });
    } catch (err) {
      setSlipError(uploadProblem(err, 'Could not read the payment slip. Please try again.'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="advance-details">
      <div>
        <label htmlFor={`${id}-director`} className={t.label}>
          Approved by (Director) *
        </label>
        <DirectorSelect
          id={`${id}-director`}
          directors={directors}
          value={value.directorKey}
          onChange={(directorKey) => onChange({ directorKey })}
          placeholder="Pick the Director who approved it"
          required
          className={t.box}
        />
      </div>
      {!paidOnly && <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Is the advance paid already?">
        {(
          [
            ['paid', 'Paid already'],
            ['to_pay', 'To be paid'],
          ] as const
        ).map(([state, text]) => (
          <button
            key={state}
            type="button"
            role="radio"
            aria-checked={value.paidState === state}
            onClick={() => onChange({ paidState: state })}
            className={pill(value.paidState === state)}
          >
            {text}
          </button>
        ))}
      </div>}
      {value.paidState === 'to_pay' && <p className={t.hint}>It shows in Payments as an advance to pay. Record the payment there when it goes.</p>}
      {value.paidState === 'paid' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label htmlFor={`${id}-mode`} className={t.label}>
              Paid by *
            </label>
            <select
              id={`${id}-mode`}
              value={value.mode}
              onChange={(e) => onChange({ mode: e.target.value as PaymentMode })}
              required
              className={t.box}
            >
              <option value="" disabled>
                Pick how it was paid
              </option>
              {ADVANCE_PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-utr`} className={t.label}>
              {referenceLabel(value.mode)} *
            </label>
            <input
              id={`${id}-utr`}
              type="text"
              value={value.utr}
              onChange={(e) => onChange({ utr: e.target.value })}
              placeholder={referenceExample(value.mode)}
              required
              className={`${t.box} font-mono`}
            />
          </div>
          <div>
            <label htmlFor={`${id}-date`} className={t.label}>
              Date paid *
            </label>
            <DateField id={`${id}-date`} value={value.datePaid} onChange={(datePaid) => onChange({ datePaid })} max={todayDateKey()} required className={t.box} />
          </div>
          <label className={`sm:col-span-3 block cursor-pointer text-xs font-semibold ${t.link}`}>
            {uploading ? (
              <span className="flex items-center gap-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Uploading...
              </span>
            ) : value.proofUrl ? (
              'Payment slip attached'
            ) : (
              'Attach the payment slip (optional)'
            )}
            <input type="file" accept="image/*,application/pdf" onChange={attachSlip} className="hidden" data-testid="advance-slip" />
          </label>
          {slipError && (
            <p role="alert" className="sm:col-span-3 text-xs text-rose-500">
              {slipError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
