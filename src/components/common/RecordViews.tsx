'use client';

import React, { useState } from 'react';
import { Download, Eye, FileDown, X } from 'lucide-react';
import type { Challan, PaymentRecord } from '@/types';
import { formatINR } from '@/lib/utils';
import { formatQty } from '@/lib/amounts';
import { chainDeletedRef } from '@/lib/finance';
import { partProofFileName, paymentPartsOf } from '@/lib/payment-parts';
import { useLightbox } from '@/context/LightboxContext';
import { referenceLabel } from '@/lib/payment-reference';

/**
 * View and Download for a challan and a payment (Changes.pdf point 10 with 6.4), like PO, GRN and Invoice already
 * have. The same buttons on phone and desktop, in the row's opened view.
 */

const day = (value?: string) =>
  value ? new Date(value.length === 10 ? `${value}T00:00:00` : value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const BUTTON =
  'px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed';

function Dialog({ title, onClose, children, testId }: { title: string; onClose: () => void; children: React.ReactNode; testId: string }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
          <dd className="font-semibold break-words">{value || '—'}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

const PHOTO_LABELS: Record<string, string> = {
  site_slip: 'Challan / site slip',
  bill: 'Bill',
  vehicle_photo_front: 'Vehicle (front)',
  vehicle_photo_back: 'Vehicle (back)',
  weighbridge_parchi: 'Weighbridge slip',
  receipt_register: 'Receipt register',
};

/** View opens the saved challan with its photos; Download PDF gives the challan PDF (4.2). */
export function ChallanViewButton({ challan, onDownload }: { challan: Challan; onDownload: () => void }) {
  const [open, setOpen] = useState(false);
  const { openLightbox } = useLightbox();
  const photos = Object.entries(challan.attachments ?? {}).filter(([, url]) => Boolean(url)) as [string, string][];
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={BUTTON} aria-label={`View challan ${challan.challan_number}`} data-testid="challan-view">
        <Eye className="w-3.5 h-3.5" aria-hidden="true" /> View
      </button>
      {open && (
        <Dialog title={`Challan ${challan.challan_number}`} onClose={() => setOpen(false)} testId="challan-view-dialog">
          <Facts
            rows={[
              ['PO', challan.po_number],
              ['From', challan.site_from_name],
              ['To', challan.site_to_name],
              ['Date', day(challan.challan_date || challan.date)],
              ['Vehicle', challan.vehicle_number],
              ...(challan.taken_by_name ? [['Taken by', challan.taken_by_name] as [string, string]] : []),
              ['E-way bill', challan.eway_bill_number],
              ['Status', challan.status ?? 'Dispatched'],
              ['Received by', challan.received_by_name ? `${challan.received_by_name}${challan.received_at ? `, ${day(challan.received_at)}` : ''}` : ''],
              ['Entered by', challan.created_by_name],
            ]}
          />
          <table className="w-full">
            <thead className="text-left text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-1 font-semibold">Item</th>
                <th className="py-1 font-semibold text-right">Sent</th>
                <th className="py-1 font-semibold text-right">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {challan.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-1.5 pr-2">{l.item_name}</td>
                  <td className="py-1.5 text-right font-mono">{formatQty(l.qty_sent_site)}</td>
                  <td className="py-1.5 text-right font-mono">{l.qty_received_site === undefined ? '—' : formatQty(l.qty_received_site)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {photos.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {photos.map(([key, url]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => openLightbox({ url, title: `${PHOTO_LABELS[key] ?? key}, challan ${challan.challan_number}` })}
                  className={BUTTON}
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" /> {PHOTO_LABELS[key] ?? key}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-slate-500 dark:text-slate-400">No photo was attached to this challan.</p>
          )}
          <div className="flex justify-end">
            <button type="button" onClick={onDownload} className={BUTTON}>
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Download PDF
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** The file attached when paying, named for the payment. */
const proofFileName = (p: Pick<PaymentRecord, 'id' | 'payment_proof_url'>) => partProofFileName(p.id, p.payment_proof_url ?? '');

/**
 * View shows the amount, date, mode, UTR, who paid and who approved; Download proof gives the file attached when
 * paying, and is off, saying so, when none was attached (point 10 default). A bill paid in parts lists each part
 * with its own date, mode, UTR, payer and proof (QA 1112, E6); Download proof gives the latest.
 */
export function PaymentViewButtons({ payment }: { payment: PaymentRecord }) {
  const [open, setOpen] = useState(false);
  const proof = payment.payment_proof_url;
  const paid = (payment.amount_paid || 0) > 0;
  const parts = paymentPartsOf(payment);
  const inParts = parts.length > 1;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => setOpen(true)} className={BUTTON} aria-label={`View payment ${payment.id}`} data-testid="payment-view">
        <Eye className="w-3.5 h-3.5" aria-hidden="true" /> View
      </button>
      {proof ? (
        <a href={proof} download={proofFileName(payment)} className={BUTTON} data-testid="payment-proof-download">
          <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download proof
        </a>
      ) : (
        <button type="button" disabled className={BUTTON} data-testid="payment-proof-download">
          <Download className="w-3.5 h-3.5" aria-hidden="true" /> No proof attached
        </button>
      )}
      {open && (
        <Dialog title={`Payment ${payment.id}`} onClose={() => setOpen(false)} testId="payment-view-dialog">
          <Facts
            rows={[
              ['Party', payment.vendor_name],
              ['PO', payment.po_number],
              [
                'Bill',
                payment.chain_deleted
                  ? `${chainDeletedRef(payment)}${payment.chain_deleted.bill_amount > 0 ? `, ${formatINR(payment.chain_deleted.bill_amount)}` : ''}: vendor owes back ${formatINR(payment.chain_deleted.owed_back)}`
                  : payment.bill_number
                    ? `${payment.bill_number}, ${formatINR(payment.bill_amount)}`
                    : 'Waiting for the invoice',
              ],
              ['Amount paid', paid ? `${formatINR(payment.amount_paid)}${inParts ? ` in ${parts.length} parts` : ''}` : 'Nothing paid yet'],
              ...(inParts
                ? []
                : ([
                    ['Date', paid ? day(payment.payment_date) : ''],
                    ['Mode', paid ? payment.payment_mode : ''],
                    [referenceLabel(paid ? payment.payment_mode : undefined), paid ? payment.utr_number : ''],
                    ['Paid by', paid ? payment.paid_by : ''],
                  ] as [string, React.ReactNode][])),
              ['Approved by', payment.approved_by ? `${payment.approved_by}${payment.approved_at ? `, ${day(payment.approved_at)}` : ''}` : 'Not yet approved'],
              ...(inParts
                ? []
                : ([['Proof', proof ? <a href={proof} download={proofFileName(payment)} className="text-teal-700 dark:text-teal-300 underline">{proofFileName(payment)}</a> : 'No proof attached']] as [
                    string,
                    React.ReactNode,
                  ][])),
            ]}
          />
          {inParts && (
            <table className="w-full text-xs" data-testid="payment-parts">
              <caption className="text-left font-bold text-slate-700 dark:text-slate-200 pb-1">Paid in {parts.length} parts</caption>
              <thead className="text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left font-semibold py-1 pr-2">Date</th>
                  <th className="text-right font-semibold py-1 pr-2">Amount</th>
                  <th className="text-left font-semibold py-1 pr-2">Mode, UTR or voucher</th>
                  <th className="text-left font-semibold py-1 pr-2">Paid by</th>
                  <th className="text-left font-semibold py-1">Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {parts.map((part, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{part.date ? day(part.date) : '—'}</td>
                    <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap">{formatINR(part.amount)}</td>
                    <td className="py-1.5 pr-2">{[part.mode, part.utr].filter(Boolean).join(', ') || '—'}</td>
                    <td className="py-1.5 pr-2">{part.paid_by || '—'}</td>
                    <td className="py-1.5">
                      {part.proof_url ? (
                        <a
                          href={part.proof_url}
                          download={partProofFileName(payment.id, part.proof_url, { index: i, of: parts.length })}
                          className="text-teal-700 dark:text-teal-300 underline"
                          data-testid={`payment-part-proof-${i + 1}`}
                        >
                          Download
                        </a>
                      ) : (
                        'None'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Dialog>
      )}
    </div>
  );
}
