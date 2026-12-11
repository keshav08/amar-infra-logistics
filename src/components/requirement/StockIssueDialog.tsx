'use client';

import React, { useState } from 'react';
import { CheckCircle2, FileDown, PackageOpen, Plus, Trash2, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatQty, sumQty } from '@/lib/amounts';
import { formatINR, todayDateKey, vehicleNumberProblem } from '@/lib/utils';
import { mergedItemKey, overIssueMessage, overIssued, type HeadOfficeItem } from '@/lib/head-office-stock';
import { chargeToSiteDefault, suggestedRate } from '@/lib/stock-issue';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import type { Challan, SiteRequirement } from '@/types';

interface Line {
  key: string;
  itemName: string;
  unit: string;
  qty: number;
  rate?: number;
  rateSource?: string;
}

const INPUT = 'w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs';

/**
 * "Issue from stock" on a requirement for the Transport Department (T.D note, case 1): items picked from Head Office
 * stock with a search, each showing what is in hand. "Charge to site" must be answered on every challan; Yes takes a
 * rate per line, suggested from the last purchase with its source shown. Saving makes a challan from Head Office
 * (H.O.) with no PO, and stock falls at once.
 */
export function StockIssueDialog({ req, onClose }: { req: SiteRequirement; onClose: () => void }) {
  const { currentUser } = useAuth();
  const stock = dbStore.getHeadOfficeStock();
  const aliases = dbStore.stockAliases();
  const serving = dbStore.getServing(req);
  const pos = dbStore.getPOs();
  const typedLines = serving.lines;
  const inHand = (key: string) => stock.find((i) => i.key === key)?.inHand ?? 0;

  const lineFor = (item: HeadOfficeItem, qty: number): Line => ({ key: item.key, itemName: item.item, unit: item.unit, qty });
  // What was asked and is in hand starts on the challan, up to what is left and what is in hand
  const [lines, setLines] = useState<Line[]>(() =>
    typedLines
      .map((l) => {
        const item = stock.find((i) => i.key === mergedItemKey(l.item, aliases) && i.inHand > 0);
        return item && l.left > 0 ? lineFor(item, Math.min(l.left, item.inHand)) : null;
      })
      .filter((l): l is Line => Boolean(l))
  );
  const [query, setQuery] = useState('');
  const [charge, setCharge] = useState<boolean | undefined>(chargeToSiteDefault());
  const [sendsAll, setSendsAll] = useState<boolean | undefined>(undefined);
  const [vehicle, setVehicle] = useState('');
  const [date, setDate] = useState(todayDateKey());
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Challan | null>(null);

  const q = query.trim().toLowerCase();
  const matches = stock.filter((i) => i.inHand > 0 && !lines.some((l) => l.key === i.key) && (!q || i.item.toLowerCase().includes(q))).slice(0, 8);

  const setLine = (key: string, change: Partial<Line>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...change } : l)));
  const chooseCharge = (yes: boolean) => {
    setCharge(yes);
    if (!yes) return;
    // Each line starts from its last purchase rate, with where it came from; editable
    setLines((prev) =>
      prev.map((l) => {
        if (l.rate) return l;
        const s = suggestedRate(l.itemName, pos, stock.find((i) => i.key === l.key), aliases);
        return s ? { ...l, rate: s.rate, rateSource: s.source } : l;
      })
    );
  };
  const addItem = (item: HeadOfficeItem) => {
    const s = charge ? suggestedRate(item.item, pos, item, aliases) : undefined;
    setLines((prev) => [...prev, { ...lineFor(item, 0), ...(s ? { rate: s.rate, rateSource: s.source } : {}) }]);
    setQuery('');
  };

  const over = overIssued(
    stock,
    lines.map((l) => ({ item_name: l.itemName, qty_sent_site: l.qty })),
    aliases
  );
  const value = charge ? lines.reduce((sum, l) => sum + (l.rate ?? 0) * l.qty, 0) : 0;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (over) return setError(overIssueMessage(over, formatQty));
    const vehicleIssue = vehicleNumberProblem(vehicle);
    if (vehicleIssue) return setError(vehicleIssue);
    if (typedLines.length === 0 && sendsAll === undefined) return setError('Say whether this sends everything the requirement asked for.');
    try {
      const challan = dbStore.issueFromStock(
        {
          requirementId: req.id,
          lines: lines.map((l) => ({ itemName: l.itemName, unit: l.unit, qty: l.qty, rate: l.rate, rateSource: l.rateSource })),
          chargeToSite: charge,
          sendsAll,
          vehicleNumber: vehicle,
          date,
          remarks,
        },
        currentUser
      );
      setSaved(challan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not issue from stock.');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Issue ${req.id} from stock`}
        data-testid="stock-issue-dialog"
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <PackageOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            Issue from Head Office stock: {req.id}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {saved ? (
          <div className="space-y-3" data-testid="stock-issue-saved">
            <p className="flex items-start gap-2 text-sm font-semibold">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              Challan {saved.challan_number} saved: {saved.lines.map((l) => `${formatQty(l.qty_sent_site)} ${l.unit ?? ''} ${l.item_name}`).join(', ')} to{' '}
              {saved.site_to_name}. Head Office stock is lower now; the site receives it with a GRN.
            </p>
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" onClick={() => downloadDeliveryChallanPDF(saved)} className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1.5">
                <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Download challan (PDF)
              </button>
              <button type="button" onClick={onClose} className="h-9 px-3 rounded-lg bg-teal-600 text-white font-bold">
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-slate-600 dark:text-slate-300">
              To {req.site_name}. A challan from Head Office (H.O.) with no PO, no invoice and nothing to pay.
            </p>
            {typedLines.length > 0 && (
              <table className="w-full" aria-label="What the requirement asked for">
                <thead className="text-left text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-1 font-semibold">Asked</th>
                    <th className="py-1 font-semibold text-right">Qty</th>
                    <th className="py-1 font-semibold text-right">Already sent</th>
                    <th className="py-1 font-semibold text-right">Ordered</th>
                    <th className="py-1 font-semibold text-right">Left</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {typedLines.map((l) => (
                    <tr key={l.key}>
                      <td className="py-1">{l.item}</td>
                      <td className="py-1 text-right font-mono">{formatQty(l.asked)} {l.unit}</td>
                      <td className="py-1 text-right font-mono">{formatQty(l.fromStock)}</td>
                      <td className="py-1 text-right font-mono">{formatQty(l.ordered)}</td>
                      <td className="py-1 text-right font-mono font-bold">{formatQty(l.left)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <fieldset className="space-y-2">
              <legend className="font-bold mb-1">Items from stock</legend>
              {lines.length > 0 && (
                <ul className="space-y-2">
                  {lines.map((l) => {
                    const held = inHand(l.key);
                    return (
                      <li key={l.key} className="grid grid-cols-[1fr_6rem_auto] sm:grid-cols-[1fr_6rem_7rem_auto] gap-2 items-end p-2 rounded-xl border border-slate-200 dark:border-slate-800">
                        <div className="min-w-0">
                          <span className="font-semibold block truncate">{l.itemName}</span>
                          <span className={`block ${l.qty > held ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-slate-500 dark:text-slate-400'}`}>
                            In hand {formatQty(held)} {l.unit}
                          </span>
                        </div>
                        <label className="font-bold">
                          Send ({l.unit || 'qty'})
                          <NumberField value={l.qty} onValueChange={(v) => setLine(l.key, { qty: v ?? 0 })} decimals={3} aria-label={`Quantity of ${l.itemName} to send`} className={`mt-1 ${INPUT}`} />
                        </label>
                        {charge && (
                          <label className="font-bold col-span-2 sm:col-span-1 row-start-2 sm:row-start-auto">
                            Rate (₹)
                            <NumberField
                              value={l.rate}
                              onValueChange={(v) => setLine(l.key, { rate: v, rateSource: 'typed' })}
                              decimals={2}
                              aria-label={`Rate of ${l.itemName}`}
                              className={`mt-1 ${INPUT}`}
                            />
                            <span className="block font-normal text-slate-500 dark:text-slate-400">{l.rateSource && l.rateSource !== 'typed' ? l.rateSource : l.rate ? 'typed' : 'no past rate: type it'}</span>
                          </label>
                        )}
                        <button type="button" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))} aria-label={`Remove ${l.itemName}`} className="h-9 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                          <Trash2 className="w-4 h-4 text-slate-500" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search Head Office stock" aria-label="Search Head Office stock" className={INPUT} />
              {matches.length > 0 ? (
                <ul className="flex flex-wrap gap-1.5" aria-label="Items in hand">
                  {matches.map((i) => (
                    <li key={i.key}>
                      <button type="button" onClick={() => addItem(i)} className="px-2 py-1 rounded-lg border border-teal-500/40 bg-teal-500/5 font-semibold flex items-center gap-1">
                        <Plus className="w-3 h-3" aria-hidden="true" />
                        {i.item} <span className="font-normal text-slate-500 dark:text-slate-400">({formatQty(i.inHand)} {i.unit})</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">{stock.some((i) => i.inHand > 0) ? `No item in hand matches “${query}”.` : 'Head Office holds nothing yet.'}</p>
              )}
            </fieldset>

            <fieldset className="flex flex-wrap items-center gap-3">
              <legend className="font-bold mb-1">Charge to site *</legend>
              {[true, false].map((yes) => (
                <label key={String(yes)} className="flex items-center gap-1.5 font-semibold">
                  <input type="radio" name="charge-to-site" checked={charge === yes} onChange={() => chooseCharge(yes)} className="accent-teal-600" />
                  {yes ? 'Yes, at a rate per line' : 'No, quantity only'}
                </label>
              ))}
              {charge && <span className="text-slate-600 dark:text-slate-300">Value to {req.site_name}: {formatINR(value)}, shown in its spend as “from stock”.</span>}
            </fieldset>

            {typedLines.length === 0 && (
              <fieldset className="flex flex-wrap items-center gap-3">
                <legend className="font-bold mb-1">Does this send everything the requirement asked for? *</legend>
                {[true, false].map((yes) => (
                  <label key={String(yes)} className="flex items-center gap-1.5 font-semibold">
                    <input type="radio" name="sends-all" checked={sendsAll === yes} onChange={() => setSendsAll(yes)} className="accent-teal-600" />
                    {yes ? 'Yes: close the requirement' : 'No: more to follow (stock or PO)'}
                  </label>
                ))}
              </fieldset>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="font-bold">
                Vehicle number *
                <input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="e.g. CG07LY4441" className={`mt-1 ${INPUT} uppercase`} />
              </label>
              <label className="font-bold">
                Challan date
                <DateField value={date} onChange={setDate} max={todayDateKey()} className={`mt-1 ${INPUT}`} aria-label="Challan date" />
              </label>
              <label className="font-bold">
                Remarks
                <input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" className={`mt-1 ${INPUT}`} />
              </label>
            </div>

            {(error || over) && (
              <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
                {error || (over ? overIssueMessage(over, formatQty) : '')}
              </p>
            )}
            <div className="flex justify-between items-center gap-2 pt-1">
              <span className="text-slate-500 dark:text-slate-400">
                {lines.length} {lines.length === 1 ? 'line' : 'lines'}, {formatQty(sumQty(lines.map((l) => l.qty)))} in all
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={lines.length === 0 || charge === undefined} className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold disabled:opacity-50" data-testid="stock-issue-save">
                  Save challan
                </button>
              </div>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
