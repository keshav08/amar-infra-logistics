'use client';

import React, { useState } from 'react';
import { CheckCircle2, FileDown, FileSpreadsheet, PackageOpen, Plus, Trash2, Warehouse, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { formatQty, subtractQty, sumQty } from '@/lib/amounts';
import { todayDateKey, vehicleNumberProblem } from '@/lib/utils';
import { mergedItemKey, overIssueMessage, overIssued, type HeadOfficeItem } from '@/lib/head-office-stock';
import { stillToFind, stockPickList } from '@/lib/stock-issue';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { FleetPicker } from '@/components/common/FleetPicker';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import { openTab } from '@/lib/open-tab';
import type { Challan, SiteRequirement } from '@/types';

interface Line {
  key: string;
  itemName: string;
  unit: string;
  qty: number;
}

const INPUT = 'w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs';

/**
 * "Issue from stock" on a requirement for the Transport Department (T.D note, case 1). It moves quantities only: no
 * charge to the site and no rate (client 11 Dec, item 2.1). Full screen on a phone, wide elsewhere (item 2.2): the
 * requirement's lines first, then every item in hand A to Z with a search, and each line to send with what is in
 * hand, what it sends and what stock is left after. Saving makes a challan from Head Office (H.O.) with no PO, and
 * stock falls at once; the saved screen offers "Raise PO for the rest" when the requirement is not served (item 2.3).
 */
export function StockIssueDialog({
  req,
  onClose,
  onRaisePO,
}: {
  req: SiteRequirement;
  onClose: () => void;
  /** Opens Issue PO on this requirement, with each line at what is left: given only to whoever may raise one. */
  onRaisePO?: (req: SiteRequirement) => void;
}) {
  const { currentUser } = useAuth();
  const stock = dbStore.getHeadOfficeStock();
  const aliases = dbStore.stockAliases();
  const serving = dbStore.getServing(req);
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
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [inlineAddQuery, setInlineAddQuery] = useState('');
  const [inlineHighlightedIdx, setInlineHighlightedIdx] = useState(0);
  const [sendsAll, setSendsAll] = useState<boolean | undefined>(undefined);
  const [vehicle, setVehicle] = useState('');
  const [multiFleet, setMultiFleet] = useState(false);
  const [date, setDate] = useState(todayDateKey());
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Challan | null>(null);

  const pickList = stockPickList(stock, lines.map((l) => l.key), query);
  const inlinePickList = stockPickList(stock, lines.map((l) => l.key), inlineAddQuery);
  const wantedOf = (key: string) => typedLines.find((t) => mergedItemKey(t.item, aliases) === key)?.left;

  const setLine = (key: string, change: Partial<Line>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...change } : l)));
  const addItem = (item: HeadOfficeItem) => {
    setLines((prev) => [...prev, lineFor(item, 0)]);
    setQuery('');
    setInlineAddQuery('');
    setHighlightedIdx(0);
    setInlineHighlightedIdx(0);
  };

  const over = overIssued(
    stock,
    lines.map((l) => ({ item_name: l.itemName, qty_sent_site: l.qty })),
    aliases
  );

  // The Stock page (item 2.5): this dialog closes and the page opens on the Stock tab
  const viewStock = () => {
    onClose();
    openTab('stock');
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (over) return setError(overIssueMessage(over, formatQty));
    const vehicleList = vehicle.split(',').map((v) => v.trim()).filter(Boolean);
    const vehicleIssue = vehicleList.length === 0 ? vehicleNumberProblem('') : vehicleList.map(vehicleNumberProblem).find(Boolean);
    if (vehicleIssue) return setError(vehicleIssue);
    if (typedLines.length === 0 && sendsAll === undefined) return setError('Say whether this sends everything the requirement asked for.');
    try {
      const challan = dbStore.issueFromStock(
        {
          requirementId: req.id,
          lines: lines.map((l) => ({ itemName: l.itemName, unit: l.unit, qty: l.qty })),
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
    <div className="fixed inset-0 z-[80] flex items-stretch justify-center bg-slate-950/60">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Issue ${req.id} from stock`}
        data-testid="stock-issue-dialog"
        onSubmit={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
            e.preventDefault();
          }
        }}
        className="w-full h-full overflow-y-auto bg-white dark:bg-slate-900 shadow-2xl p-4 sm:p-6 space-y-4 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <PackageOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            Issue from Head Office stock: {req.id}
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            <button type="button" onClick={viewStock} data-testid="stock-issue-view-stock" className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800">
              <Warehouse className="w-3.5 h-3.5" aria-hidden="true" /> View stock
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {saved ? (
          (() => {
            const now = dbStore.getRequirementById(req.id) ?? req;
            const after = dbStore.getServing(now);
            const rest = stillToFind(after.lines);
            const openStill = !after.complete;
            return (
              <div className="space-y-3" data-testid="stock-issue-saved">
                <p className="flex items-start gap-2 text-sm font-semibold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    {saved.challan_number} saved
                    <span className="block font-normal text-slate-600 dark:text-slate-300">
                      {saved.lines.map((l) => `${formatQty(l.qty_sent_site)} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' ')).join(', ')} to {saved.site_to_name}. Head
                      Office stock is lower now; the site receives it with a GRN.
                    </span>
                  </span>
                </p>
                {openStill && (
                  <p className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 font-semibold" data-testid="stock-issue-rest">
                    {rest ? `${rest} still to find.` : 'More is to follow for this requirement.'}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 justify-end">
                  {openStill && onRaisePO && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRaisePO(now);
                      }}
                      data-testid="stock-issue-raise-po"
                      className="h-10 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" /> Raise PO for the rest
                    </button>
                  )}
                  <button type="button" onClick={() => downloadDeliveryChallanPDF(saved)} className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1.5">
                    <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Download challan PDF
                  </button>
                  <button type="button" onClick={viewStock} className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1.5">
                    <Warehouse className="w-3.5 h-3.5" aria-hidden="true" /> View stock
                  </button>
                  <button type="button" onClick={onClose} className="h-10 px-3 rounded-xl bg-teal-600 text-white font-bold">
                    Done
                  </button>
                </div>
              </div>
            );
          })()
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

            <section className="space-y-1.5" aria-label="Head Office stock">
              <h3 className="font-bold">Head Office stock, A to Z</h3>
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightedIdx(0);
                }}
                onKeyDown={(e) => {
                  if (pickList.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlightedIdx((i) => Math.min(pickList.length - 1, i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlightedIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const picked = pickList[highlightedIdx] ?? pickList[0];
                    if (picked) addItem(picked);
                  } else if (e.key === 'Escape') {
                    setQuery('');
                  }
                }}
                placeholder="Search stock: tyre, tube, bolt… (↑/↓ & Enter)"
                aria-label="Search Head Office stock"
                className={INPUT}
              />
              {pickList.length > 0 ? (
                <ul className="max-h-48 sm:max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800" aria-label="Items in hand">
                  {pickList.map((i, idx) => (
                    <li key={i.key}>
                      <button
                        type="button"
                        onClick={() => addItem(i)}
                        className={`w-full min-h-10 px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-teal-500/5 active:bg-teal-500/10 ${
                          idx === highlightedIdx ? 'bg-teal-500/10' : ''
                        }`}
                      >
                        <span className="flex items-center gap-1.5 font-semibold min-w-0">
                          <Plus className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                          <span className="truncate">{i.item}</span>
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatQty(i.inHand)} {i.unit}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  {stock.some((i) => i.inHand > 0)
                    ? query.trim()
                      ? `No item in hand matches “${query}”.`
                      : 'Everything in hand is on the challan.'
                    : 'Head Office holds nothing yet.'}
                </p>
              )}
            </section>

            <section className="space-y-1.5" aria-label="Items to send">
              <h3 className="font-bold">To send</h3>
              {lines.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">Tap an item above to add it.</p>
              ) : (
                <div className="space-y-1.5">
                  <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_6rem_6rem_7.5rem_6rem_2.5rem] gap-2 px-2 text-slate-500 dark:text-slate-400 font-semibold" aria-hidden="true">
                    <span>Item</span>
                    <span className="text-right">Still wanted</span>
                    <span className="text-right">In hand</span>
                    <span>Send</span>
                    <span className="text-right">Stock after</span>
                    <span />
                  </div>
                  <ul className="space-y-1.5">
                    {lines.map((l) => {
                      const held = inHand(l.key);
                      const wanted = wantedOf(l.key);
                      const left = subtractQty(held, l.qty);
                      return (
                        <li
                          key={l.key}
                          data-testid={`stock-line-${l.key}`}
                          className="grid grid-cols-[1fr_1fr_6.5rem_1fr_2.25rem] sm:grid-cols-[minmax(0,1fr)_6rem_6rem_7.5rem_6rem_2.5rem] gap-x-2 gap-y-1 items-center p-2 rounded-xl border border-slate-200 dark:border-slate-800"
                        >
                          <span className="col-span-5 sm:col-span-1 font-semibold truncate">{l.itemName}</span>
                          <span className="sm:text-right font-mono">
                            <span className="sm:hidden block font-sans text-slate-500 dark:text-slate-400">Wanted</span>
                            {wanted !== undefined ? formatQty(wanted) : '—'}
                          </span>
                          <span className="sm:text-right font-mono">
                            <span className="sm:hidden block font-sans text-slate-500 dark:text-slate-400">In hand</span>
                            {formatQty(held)} {l.unit}
                          </span>
                          <NumberField
                            value={l.qty}
                            onValueChange={(v) => {
                              setError('');
                              setLine(l.key, { qty: v ?? 0 });
                            }}
                            decimals={3}
                            max={held}
                            refuseAboveMax
                            onRefused={() => setError(`Only ${formatQty(held)} ${l.unit} of ${l.itemName} in hand: you cannot send more.`)}
                            aria-label={`Quantity of ${l.itemName} to send`}
                            className={INPUT}
                          />
                          <span className={`sm:text-right font-mono ${left < 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}`} data-testid={`stock-after-${l.key}`}>
                            <span className="sm:hidden block font-sans text-slate-500 dark:text-slate-400">After</span>
                            {formatQty(left)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                            aria-label={`Remove ${l.itemName}`}
                            className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="w-4 h-4 text-slate-500" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {/* Inline Add Item row at the bottom so users don't scroll back to top */}
                  <div className="pt-2 space-y-1.5">
                    <div className="relative">
                      <input
                        type="search"
                        value={inlineAddQuery}
                        onChange={(e) => {
                          setInlineAddQuery(e.target.value);
                          setInlineHighlightedIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (inlinePickList.length === 0) return;
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setInlineHighlightedIdx((i) => Math.min(inlinePickList.length - 1, i + 1));
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setInlineHighlightedIdx((i) => Math.max(0, i - 1));
                          } else if (e.key === 'Enter') {
                            e.preventDefault();
                            const picked = inlinePickList[inlineHighlightedIdx] ?? inlinePickList[0];
                            if (picked) addItem(picked);
                          } else if (e.key === 'Escape') {
                            setInlineAddQuery('');
                          }
                        }}
                        placeholder="+ Add another item from stock (type name, ↑/↓ & Enter)…"
                        aria-label="Add another item from stock"
                        className={INPUT}
                      />
                      {inlineAddQuery.trim() && inlinePickList.length > 0 && (
                        <ul className="mt-1 max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 shadow-lg">
                          {inlinePickList.slice(0, 12).map((i, idx) => (
                            <li key={i.key}>
                              <button
                                type="button"
                                onClick={() => addItem(i)}
                                className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-teal-500/5 ${
                                  idx === inlineHighlightedIdx ? 'bg-teal-500/10' : ''
                                }`}
                              >
                                <span className="flex items-center gap-1.5 font-semibold truncate">
                                  <Plus className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                                  <span className="truncate">{i.item}</span>
                                </span>
                                <span className="font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {formatQty(i.inHand)} {i.unit}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>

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
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold">Vehicle / Fleet *</span>
                  <button
                    type="button"
                    onClick={() => setMultiFleet((v) => !v)}
                    className="text-[11px] font-bold text-teal-600 dark:text-teal-400 hover:underline"
                  >
                    {multiFleet ? 'Single vehicle' : 'Multiple fleet'}
                  </button>
                </div>
                <FleetPicker
                  value={vehicle}
                  onChange={setVehicle}
                  multiple={multiFleet}
                  label=""
                  placeholder="e.g. CG07LY4441"
                  inputClassName={INPUT + ' uppercase'}
                  required
                />
              </div>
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
                <button type="submit" disabled={lines.length === 0} className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold disabled:opacity-50" data-testid="stock-issue-save">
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
