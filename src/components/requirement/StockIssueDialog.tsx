'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileDown, FileSpreadsheet, Maximize2, PackageOpen, Plus, Trash2, Warehouse, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLightbox } from '@/context/LightboxContext';
import { requirementReference } from '@/lib/requirement-reference';
import { requirementSubject } from '@/lib/purchase-person';
import { ZoomPanImage } from '@/components/ui/ZoomPanImage';
import { formatQty, subtractQty, sumQty } from '@/lib/amounts';
import { todayDateKey, vehicleNumberProblem } from '@/lib/utils';
import { mergedItemKey, overIssueMessage, overIssued, type HeadOfficeItem } from '@/lib/head-office-stock';
import { stillToFind, stockPickList } from '@/lib/stock-issue';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import { openTab } from '@/lib/open-tab';
import { useDiscardGuard, useModalDismiss } from '@/lib/modal-stack';
import { clearDraft, discardQuestion, loadDraft, saveDraft } from '@/lib/form-drafts';
import { SuggestBox } from '@/components/common/SuggestBox';
import { VehiclePicker } from '@/components/stock/VehiclePicker';
import type { Challan, SiteRequirement } from '@/types';

/** What the dialog keeps as a draft on this device (client 15 Dec, item 5). */
interface IssueDraft {
  lines: Line[];
  sendsAll?: boolean;
  /** Who the material is for (client 15 Dec, item 3): one vehicle for every line, or a vehicle per line. */
  forMode?: 'single' | 'multiple';
  forVehicleId?: string;
  forVehicleText?: string;
  /** The truck that carries it is the vehicle it is for. */
  sameVehicle?: boolean;
  vehicle: string;
  date: string;
  remarks: string;
}

interface Line {
  key: string;
  itemName: string;
  unit: string;
  qty: number;
  /** Multiple: the fleet vehicle this line is for, and what is typed in its box. */
  vehicleId?: string;
  vehicleText?: string;
}

const INPUT = 'w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs';

/**
 * "Issue from stock" on a requirement for the Transport Department (T.D note, case 1). It moves quantities only: no
 * charge to the site and no rate (client 11 Dec, item 2.1). Full screen on a phone, wide elsewhere (item 2.2): the
 * requirement's lines first, then every item in hand A to Z with a search, and each line to send with what is in
 * hand, what it sends and what stock is left after. Saving makes a challan from Head Office (H.O.) with no PO, and
 * stock falls at once; the saved screen offers "Raise PO for the rest" when the requirement is not served (item 2.3).
 * Full screen on every screen (15 Dec, item 5). A click outside never closes it; Escape, Back, the X and Cancel ask
 * "Discard N lines?" once anything was changed, and what was entered is kept as a draft until saved or discarded.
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
  const { openLightbox } = useLightbox();
  // The requirement's slip photo beside the form (client 17 Dec), as on Create PO, so it is read while issuing
  const photoUrl = requirementReference(req)?.photoUrl;
  const [showPhoto, setShowPhoto] = useState(Boolean(photoUrl));
  const stock = dbStore.getHeadOfficeStock();
  const aliases = dbStore.stockAliases();
  const serving = dbStore.getServing(req);
  const typedLines = serving.lines;
  const inHand = (key: string) => stock.find((i) => i.key === key)?.inHand ?? 0;

  const lineFor = (item: HeadOfficeItem, qty: number): Line => ({ key: item.key, itemName: item.item, unit: item.unit, qty });
  // What was asked and is in hand starts on the challan, up to what is left and what is in hand
  const draftKey = `stock-issue:${req.id}`;
  // The vehicle each requirement line named (client 15 Dec, item 3) starts on the challan line
  const reqVehicle = (key: string) => (req.items ?? []).find((it) => it.for_vehicle_id && mergedItemKey(it.item_name, aliases) === key);
  const [start] = useState<IssueDraft>(() => {
    const startLines = typedLines
      .map((l) => {
        const item = stock.find((i) => i.key === mergedItemKey(l.item, aliases) && i.inHand > 0);
        if (!item || !(l.left > 0)) return null;
        const named = reqVehicle(item.key);
        return { ...lineFor(item, Math.min(l.left, item.inHand)), ...(named ? { vehicleId: named.for_vehicle_id, vehicleText: named.for_vehicle_number } : {}) };
      })
      .filter((l): l is Line => Boolean(l));
    const named = [...new Set(startLines.map((l) => l.vehicleId).filter(Boolean))];
    const one = named.length === 1 && startLines.every((l) => l.vehicleId === named[0]) ? startLines[0] : undefined;
    return {
    lines: startLines,
    sendsAll: undefined,
    forMode: named.length > 0 && !one ? 'multiple' : 'single',
    forVehicleId: one?.vehicleId ?? '',
    forVehicleText: one?.vehicleText ?? '',
    sameVehicle: false,
    vehicle: '',
    date: todayDateKey(),
    remarks: '',
    };
  });
  // A draft left on this device for this requirement comes back, with only items Head Office still knows
  const [kept] = useState(() => {
    const draft = loadDraft<IssueDraft>(draftKey);
    if (!draft || !Array.isArray(draft.value?.lines)) return null;
    const value = { ...draft.value, lines: draft.value.lines.filter((l) => stock.some((i) => i.key === l.key)) };
    return { ...draft, value };
  });
  const first = kept?.value ?? start;
  const [lines, setLines] = useState<Line[]>(first.lines);
  // Rows added with "+ Add item" whose item is still to pick, each with what is typed in its own box (15 Dec, item 7)
  const [adding, setAdding] = useState<{ id: string; query: string }[]>(() => (first.lines.length === 0 ? [{ id: 'add-1', query: '' }] : []));
  const [sendsAll, setSendsAll] = useState<boolean | undefined>(first.sendsAll);
  const [vehicle, setVehicle] = useState(first.vehicle);
  const [forMode, setForMode] = useState<'single' | 'multiple'>(first.forMode ?? 'single');
  const [forVehicleId, setForVehicleId] = useState(first.forVehicleId ?? '');
  const [forVehicleText, setForVehicleText] = useState(first.forVehicleText ?? '');
  const [sameVehicle, setSameVehicle] = useState(Boolean(first.sameVehicle));
  const fleetHasVehicles = dbStore.getVehicles({ activeOnly: true }).length > 0;
  const [date, setDate] = useState(first.date || todayDateKey());
  const [remarks, setRemarks] = useState(first.remarks);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Challan | null>(null);
  const [restoredAt, setRestoredAt] = useState(kept?.at ?? '');

  const current: IssueDraft = useMemo(
    () => ({ lines, sendsAll, forMode, forVehicleId, forVehicleText, sameVehicle, vehicle, date, remarks }),
    [lines, sendsAll, forMode, forVehicleId, forVehicleText, sameVehicle, vehicle, date, remarks]
  );
  const changed = !saved && JSON.stringify(current) !== JSON.stringify(start);
  // Keep the draft while anything differs from how the dialog opened; nothing changed, nothing kept
  useEffect(() => {
    if (saved) return;
    if (changed) saveDraft(draftKey, current);
    else clearDraft(draftKey);
  }, [changed, current, draftKey, saved]);

  // Escape and Back close it like the X: asking first when something was entered
  const discardAndClose = () => {
    clearDraft(draftKey);
    onClose();
  };
  const modalId = `stock-issue-${req.id}`;
  useModalDismiss({ isOpen: true, onDismiss: discardAndClose, modalId, priority: 30 });
  const askThenClose = useDiscardGuard(modalId, changed ? discardQuestion(lines.length) : null);
  const requestClose = () => askThenClose(discardAndClose);
  const startAgain = () => {
    setLines(start.lines);
    setSendsAll(start.sendsAll);
    setForMode(start.forMode ?? 'single');
    setForVehicleId(start.forVehicleId ?? '');
    setForVehicleText(start.forVehicleText ?? '');
    setSameVehicle(false);
    setVehicle(start.vehicle);
    setDate(start.date);
    setRemarks(start.remarks);
    setRestoredAt('');
    clearDraft(draftKey);
  };

  const wantedOf = (key: string) => typedLines.find((t) => mergedItemKey(t.item, aliases) === key)?.left;

  const setLine = (key: string, change: Partial<Line>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...change } : l)));
  // What a row's box offers: items in hand not on the challan yet, A to Z, those matching what is typed
  const suggestionsFor = (query: string) =>
    stockPickList(stock, lines.map((l) => l.key), query)
      .slice(0, 60)
      .map((i) => ({ key: i.key, label: i.item, hint: `${formatQty(i.inHand)} ${i.unit}`.trim() }));
  const addRow = () => setAdding((prev) => [...prev, { id: `add-${Date.now()}`, query: '' }]);
  const pickForRow = (rowId: string, key: string) => {
    const item = stock.find((i) => i.key === key);
    if (!item) return;
    // Multiple: a new line is for the vehicle of the line above until changed
    setLines((prev) => {
      const above = prev[prev.length - 1];
      return [...prev, { ...lineFor(item, 0), ...(above?.vehicleId ? { vehicleId: above.vehicleId, vehicleText: above.vehicleText } : {}) }];
    });
    setAdding((prev) => prev.filter((r) => r.id !== rowId));
    // The cursor goes to the new line's quantity
    setTimeout(() => document.querySelector<HTMLInputElement>(`input[aria-label="Quantity of ${CSS.escape(item.item)} to send"]`)?.focus(), 0);
  };
  const inStock = stock.some((i) => i.inHand > 0);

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
    // Who it is for, from the fleet: once the fleet list has vehicles, every line names one
    if (fleetHasVehicles && forMode === 'single' && !forVehicleId) return setError('Pick the vehicle this is for from the fleet list.');
    if (fleetHasVehicles && forMode === 'multiple') {
      const missing = lines.find((l) => !l.vehicleId);
      if (missing) return setError(`${missing.itemName}: pick the vehicle it is for.`);
    }
    const carried = sameVehicle && forMode === 'single' && forVehicleId ? (dbStore.getVehicleById(forVehicleId)?.number ?? vehicle) : vehicle;
    const vehicleIssue = vehicleNumberProblem(carried);
    if (vehicleIssue) return setError(vehicleIssue);
    if (typedLines.length === 0 && sendsAll === undefined) return setError('Say whether this sends everything the requirement asked for.');
    try {
      const challan = dbStore.issueFromStock(
        {
          requirementId: req.id,
          lines: lines.map((l) => ({
            itemName: l.itemName,
            unit: l.unit,
            qty: l.qty,
            ...((forMode === 'single' ? forVehicleId : l.vehicleId) ? { forVehicleId: forMode === 'single' ? forVehicleId : l.vehicleId } : {}),
          })),
          sendsAll,
          vehicleNumber: carried,
          date,
          remarks,
        },
        currentUser
      );
      clearDraft(draftKey);
      setSaved(challan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not issue from stock.');
    }
  };

  return (
    // A click outside never closes it (15 Dec, item 5): there is no outside, it fills the screen
    <div className="fixed inset-0 z-[80] flex items-stretch justify-center bg-slate-950/60">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Issue ${req.id} from stock`}
        data-testid="stock-issue-dialog"
        onSubmit={save}
        className="w-full h-full overflow-y-auto bg-white dark:bg-slate-900 shadow-2xl p-4 sm:px-8 space-y-4 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <PackageOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            Issue from Head Office stock: {req.id}
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            {photoUrl && !saved && (
              <button
                type="button"
                onClick={() => setShowPhoto((v) => !v)}
                data-testid="stock-issue-toggle-photo"
                className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {showPhoto ? 'Hide slip photo' : 'Show slip photo'}
              </button>
            )}
            <button type="button" onClick={viewStock} data-testid="stock-issue-view-stock" className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800">
              <Warehouse className="w-3.5 h-3.5" aria-hidden="true" /> View stock
            </button>
            <button type="button" onClick={saved ? onClose : requestClose} aria-label="Close" data-testid="stock-issue-close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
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
          <div className={showPhoto && photoUrl ? 'lg:grid lg:grid-cols-2 lg:gap-5 lg:items-start' : undefined}>
            {showPhoto && photoUrl && (
              <aside
                aria-label="Requirement photo beside the form"
                data-testid="stock-issue-photo"
                className="sticky top-0 z-30 mb-4 lg:mb-0 bg-slate-950 border border-slate-700 rounded-2xl overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800">
                  <span className="text-xs font-bold text-slate-200 truncate">
                    {req.id}: {requirementSubject(req)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        openLightbox({
                          url: photoUrl,
                          title: `Requirement photo: ${req.id}`,
                          subtitle: `${requirementSubject(req)} at ${req.site_name}, from ${req.requested_by_name}`,
                          timestamp: req.created_at,
                        })
                      }
                      className="px-2 py-1 rounded-lg text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1"
                    >
                      <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Full screen
                    </button>
                    <button type="button" onClick={() => setShowPhoto(false)} className="px-2 py-1 rounded-lg text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1">
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      Hide
                    </button>
                  </div>
                </div>
                <ZoomPanImage key={photoUrl} src={photoUrl} alt={`Requirement slip for ${req.id}`} className="h-[38vh] lg:h-[calc(100vh-11rem)]" />
              </aside>
            )}
            <div className="space-y-4 min-w-0">
            {restoredAt && (
              <p className="p-2.5 rounded-xl bg-teal-500/10 border border-teal-500/30 font-semibold flex flex-wrap items-center justify-between gap-2" data-testid="stock-issue-draft-restored">
                <span>
                  Brought back what you entered before ({new Date(restoredAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}).
                </span>
                <button type="button" onClick={startAgain} className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold">
                  Start again
                </button>
              </p>
            )}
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

            {/* Who the material is for, from the fleet list (client 15 Dec, item 3) */}
            <fieldset className="space-y-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800" data-testid="stock-issue-for">
              <legend className="font-bold px-1">For{fleetHasVehicles ? ' *' : ''}</legend>
              <div className="flex flex-wrap items-center gap-3">
                {(['single', 'multiple'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-1.5 font-semibold">
                    <input
                      type="radio"
                      name="issue-for"
                      checked={forMode === m}
                      onChange={() => setForMode(m)}
                      data-testid={`stock-issue-for-${m}`}
                      className="accent-teal-600"
                    />
                    {m === 'single' ? 'Single vehicle' : 'Multiple vehicles (one per line)'}
                  </label>
                ))}
              </div>
              {forMode === 'single' && (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="w-64 max-w-full">
                    <VehiclePicker
                      value={forVehicleText}
                      onType={(t) => {
                        setForVehicleText(t);
                        setForVehicleId('');
                      }}
                      onPick={(v) => {
                        setForVehicleId(v.id);
                        setForVehicleText(v.number);
                        setError('');
                      }}
                      onError={setError}
                      actor={currentUser}
                      ariaLabel="Vehicle this is for"
                      inputClassName={`${INPUT} uppercase`}
                      testId="stock-issue-vehicle-suggestions"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 font-semibold">
                    <input type="checkbox" checked={sameVehicle} onChange={(e) => setSameVehicle(e.target.checked)} data-testid="stock-issue-same-vehicle" className="accent-teal-600" />
                    Carried in the same vehicle
                  </label>
                </div>
              )}
              {!fleetHasVehicles && (
                <p className="text-slate-500 dark:text-slate-400">The fleet list is empty: the Director imports it on the Stock page (Vehicles). Until then this is optional.</p>
              )}
            </fieldset>

            <section className="space-y-1.5" aria-label="Items to send">
              <h3 className="font-bold">To send</h3>
              {lines.length === 0 ? (
                !inStock && <p className="text-slate-500 dark:text-slate-400">Head Office holds nothing yet.</p>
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
                          <span className="col-span-5 sm:col-span-1 font-semibold truncate">
                            {l.itemName}
                            {forMode === 'multiple' && (
                              <span className="block mt-1 font-normal" data-testid={`stock-line-vehicle-${l.key}`}>
                                <VehiclePicker
                                  value={l.vehicleText ?? ''}
                                  onType={(t) => setLine(l.key, { vehicleText: t, vehicleId: undefined })}
                                  onPick={(v) => {
                                    setLine(l.key, { vehicleId: v.id, vehicleText: v.number });
                                    setError('');
                                  }}
                                  onError={setError}
                                  actor={currentUser}
                                  ariaLabel={`Vehicle ${l.itemName} is for`}
                                  inputClassName={`${INPUT} uppercase`}
                                />
                              </span>
                            )}
                          </span>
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
                </div>
              )}
              {/* Each row picks its item in its own box, right where it is (15 Dec, item 7), like the PO's lines */}
              {adding.map((row, n) => (
                <div key={row.id} className="flex items-start gap-2 p-2 rounded-xl border border-dashed border-teal-500/50" data-testid="stock-add-row">
                  <SuggestBox
                    value={row.query}
                    onType={(q) => setAdding((prev) => prev.map((r) => (r.id === row.id ? { ...r, query: q } : r)))}
                    options={suggestionsFor(row.query)}
                    onPick={(option) => pickForRow(row.id, option.key)}
                    ariaLabel={`Item ${lines.length + n + 1}: type to find it in stock`}
                    listLabel="Items in hand"
                    placeholder="Type item: tyre, tube, bolt…"
                    listTestId="stock-item-suggestions"
                    autoFocus={row.id !== 'add-1'}
                    styles={{
                      input: INPUT,
                      list: 'mt-1 w-full max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 shadow-lg',
                      option: 'px-3 py-2 text-xs cursor-pointer font-semibold',
                      optionActive: 'bg-teal-500/15',
                      optionIdle: 'hover:bg-slate-50 dark:hover:bg-slate-800',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setAdding((prev) => prev.filter((r) => r.id !== row.id))}
                    aria-label={`Remove empty item row ${n + 1}`}
                    className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Trash2 className="w-4 h-4 text-slate-500" aria-hidden="true" />
                  </button>
                </div>
              ))}
              {inStock && (
                <button
                  type="button"
                  onClick={addRow}
                  data-testid="stock-add-item"
                  className="h-9 px-3 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/30 font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add item
                </button>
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
              <label className="font-bold">
                Vehicle carrying it *
                <input
                  value={sameVehicle && forMode === 'single' ? forVehicleText : vehicle}
                  onChange={(e) => setVehicle(e.target.value)}
                  disabled={sameVehicle && forMode === 'single'}
                  placeholder="e.g. CG07LY4441"
                  data-testid="stock-issue-carrying"
                  className={`mt-1 ${INPUT} uppercase disabled:opacity-70`}
                />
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
                <button type="button" onClick={requestClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
                  Cancel
                </button>
                <button type="submit" disabled={lines.length === 0} className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold disabled:opacity-50" data-testid="stock-issue-save">
                  Save challan
                </button>
              </div>
            </div>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
