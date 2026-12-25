'use client';

import React from 'react';
import { draftTerms, withMaterial, type PODraft } from '@/lib/po-drafts';
import { advanceAmountFor } from '@/lib/finance';
import { formatINR } from '@/lib/utils';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import type { DirectorChoice } from '@/lib/directors';
import { isDieselOnlyPO } from '@/lib/diesel-po';
import { AdvanceDetailsFields } from './AdvanceDetailsFields';

/** One PO's delivery date, remarks, challan, advance and terms: each PO of a set has its own. */
export function POPartyTerms({
  draft,
  update,
  grandTotal,
  inhouse,
  labels,
  poDate,
  directors,
  ownDirectorKey,
  siteName,
  deliveryIssue,
  noChallan = false,
}: {
  draft: PODraft;
  update: (patch: Partial<PODraft>) => void;
  grandTotal: number;
  inhouse: boolean;
  labels: { deliveryDate: string; terms: string };
  /** The PO's date: the delivery date cannot be before it (client 11 Dec, item 9). */
  poDate: string;
  /** Who can be named as the Director who approved the advance (client 11 Dec, item 1). */
  directors: DirectorChoice[];
  /** The signed-in Director's own key, named for them when they tick an advance; '' for anyone else. */
  ownDirectorKey: string;
  siteName?: string;
  /** After a refused submit: what is wrong with the delivery date, shown red beside it (client 15 Dec, item 8). */
  deliveryIssue?: string;
  /** The person who buys only diesel is never asked about a challan (Karan, 25 Dec). */
  noChallan?: boolean;
}) {
  const box = 'w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 focus:outline-none focus:border-amber-500';
  // Diesel alone: no challan or GRN, so nothing to choose (Karan's PDF of 24 Dec, point 5)
  const directBill = isDieselOnlyPO({ items: draft.lineItems });
  const pill = (on: boolean, onClass: string) =>
    `px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${on ? onClass : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'}`;
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div data-po-invalid={deliveryIssue ? true : undefined}>
          <label htmlFor="po-delivery-date" className="block text-slate-400 mb-1">
            {labels.deliveryDate} <span className="text-slate-500 font-normal">(optional)</span>
          </label>
          <DateField
            id="po-delivery-date"
            value={draft.deliveryDate}
            onChange={(v) => update({ deliveryDate: v })}
            min={poDate}
            className={`${box} ${deliveryIssue ? '!border-rose-500 ring-2 ring-rose-500/60' : ''}`}
            aria-invalid={deliveryIssue ? true : undefined}
          />
          {deliveryIssue && (
            <p role="alert" className="mt-1 text-xs font-bold text-rose-500">
              {deliveryIssue.charAt(0).toUpperCase() + deliveryIssue.slice(1)}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="po-remarks" className="block text-slate-400 mb-1">
            Remarks / Dispatch Notes
          </label>
          <input id="po-remarks" type="text" value={draft.remarks} onChange={(e) => update({ remarks: e.target.value })} placeholder="Optional" className={box} />
        </div>
      </div>

      {!inhouse && directBill && (
        <p className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-300" data-testid="po-direct-bill-note">
          <span className="font-bold text-amber-400">6. Straight to the invoice.</span> Once this PO is issued, upload the
          vendor&apos;s invoice against it, and it moves to payment.
        </p>
      )}
      {!inhouse && !directBill && !noChallan && (
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="font-bold text-amber-400 block text-xs">6. Is Delivery Challan Required for this PO? *</span>
              <span className="text-xs text-slate-400">Choose No for service, transport, or direct-invoice POs that skip site challan/kata entry.</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={() => update({ challanRequired: true })} className={pill(draft.challanRequired, 'bg-teal-600 text-white border-teal-500 shadow-sm')}>
                Yes, Required
              </button>
              <button type="button" onClick={() => update({ challanRequired: false })} className={pill(!draft.challanRequired, 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm')}>
                No, Not Required
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Advance to the vendor, recorded once here: who approved it, and how it was paid. Only money already given (Karan, 25 Dec evening) */}
      <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2" data-testid="po-advance-ask">
        <label className="flex items-center gap-2 font-bold text-amber-400 text-xs cursor-pointer">
          <input type="checkbox" checked={draft.advanceWanted} onChange={(e) =>
              update({
                advanceWanted: e.target.checked,
                ...(e.target.checked && !draft.advanceDetails.directorKey && ownDirectorKey
                  ? { advanceDetails: { ...draft.advanceDetails, directorKey: ownDirectorKey } }
                  : {}),
              })
            } className="w-4 h-4 accent-amber-500" />
          An advance is already paid to the vendor
        </label>
        <p className="text-xs text-slate-400">Not paid yet? Leave this off and use Record advance in Payments when the money goes.</p>
        {draft.advanceWanted && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex gap-2 shrink-0" role="radiogroup" aria-label="Advance as">
              {(['percent', 'amount'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  role="radio"
                  aria-checked={draft.advanceBasis === b}
                  onClick={() => update({ advanceBasis: b })}
                  className={pill(draft.advanceBasis === b, 'bg-teal-600 text-white border-teal-500')}
                >
                  {b === 'percent' ? '% of PO value' : 'Amount (₹)'}
                </button>
              ))}
            </div>
            <NumberField
              decimals={2}
              max={draft.advanceBasis === 'percent' ? 100 : undefined}
              value={Number(draft.advanceValue) || undefined}
              onValueChange={(v) => update({ advanceValue: v === undefined ? '' : String(v) })}
              placeholder={draft.advanceBasis === 'percent' ? 'e.g. 20' : 'e.g. 100000'}
              aria-label={draft.advanceBasis === 'percent' ? 'Advance as a percentage of the PO value' : 'Advance amount in rupees'}
              className="w-full sm:w-40 h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 focus:outline-none focus:border-amber-500"
            />
            {/* One tap for a full advance; a part of it is typed (Karan, 25 Dec) */}
            {grandTotal > 0 && !(draft.advanceBasis === 'amount' && Number(draft.advanceValue) === grandTotal) && (
              <button
                type="button"
                data-testid="advance-fill-po-amount"
                onClick={() => update({ advanceBasis: 'amount', advanceValue: String(grandTotal) })}
                className={`${pill(false, '')} shrink-0`}
              >
                Full PO amount {formatINR(grandTotal)}
              </button>
            )}
            <span className="text-xs text-slate-400">
              {Number(draft.advanceValue) > 0 &&
                `${formatINR(
                  advanceAmountFor(
                    { grand_total: grandTotal },
                    draft.advanceBasis === 'percent' ? { percent: Number(draft.advanceValue) } : { amount: Number(draft.advanceValue) }
                  )
                )}`}
            </span>
          </div>
        )}
        {draft.advanceWanted && (
          <AdvanceDetailsFields
            value={draft.advanceDetails}
            onChange={(patch) => update({ advanceDetails: { ...draft.advanceDetails, ...patch } })}
            directors={directors}
            tone="dark"
            slipLabel={draft.key}
            siteName={siteName}
            paidOnly
          />
        )}
      </div>

      <div>
        <label htmlFor="po-terms" className="block text-slate-400 mb-1">
          {labels.terms}
        </label>
        <textarea
          id="po-terms"
          rows={2}
          value={draftTerms({ terms: draft.terms, lineItems: withMaterial(draft.lineItems, draft.material) })}
          onChange={(e) => update({ terms: e.target.value })}
          className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2 text-slate-100 focus:outline-none focus:border-amber-500 text-xs"
        />
      </div>
    </>
  );
}
