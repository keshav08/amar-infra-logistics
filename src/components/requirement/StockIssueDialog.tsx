'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileDown, FileSpreadsheet, Maximize2, PackageOpen, Plus, Trash2, Truck, Warehouse, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLightbox } from '@/context/LightboxContext';
import { formatQty, subtractQty, sumQty } from '@/lib/amounts';
import { todayDateKey, vehicleNumberProblem } from '@/lib/utils';
import { mergedItemKey, overIssueMessage, overIssued, type HeadOfficeItem } from '@/lib/head-office-stock';
import { stillToFind, stockPickList } from '@/lib/stock-issue';
import { requirementReference } from '@/lib/requirement-reference';
import { requirementSubject } from '@/lib/purchase-person';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { FleetPicker } from '@/components/common/FleetPicker';
import { ZoomPanImage } from '@/components/ui/ZoomPanImage';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import { openTab } from '@/lib/open-tab';
import type { Challan, SiteRequirement } from '@/types';

interface Line {
  rowId: string;
  key: string;
  itemName: string;
  unit: string;
  qty: number;
}

interface VehicleDraft {
  id: string;
  vehicle: string;
  lines: Line[];
}

const INPUT = 'w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs';
let rowSeq = 1;
const makeEmptyLine = (): Line => ({
  rowId: `row-${rowSeq++}`,
  key: '',
  itemName: '',
  unit: '',
  qty: 0,
});

function StockItemDropdown({
  stock,
  selectedKey,
  selectedName,
  usedKeysInTab,
  onSelect,
}: {
  stock: HeadOfficeItem[];
  selectedKey: string;
  selectedName: string;
  usedKeysInTab: Set<string>;
  onSelect: (item: HeadOfficeItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const options = useMemo(
    () =>
      stockPickList(
        stock,
        [...usedKeysInTab].filter((k) => k !== selectedKey),
        query
      ),
    [stock, usedKeysInTab, selectedKey, query]
  );

  return (
    <div className="relative">
      <input
        type="text"
        value={open ? query : selectedName}
        onFocus={() => {
          setQuery('');
          setHighlightedIdx(0);
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlightedIdx(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
            e.preventDefault();
            setOpen(true);
            return;
          }
          if (!open || options.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedIdx((i) => Math.min(options.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const picked = options[highlightedIdx] ?? options[0];
            if (picked) {
              onSelect(picked);
              setOpen(false);
              setQuery('');
            }
          } else if (e.key === 'Escape') {
            setOpen(false);
            setQuery('');
          }
        }}
        placeholder="Select item from stock…"
        aria-label="Select item from Head Office stock"
        className={`${INPUT} font-semibold`}
      />
      {open && (
        <ul
          className="absolute z-50 left-0 right-0 mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl divide-y divide-slate-100 dark:divide-slate-800"
          aria-label="Items in hand"
        >
          {options.length > 0 ? (
            options.map((i, idx) => (
              <li key={i.key}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(i);
                    setOpen(false);
                    setQuery('');
                  }}
                  className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-teal-500/10 ${
                    idx === highlightedIdx ? 'bg-teal-500/10' : ''
                  }`}
                >
                  <span className="font-semibold truncate">{i.item}</span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {formatQty(i.inHand)} {i.unit}
                  </span>
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-slate-500 dark:text-slate-400">No matching item in hand.</li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * "Issue from stock" on a requirement: full-screen with side-by-side requirement photo (Dec 17),
 * Single/Multiple Vehicle tabs so each vehicle tracks its own spare parts (Dec 17), and PO-style
 * per-row stock item dropdowns + "+ Add Item".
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
  const stock = dbStore.getHeadOfficeStock();
  const aliases = dbStore.stockAliases();
  const serving = dbStore.getServing(req);
  const typedLines = serving.lines;
  const inHand = (key: string) => stock.find((i) => i.key === key)?.inHand ?? 0;

  const initialLines: Line[] = typedLines
    .map((l, idx) => {
      const item = stock.find((i) => i.key === mergedItemKey(l.item, aliases) && i.inHand > 0);
      return item && l.left > 0
        ? { rowId: `row-init-${idx}`, key: item.key, itemName: item.item, unit: item.unit, qty: Math.min(l.left, item.inHand) }
        : null;
    })
    .filter((l): l is Line => Boolean(l));

  const [multiVehicle, setMultiVehicle] = useState(false);
  const [vehicleDrafts, setVehicleDrafts] = useState<VehicleDraft[]>(() => [
    { id: 'veh-1', vehicle: '', lines: initialLines.length > 0 ? initialLines : [makeEmptyLine()] },
  ]);
  const [activeTab, setActiveTab] = useState(0);
  const [date, setDate] = useState(todayDateKey());
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [savedChallans, setSavedChallans] = useState<Challan[] | null>(null);

  const photoUrl = requirementReference(req)?.photoUrl;
  const [showPhoto, setShowPhoto] = useState(Boolean(photoUrl));

  const activeDraft = vehicleDrafts[activeTab] ?? vehicleDrafts[0];
  const visibleDrafts = multiVehicle ? vehicleDrafts : [vehicleDrafts[0]];

  const updateActiveDraft = (updater: (d: VehicleDraft) => VehicleDraft) => {
    setVehicleDrafts((prev) => prev.map((d, idx) => (idx === activeTab ? updater(d) : d)));
  };

  const addVehicleTab = () => {
    const nextIdx = vehicleDrafts.length;
    setVehicleDrafts((prev) => [...prev, { id: `veh-${Date.now()}`, vehicle: '', lines: [makeEmptyLine()] }]);
    setActiveTab(nextIdx);
  };

  const removeVehicleTab = (idx: number) => {
    if (vehicleDrafts.length <= 1) return;
    setVehicleDrafts((prev) => prev.filter((_, i) => i !== idx));
    setActiveTab((prev) => Math.max(0, prev >= idx ? prev - 1 : prev));
  };

  const wantedOf = (key: string) => typedLines.find((t) => mergedItemKey(t.item, aliases) === key)?.left;

  const allocatedInOtherTabs = (key: string) => {
    if (!key) return 0;
    return sumQty(
      visibleDrafts
        .filter((_, idx) => idx !== activeTab)
        .flatMap((d) => d.lines)
        .filter((l) => l.key === key)
        .map((l) => l.qty)
    );
  };

  const allCombinedLines = visibleDrafts.flatMap((d) => d.lines.filter((l) => l.key && l.itemName));
  const over = overIssued(
    stock,
    allCombinedLines.map((l) => ({ item_name: l.itemName, qty_sent_site: l.qty })),
    aliases
  );

  // For a requirement with no typed lines, ask whether this sends all of it
  const [sendsAll, setSendsAll] = useState<boolean | undefined>(undefined);

  // The Stock page (item 2.5): this dialog closes and the page opens on the Stock tab
  const viewStock = () => {
    onClose();
    openTab('stock');
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (over) return setError(overIssueMessage(over, formatQty));

    for (let i = 0; i < visibleDrafts.length; i++) {
      const d = visibleDrafts[i];
      const label = multiVehicle ? `Vehicle ${i + 1}: ` : '';
      const vehProblem = vehicleNumberProblem(d.vehicle);
      if (vehProblem) {
        setActiveTab(i);
        return setError(`${label}${vehProblem}`);
      }
      const validLines = d.lines.filter((l) => l.itemName.trim() && l.qty > 0);
      if (validLines.length === 0) {
        setActiveTab(i);
        return setError(`${label}Pick at least one item and enter quantity to send.`);
      }
    }

    if (typedLines.length === 0 && sendsAll === undefined) {
      return setError('Say whether this sends everything the requirement asked for.');
    }

    try {
      const created: Challan[] = [];
      for (let i = 0; i < visibleDrafts.length; i++) {
        const d = visibleDrafts[i];
        const validLines = d.lines.filter((l) => l.itemName.trim() && l.qty > 0);
        const isLast = i === visibleDrafts.length - 1;
        const challan = dbStore.issueFromStock(
          {
            requirementId: req.id,
            lines: validLines.map((l) => ({ itemName: l.itemName, unit: l.unit, qty: l.qty })),
            sendsAll: typedLines.length === 0 ? (isLast ? sendsAll : false) : undefined,
            vehicleNumber: d.vehicle,
            date,
            remarks,
          },
          currentUser
        );
        created.push(challan);
      }
      setSavedChallans(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not issue from stock.');
    }
  };

  const usedKeysInActiveTab = new Set(activeDraft.lines.map((l) => l.key).filter(Boolean));

  return (
    <div className="fixed inset-0 z-[80] flex items-stretch justify-center bg-slate-950/60">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Issue ${req.id} from stock`}
        data-testid="stock-issue-dialog"
        className="w-full h-full overflow-y-auto bg-white dark:bg-slate-900 shadow-2xl p-4 sm:p-6 space-y-4 text-slate-900 dark:text-slate-100 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <PackageOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            Issue from Head Office stock: {req.id}
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            {photoUrl && !savedChallans && (
              <button
                type="button"
                onClick={() => setShowPhoto((v) => !v)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {showPhoto ? 'Hide slip photo' : 'Show slip photo'}
              </button>
            )}
            <button
              type="button"
              onClick={viewStock}
              data-testid="stock-issue-view-stock"
              className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Warehouse className="w-3.5 h-3.5" aria-hidden="true" /> View stock
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {savedChallans ? (
          (() => {
            const now = dbStore.getRequirementById(req.id) ?? req;
            const after = dbStore.getServing(now);
            const rest = stillToFind(after.lines);
            const openStill = !after.complete;
            return (
              <div className="space-y-3 max-w-3xl mx-auto" data-testid="stock-issue-saved">
                {savedChallans.map((saved) => (
                  <div key={saved.id} className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-start gap-2 text-sm font-semibold">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      <span>
                        {saved.challan_number} saved ({saved.vehicle_number})
                        <span className="block text-xs font-normal text-slate-600 dark:text-slate-300">
                          {saved.lines.map((l) => `${formatQty(l.qty_sent_site)} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' ')).join(', ')} to {saved.site_to_name}.
                        </span>
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() => downloadDeliveryChallanPDF(saved)}
                      className="h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 font-bold flex items-center gap-1.5"
                    >
                      <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Download challan PDF
                    </button>
                  </div>
                ))}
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
                    <button
                      type="button"
                      onClick={() => setShowPhoto(false)}
                      className="px-2 py-1 rounded-lg text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      Hide
                    </button>
                  </div>
                </div>
                <ZoomPanImage key={photoUrl} src={photoUrl} alt={`Requirement slip for ${req.id}`} className="h-[38vh] lg:h-[calc(100vh-11rem)]" />
              </aside>
            )}

            <form
              onSubmit={save}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
                  e.preventDefault();
                }
              }}
              className="space-y-4"
            >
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

              {/* Single vs Multiple Vehicle Tabs (Dec 17) */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                    Vehicle / Fleet Selection
                  </span>
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-300 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setMultiVehicle(false);
                        setActiveTab(0);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                        !multiVehicle ? 'bg-teal-600 text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Single Vehicle
                    </button>
                    <button
                      type="button"
                      onClick={() => setMultiVehicle(true)}
                      data-testid="multi-vehicle-stock-toggle"
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                        multiVehicle ? 'bg-teal-600 text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Multiple Vehicles
                    </button>
                  </div>
                </div>

                {multiVehicle && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {vehicleDrafts.map((d, idx) => (
                      <div key={d.id} className="inline-flex items-center">
                        <button
                          type="button"
                          onClick={() => setActiveTab(idx)}
                          className={`h-8 px-3 rounded-lg font-bold border text-xs ${
                            idx === activeTab
                              ? 'bg-teal-600 text-white border-teal-600'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {d.vehicle.trim() || `Vehicle ${idx + 1}`} ({d.lines.filter((l) => l.key).length})
                        </button>
                        {vehicleDrafts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeVehicleTab(idx)}
                            aria-label={`Remove Vehicle ${idx + 1}`}
                            className="ml-0.5 p-1 text-slate-400 hover:text-rose-500"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={addVehicleTab}
                      data-testid="add-vehicle-tab"
                      className="h-8 px-2.5 rounded-lg border border-dashed border-teal-500 text-teal-600 dark:text-teal-400 font-bold flex items-center gap-1 hover:bg-teal-500/10"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Vehicle
                    </button>
                  </div>
                )}

                <FleetPicker
                  value={activeDraft.vehicle}
                  onChange={(v) => updateActiveDraft((d) => ({ ...d, vehicle: v }))}
                  label={multiVehicle ? `Vehicle ${activeTab + 1} (Fleet) *` : 'Vehicle / Fleet number *'}
                  placeholder="e.g. CG07LY4441"
                  inputClassName={`${INPUT} uppercase font-mono font-bold`}
                  required
                />
              </div>

              {/* PO-style per-row Stock Item Dropdown + Qty + Add Item (Dec 17) */}
              <section className="space-y-2" aria-label="Items to send">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">
                    {multiVehicle ? `Items for ${activeDraft.vehicle.trim() || `Vehicle ${activeTab + 1}`}` : 'To send'}
                  </h3>
                  <span className="text-slate-500 dark:text-slate-400">Select item from dropdown, enter qty, then add next</span>
                </div>

                <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_5rem_5.5rem_7rem_5.5rem_2.25rem] gap-2 px-2 text-slate-500 dark:text-slate-400 font-semibold" aria-hidden="true">
                  <span>Item (from Head Office stock)</span>
                  <span className="text-right">Wanted</span>
                  <span className="text-right">In hand</span>
                  <span>Send</span>
                  <span className="text-right">Stock after</span>
                  <span />
                </div>

                <ul className="space-y-1.5">
                  {activeDraft.lines.map((l) => {
                    const held = l.key ? Math.max(0, subtractQty(inHand(l.key), allocatedInOtherTabs(l.key))) : 0;
                    const wanted = l.key ? wantedOf(l.key) : undefined;
                    const left = l.key ? subtractQty(held, l.qty) : 0;
                    return (
                      <li
                        key={l.rowId}
                        data-testid={l.key ? `stock-line-${l.key}` : undefined}
                        className="grid grid-cols-[1fr_1fr_6.5rem_1fr_2.25rem] sm:grid-cols-[minmax(0,1fr)_5rem_5.5rem_7rem_5.5rem_2.25rem] gap-x-2 gap-y-1.5 items-center p-2 rounded-xl border border-slate-200 dark:border-slate-800"
                      >
                        <div className="col-span-5 sm:col-span-1">
                          <StockItemDropdown
                            stock={stock}
                            selectedKey={l.key}
                            selectedName={l.itemName}
                            usedKeysInTab={usedKeysInActiveTab}
                            onSelect={(item) =>
                              updateActiveDraft((d) => ({
                                ...d,
                                lines: d.lines.map((row) =>
                                  row.rowId === l.rowId
                                    ? { ...row, key: item.key, itemName: item.item, unit: item.unit, qty: row.qty }
                                    : row
                                ),
                              }))
                            }
                          />
                        </div>
                        <span className="sm:text-right font-mono">
                          <span className="sm:hidden block font-sans text-slate-500 dark:text-slate-400">Wanted</span>
                          {wanted !== undefined ? formatQty(wanted) : '—'}
                        </span>
                        <span className="sm:text-right font-mono">
                          <span className="sm:hidden block font-sans text-slate-500 dark:text-slate-400">In hand</span>
                          {l.key ? `${formatQty(held)} ${l.unit}` : '—'}
                        </span>
                        <NumberField
                          value={l.qty}
                          onValueChange={(v) => {
                            setError('');
                            updateActiveDraft((d) => ({
                              ...d,
                              lines: d.lines.map((row) => (row.rowId === l.rowId ? { ...row, qty: v ?? 0 } : row)),
                            }));
                          }}
                          decimals={3}
                          max={held}
                          refuseAboveMax
                          onRefused={() => setError(`Only ${formatQty(held)} ${l.unit} of ${l.itemName} in hand: you cannot send more.`)}
                          aria-label={`Quantity of ${l.itemName || 'item'} to send`}
                          className={INPUT}
                        />
                        <span className={`sm:text-right font-mono ${left < 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}`} data-testid={l.key ? `stock-after-${l.key}` : undefined}>
                          <span className="sm:hidden block font-sans text-slate-500 dark:text-slate-400">After</span>
                          {l.key ? formatQty(left) : '—'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveDraft((d) => ({
                              ...d,
                              lines: d.lines.length > 1 ? d.lines.filter((x) => x.rowId !== l.rowId) : [makeEmptyLine()],
                            }))
                          }
                          aria-label={`Remove ${l.itemName || 'row'}`}
                          className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Trash2 className="w-4 h-4 text-slate-500" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <button
                  type="button"
                  onClick={() => updateActiveDraft((d) => ({ ...d, lines: [...d.lines, makeEmptyLine()] }))}
                  data-testid="stock-add-item-row"
                  className="h-9 px-3 rounded-xl border border-dashed border-teal-500 text-teal-600 dark:text-teal-400 font-bold inline-flex items-center gap-1.5 hover:bg-teal-500/10"
                >
                  <Plus className="w-4 h-4" /> Add Item
                </button>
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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

              <div className="flex justify-between items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400">
                  {visibleDrafts.length} {visibleDrafts.length === 1 ? 'vehicle' : 'vehicles'}, {allCombinedLines.length}{' '}
                  {allCombinedLines.length === 1 ? 'line' : 'lines'}, {formatQty(sumQty(allCombinedLines.map((l) => l.qty)))} in all
                </span>
                <div className="flex gap-2">
                  <button type="button" onClick={onClose} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={allCombinedLines.length === 0}
                    className="px-4 py-2 rounded-xl bg-teal-600 text-white font-bold disabled:opacity-50"
                    data-testid="stock-issue-save"
                  >
                    {multiVehicle && visibleDrafts.length > 1 ? `Save ${visibleDrafts.length} challans` : 'Save challan'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
