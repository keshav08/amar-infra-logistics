'use client';

import React, { useState } from 'react';
import { FileSpreadsheet, X } from 'lucide-react';
import { useModalDismiss } from '@/lib/modal-stack';
import { rememberTallyLedgers, savedTallyLedgers, tallyVouchers, type TallyLedgers } from '@/lib/tally-export';
import type { PaymentRecord } from '@/types';

/**
 * Tally export (enhancement 8): the dates, and the ledger names as they are in the company's Tally (kept on this
 * device for next time), then an XML file of Purchase and Payment vouchers to import in Tally.
 */
export function TallyExportDialog({
  bills,
  defaultFrom,
  defaultTo,
  onClose,
}: {
  bills: PaymentRecord[];
  defaultFrom: string;
  defaultTo: string;
  onClose: () => void;
}) {
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'tally-export' });
  const [ledgers, setLedgers] = useState<TallyLedgers>(() => savedTallyLedgers());
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [message, setMessage] = useState('');
  const set = (patch: Partial<TallyLedgers>) => setLedgers((l) => ({ ...l, ...patch }));
  const preview = from && to && from <= to ? tallyVouchers(bills, ledgers, from, to) : null;

  const download = () => {
    if (!preview) return setMessage('Pick the dates: "From" on or before "To".');
    if (!ledgers.purchase.trim() || !ledgers.bank.trim() || !ledgers.cash.trim()) return setMessage('Type the purchase, bank and cash ledger names.');
    if (preview.purchases + preview.payments === 0) return setMessage('No bills or payments in these dates.');
    rememberTallyLedgers(ledgers);
    const blob = new Blob([preview.xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `AmarInfra_Tally_${from}_to_${to}.xml`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onClose();
  };

  const field = 'mt-1 block w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-sm text-slate-900 dark:text-slate-100';
  const label = 'block text-xs font-semibold text-slate-600 dark:text-slate-300';
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 backdrop-blur-sm p-3" role="dialog" aria-modal="true" aria-labelledby="tally-title" data-testid="tally-dialog">
      <div className="w-full max-w-md rounded-2xl bg-surface border border-line shadow-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="tally-title" className="text-sm font-black text-slate-900 dark:text-slate-100">
            Export to Tally
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          A Purchase voucher for each bill and a Payment voucher for each payment, ready for Tally&apos;s Import Data. Party ledgers use the party names as in this
          app: they must exist in Tally with the same names.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className={label}>
            From
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} data-testid="tally-from" />
          </label>
          <label className={label}>
            To
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} data-testid="tally-to" />
          </label>
        </div>
        <label className={label}>
          Company name in Tally (optional)
          <input value={ledgers.company} onChange={(e) => set({ company: e.target.value })} placeholder="The company open in Tally" className={field} />
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label className={label}>
            Purchase ledger
            <input value={ledgers.purchase} onChange={(e) => set({ purchase: e.target.value })} className={field} />
          </label>
          <label className={label}>
            Bank ledger
            <input value={ledgers.bank} onChange={(e) => set({ bank: e.target.value })} className={field} />
          </label>
          <label className={label}>
            Cash ledger
            <input value={ledgers.cash} onChange={(e) => set({ cash: e.target.value })} className={field} />
          </label>
        </div>
        {preview && (
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200" data-testid="tally-preview">
            {preview.purchases} purchase {preview.purchases === 1 ? 'voucher' : 'vouchers'} and {preview.payments} payment{' '}
            {preview.payments === 1 ? 'voucher' : 'vouchers'} in these dates.
          </p>
        )}
        {message && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
            Cancel
          </button>
          <button type="button" onClick={download} className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5" data-testid="tally-download">
            <FileSpreadsheet className="w-4 h-4" aria-hidden /> Download XML
          </button>
        </div>
      </div>
    </div>
  );
}
