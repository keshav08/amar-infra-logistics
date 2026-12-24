'use client';

import React, { useState } from 'react';
import { AlertTriangle, ArrowLeft, Layers, Paperclip, Upload, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatINR, compressAndWatermarkImage, todayDateKey } from '@/lib/utils';
import { uploadDocumentToCloud, uploadProblem } from '@/lib/upload-helper';
import { billGroupProblem, splitByReceivedValue } from '@/lib/invoice-group';
import { INVOICE_DIFFERENCE_REASONS, differenceNeedsReason, invoiceDifferenceProblem } from '@/lib/invoice-difference';
import { subtractMoney, sumMoney } from '@/lib/amounts';
import { billAdvance, billNetPayable } from '@/lib/invoice-advance';
import { sortAZ } from '@/lib/sort-az';
import type { InvoiceQueueRow } from '@/lib/invoice-queue';
import type { InvoiceDifferenceReason, InvoiceFile } from '@/types';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { InvoiceDeliveriesPicker, deliveryValue } from './InvoiceDeliveriesPicker';

/**
 * One vendor invoice for several POs (client 15 Dec, item 2). Pick the vendor, tick the POs and their deliveries the
 * invoice covers, and enter the number, date, amount and scan once. Each PO gets its own invoice record with its
 * share of the amount (by what it received); Payments shows them together as one bill.
 */

const box = 'w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs';
const vendorKey = (row: InvoiceQueueRow) => row.po.vendor_id || row.po.vendor_name.trim().toLowerCase();

export function BillGroupForm({
  queue,
  onBack,
  onDone,
  onTypedChange,
}: {
  queue: InvoiceQueueRow[];
  onBack: () => void;
  onDone: (message: string) => void;
  onTypedChange?: (typed: boolean) => void;
}) {
  const { currentUser } = useAuth();
  const grnsById = new Map(dbStore.getGRNs().map((g) => [g.id, g]));
  // POs with deliveries waiting for an invoice, by vendor; a vendor is offered once it has two
  const withWaiting = queue
    .map((row) => ({ row, deliveries: dbStore.getDeliveriesAwaitingInvoice(row.po.id) }))
    .filter((r) => r.deliveries.length > 0);
  const vendors = sortAZ(
    [...new Map(withWaiting.map((r) => [vendorKey(r.row), r.row.po.vendor_name])).entries()]
      .filter(([key]) => withWaiting.filter((r) => vendorKey(r.row) === key).length >= 2)
      .map(([key, name]) => ({ key, name })),
    (v) => v.name
  );

  const [vendor, setVendor] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => todayDateKey());
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [reason, setReason] = useState<InvoiceDifferenceReason | ''>('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<{ name: string; url: string; size: number }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const report = (typed: boolean) => onTypedChange?.(typed);
  const typed = (next: { number?: string; amount?: number; files?: number; note?: string }) =>
    report(Boolean((next.number ?? invoiceNumber).trim() || (next.amount ?? amount) !== undefined || (next.files ?? files.length) > 0 || (next.note ?? note).trim()));

  const ofVendor = withWaiting.filter((r) => vendorKey(r.row) === vendor);
  const parts = ofVendor
    .filter((r) => picked.has(r.row.po.id))
    .map((r) => {
      const ticked = r.deliveries.filter((d) => !unticked.has(d.id));
      return { ...r, ticked, received: sumMoney(ticked.map(deliveryValue)) };
    });
  const receivedTotal = sumMoney(parts.map((p) => p.received));
  const amountEntered = amount !== undefined && amount > 0;
  const difference = amountEntered ? subtractMoney(amount, receivedTotal) : 0;
  const needsReason = amountEntered && differenceNeedsReason(difference);
  const shares = amountEntered ? splitByReceivedValue(amount, parts.map((p) => p.received)) : [];
  // The advance each PO carries on the deliveries ticked, and what the bill leaves to pay (as on a one-PO invoice)
  const advances = parts.map((p, i) =>
    billAdvance(p.ticked, dbStore.getAdvancesForPO(p.row.po.id), { partBill: reason === 'part_bill', billedValue: shares[i] ?? p.received })
  );
  const advanceTotal = sumMoney(advances.map((a) => a.advance));
  const unpaidAdvances = advances.flatMap((a) => a.unpaid);
  const net = amountEntered ? billNetPayable({ amount: amount!, advance: advanceTotal }) : null;

  const togglePO = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleDelivery = (id: string) => setUnticked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    setUploading(true);
    setError('');
    try {
      for (const file of Array.from(e.target.files)) {
        const dataUrl = file.type.startsWith('image/')
          ? await compressAndWatermarkImage(file, parts[0]?.row.po.site_name || 'Amar Infra', invoiceNumber || 'TAX-INV')
          : await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = (evt) => resolve((evt.target?.result as string) || '');
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
        const url = await uploadDocumentToCloud(dataUrl, { fileName: file.name, folder: 'vendor-invoices' });
        setFiles((prev) => [...prev, { name: file.name, url, size: file.size }]);
        typed({ files: files.length + 1 });
      }
    } catch (err) {
      setError(uploadProblem(err, 'Could not read the file. Please try again.'));
    } finally {
      setUploading(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const problem =
      billGroupProblem(parts.map((p) => ({ po_id: p.row.po.id, vendor_id: p.row.po.vendor_id, vendor_name: p.row.po.vendor_name, received: p.received }))) ||
      (!invoiceNumber.trim() ? 'Please specify the vendor invoice number.' : null) ||
      (!amountEntered ? "Enter the invoice amount, as on the vendor's bill." : null) ||
      invoiceDifferenceProblem({ difference, reason, note })?.replace('the PO amount', 'what the POs received') ||
      (files.length === 0 ? 'Please attach at least one invoice document/scan.' : null);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      const filesPayload: InvoiceFile[] = files.map((f, i) => ({
        id: `invf-${new Date().getTime()}-${i}`,
        invoice_id: '',
        file_url: f.url,
        file_name: f.name,
        file_size: f.size,
        uploaded_at: new Date().toISOString(),
      }));
      dbStore.addInvoiceGroup(
        {
          invoice_number: invoiceNumber.trim(),
          date: invoiceDate,
          amount: amount!,
          files: filesPayload,
          uploaded_by_id: currentUser.id,
          uploaded_by_name: currentUser.name,
          ...(needsReason && reason ? { difference_reason: reason } : {}),
          ...(needsReason && note.trim() ? { difference_note: note.trim() } : {}),
        },
        parts.map((p) => ({ po_id: p.row.po.id, grn_ids: p.ticked.flatMap((d) => d.grn_ids ?? []) })),
        currentUser.name,
        currentUser.role
      );
      report(false);
      onDone(`Invoice ${invoiceNumber.trim()} logged on ${parts.map((p) => p.row.po.po_number).join(', ')} as one bill of ${formatINR(amount!)}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not log the invoice.');
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-3.5 text-xs" data-testid="bill-group-form">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-bold text-sm flex items-center gap-2">
          <Layers className="w-4 h-4 text-teal-600" aria-hidden="true" />
          One invoice for several POs
        </h4>
        <button type="button" onClick={onBack} className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold flex items-center gap-1">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> One PO
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center gap-2" data-testid="bill-group-error" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div>
        <label htmlFor="bill-group-vendor" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Vendor *</label>
        <select
          id="bill-group-vendor"
          data-testid="bill-group-vendor"
          value={vendor}
          onChange={(e) => {
            setVendor(e.target.value);
            setPicked(new Set());
            setUnticked(new Set());
          }}
          className={box}
        >
          <option value="">{vendors.length ? 'Pick the vendor' : 'No vendor has two POs waiting for an invoice'}</option>
          {vendors.map((v) => (
            <option key={v.key} value={v.key}>{v.name}</option>
          ))}
        </select>
      </div>

      {vendor && (
        <fieldset className="space-y-2" data-testid="bill-group-pos">
          <legend className="block font-bold text-slate-700 dark:text-slate-300 mb-1">POs this invoice covers * (at least two)</legend>
          {ofVendor.map(({ row, deliveries }) => (
            <div key={row.po.id} className="rounded-xl border border-line p-2.5 space-y-2">
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={picked.has(row.po.id)}
                  onChange={() => togglePO(row.po.id)}
                  data-testid="bill-group-po"
                  data-po={row.po.po_number}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>{row.po.po_number}</span>
                <span className="text-slate-500 font-normal">{row.po.site_name} • {row.material}</span>
              </label>
              {picked.has(row.po.id) && !row.directBill && (
                <InvoiceDeliveriesPicker deliveries={deliveries} grnsById={grnsById} unticked={unticked} onToggle={toggleDelivery} />
              )}
            </div>
          ))}
        </fieldset>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="bill-group-number" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Vendor invoice number *</label>
          <input
            id="bill-group-number"
            data-testid="bill-group-number"
            value={invoiceNumber}
            onChange={(e) => {
              setInvoiceNumber(e.target.value);
              typed({ number: e.target.value });
            }}
            className={box}
          />
        </div>
        <div>
          <label htmlFor="bill-group-date" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Invoice date *</label>
          <DateField id="bill-group-date" value={invoiceDate} onChange={setInvoiceDate} className={box} required />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-3" data-testid="bill-group-difference">
        <div>
          <span className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Received (POs ticked)</span>
          <span className="block h-10 px-2.5 leading-10 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono font-bold" data-testid="bill-group-received">{formatINR(receivedTotal)}</span>
        </div>
        <div>
          <label htmlFor="bill-group-amount" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Invoice amount *</label>
          <NumberField
            id="bill-group-amount"
            decimals={2}
            value={amount}
            onValueChange={(v) => {
              setAmount(v);
              typed({ amount: v });
            }}
            placeholder="Enter amount"
            data-testid="bill-group-amount"
            className={`${box} font-bold text-teal-600 dark:text-teal-400`}
          />
        </div>
        <div>
          <span className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Difference</span>
          <span className="block h-10 px-2.5 leading-10 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono font-bold" data-testid="bill-group-diff">
            {amountEntered ? `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${formatINR(Math.abs(difference))}` : '—'}
          </span>
        </div>
      </div>

      {needsReason && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="bill-group-reason" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Reason for the difference *</label>
            <select id="bill-group-reason" data-testid="bill-group-reason" value={reason} onChange={(e) => setReason(e.target.value as InvoiceDifferenceReason | '')} className={box}>
              <option value="">Pick the reason</option>
              {INVOICE_DIFFERENCE_REASONS.filter((r) => r.value !== 'part_bill' || difference < 0).map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="bill-group-note" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Note{reason === 'other' ? ' *' : ''}</label>
            <input
              id="bill-group-note"
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                typed({ note: e.target.value });
              }}
              className={box}
              placeholder={reason === 'other' ? 'Say why the invoice differs' : 'Optional'}
            />
          </div>
        </div>
      )}

      {(advanceTotal > 0 || unpaidAdvances.length > 0) && (
        <div className="p-2.5 rounded-xl bg-sky-500/5 border border-sky-500/30 text-xs space-y-1 tabular-nums" data-testid="bill-group-advance">
          {advanceTotal > 0 && (
            <div className="flex justify-between gap-2">
              <span>Advance paid on these POs</span>
              <span className="font-bold font-mono whitespace-nowrap" data-testid="bill-group-advance-amount" data-value={advanceTotal}>
                −{formatINR(advanceTotal)}
              </span>
            </div>
          )}
          {advanceTotal > 0 && net && (
            <div className="flex justify-between gap-2 font-bold">
              <span>Left to pay on this bill</span>
              <span className="font-mono whitespace-nowrap" data-testid="bill-group-net">{formatINR(net.net)}</span>
            </div>
          )}
          {net && net.owesBack > 0 && advanceTotal > 0 && (
            <p className="text-amber-600 dark:text-amber-400 font-bold">The advance is more than this bill: the vendor owes back {formatINR(net.owesBack)}.</p>
          )}
          {unpaidAdvances.map((a) => (
            <p key={a.id} className="text-slate-500 dark:text-slate-400">
              Advance {a.id} of {formatINR(a.amount)} on {a.po_number} is not paid yet: it closes when this bill is logged, and the bill is owed in full.
            </p>
          ))}
        </div>
      )}

      {amountEntered && parts.length >= 2 && (
        <table className="w-full text-xs" data-testid="bill-group-split">
          <caption className="text-left font-bold text-slate-700 dark:text-slate-300 mb-1">Each PO’s share, by what it received</caption>
          <thead>
            <tr className="text-slate-500"><th className="text-left py-1">PO</th><th className="text-right">Received</th><th className="text-right">Share of the bill</th></tr>
          </thead>
          <tbody>
            {parts.map((p, i) => (
              <tr key={p.row.po.id} className="border-t border-line">
                <td className="py-1 font-semibold">{p.row.po.po_number}</td>
                <td className="text-right font-mono">{formatINR(p.received)}</td>
                <td className="text-right font-mono font-bold">{formatINR(shares[i] ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1"><Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> Invoice scan *</span>
          <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1">
            <Upload className="w-3 h-3" aria-hidden="true" /> Attach Scan
            <input type="file" multiple accept="image/*,application/pdf" onChange={handleFiles} className="hidden" data-testid="bill-group-file" />
          </label>
        </div>
        {files.length === 0 ? (
          <p className="text-slate-400">{uploading ? 'Uploading…' : 'No files attached yet.'}</p>
        ) : (
          <ul className="space-y-1">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center justify-between rounded-lg border border-line px-2 py-1">
                <span className="truncate">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((prev) => prev.filter((_, n) => n !== i))}>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button
        type="submit"
        disabled={saving || uploading}
        data-testid="bill-group-save"
        className="w-full h-10 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-bold"
      >
        {saving ? 'Saving…' : 'Log one invoice for these POs'}
      </button>
    </form>
  );
}
