'use client';

import React, { useState } from 'react';
import { AlertTriangle, FileDown, Truck, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { defaultChallanLines } from '@/lib/finance';
import { defaultSiteNeeds, extraForStore, receivedFromShopBefore, requirementOutstanding, sentToSiteBefore, tdChallanFigures } from '@/lib/td-challan';
import { challanGroupProblem } from '@/lib/challan-group';
import { formatQty, roundQty, subtractQty, sumQty } from '@/lib/amounts';
import { formatDate, formatVehicleNumber, todayDateKey, vehicleNumberProblem } from '@/lib/utils';
import { MAX_PERSON_NAME } from '@/lib/utils';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import { sortAZ } from '@/lib/sort-az';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { ExtraToStore } from './ExtraToStore';
import { SameAsPO, SameAsPOQty, fillSameAsPO, sameAsPOPairs } from './SameAsPO';
import type { Challan, ChallanLine, PurchaseOrder } from '@/types';

/**
 * One challan for several POs (client 15 Dec, item 1): "I made separate POs for all three vehicles; combine the three
 * POs into one challan." Pick the POs (one site, any parties), type each line's quantities under its PO, and enter the
 * vehicle and date once. Saving makes one challan number and one PDF; each PO moves as if it had its own challan.
 */

interface LineState {
  po_line_id: string;
  item_name: string;
  qty_required_po: number;
  qty_received_shop: number;
  qty_sent_site: number;
  /** The Requirement (Karan, 21 Dec evening): what the site needs, typed; undefined until known. Compulsory on a T.D PO (item 9). */
  needs?: number;
}

const box = 'w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs';
const qtyBox = 'w-24 h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono font-bold text-xs';

export function MergedChallanForm({
  openPOs,
  firstPO,
  backLabel = 'Back to one PO',
  onBack,
  onDone,
  askThenClose,
  onTypedChange,
}: {
  /** The POs a challan can be made for (open, needing a challan, visible to this person). */
  openPOs: PurchaseOrder[];
  firstPO?: PurchaseOrder;
  backLabel?: string;
  onBack: () => void;
  onDone?: () => void;
  /** The screen's own "Discard this challan?" guard (Escape, Back, Cancel ask before anything typed is lost). */
  askThenClose: (close: () => void) => void;
  onTypedChange: (typed: boolean) => void;
}) {
  const { currentUser } = useAuth();
  const challans = dbStore.getChallans();
  const [picked, setPicked] = useState<string[]>(() => (firstPO ? [firstPO.id] : []));
  const [lines, setLines] = useState<Record<string, LineState[]>>(() => (firstPO ? { [firstPO.id]: startLines(firstPO, challans) } : {}));
  const [vehicle, setVehicle] = useState('');
  const [date, setDate] = useState(todayDateKey());
  const [remarks, setRemarks] = useState('');
  const [takenBy, setTakenBy] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Challan[] | null>(null);

  const pickedPOs = picked.map((id) => openPOs.find((p) => p.id === id)).filter((p): p is PurchaseOrder => Boolean(p));
  const first = pickedPOs[0];
  // After the first pick, only POs for that site; they can be of other parties (Sunny, 22 Dec)
  const choices = sortAZ(
    openPOs.filter((p) => !picked.includes(p.id) && (!first || p.site_id === first.site_id)),
    (p) => p.po_number
  );
  const typed = Boolean(vehicle.trim()) || Object.values(lines).some((ls) => ls.some((l) => l.qty_sent_site > 0 || l.qty_received_shop > 0));
  const unsaved = typed && !saved;
  React.useEffect(() => onTypedChange(unsaved), [unsaved, onTypedChange]);

  const add = (id: string) => {
    const po = openPOs.find((p) => p.id === id);
    if (!po) return;
    setPicked((prev) => [...prev, id]);
    setLines((prev) => ({ ...prev, [id]: startLines(po, challans) }));
    setError('');
  };
  const remove = (id: string) => {
    setPicked((prev) => prev.filter((p) => p !== id));
    setLines((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const change = (poId: string, index: number, patch: Partial<LineState>) =>
    setLines((prev) => ({ ...prev, [poId]: prev[poId].map((l, i) => (i === index ? { ...l, ...patch } : l)) }));

  /** What each line has left to send, as on a challan of one PO; the requirement typed stays. */
  const fillRemaining = (po: PurchaseOrder) => {
    const left = defaultChallanLines(po, dbStore.getPODeliveryMatrix(po.id), (l) => receivedFromShopBefore(challans, po.id, l));
    setLines((prev) => ({
      ...prev,
      [po.id]: (prev[po.id] ?? []).map((l) => {
        const rest = left.find((r) => r.po_line_id === l.po_line_id);
        return rest ? { ...l, qty_received_shop: rest.qty_received_shop, qty_sent_site: rest.qty_sent_site } : l;
      }),
    }));
  };

  const figures = (po: PurchaseOrder, line: LineState) => {
    if (dbStore.isTDPO(po)) {
      const f = tdChallanFigures({
        siteNeeds: line.needs ?? 0,
        receivedShop: line.qty_received_shop,
        sentSite: line.qty_sent_site,
        sentToSiteBefore: sentToSiteBefore(challans, po.id, line),
      });
      return { outstanding: f.outstanding, stock: f.keptAtHeadOffice, extra: 0 };
    }
    const row = dbStore.getPODeliveryMatrix(po.id).find((r) => r.lineId === line.po_line_id);
    // Sent, or said by the site that it will not come: neither is outstanding
    const settled = sumQty([row?.sent ?? 0, row?.closedShort ?? 0, line.qty_sent_site]);
    // What left the shop is not in stock, even where the site received it short (Karan, 23 Dec)
    const leftShop = sumQty([row?.leftShop ?? 0, line.qty_sent_site]);
    const receivedBefore = receivedFromShopBefore(challans, po.id, line);
    const received = sumQty([receivedBefore, line.qty_received_shop]);
    const toStore = dbStore.sendsExtraToStore(po, { site_from_id: 'shop-vendor', site_from_name: po.vendor_name, vendor_id: po.vendor_id, site_to_id: po.site_id });
    // As on a challan of one PO: a Requirement typed is what outstanding counts against, else the PO
    return {
      outstanding: line.needs !== undefined ? requirementOutstanding(line.needs, subtractQty(settled, row?.keptInStore ?? 0)) : Math.max(0, subtractQty(line.qty_required_po, settled)),
      stock: Math.max(0, subtractQty(received, leftShop)),
      // Bought over the requirement: into the store's stock once saved (Sunny, 24 Dec)
      extra:
        toStore && row && line.needs !== undefined
          ? extraForStore({ requirement: line.needs, row, receivedBefore, receivedShop: line.qty_received_shop, sentSite: line.qty_sent_site })
          : 0,
    };
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (pickedPOs.length < 2) return setError('Pick at least two POs to merge into one challan.');
    const vehicleProblem = vehicleNumberProblem(vehicle);
    if (vehicleProblem) return setError(vehicleProblem);
    for (const po of pickedPOs) {
      const ls = lines[po.id] ?? [];
      if (ls.every((l) => !(l.qty_sent_site > 0) && !(l.qty_received_shop > 0))) {
        return setError(`${po.po_number}: enter the quantity sent to site on at least one line.`);
      }
      const precise = ls.find((l) => roundQty(l.qty_sent_site) !== l.qty_sent_site || roundQty(l.qty_received_shop) !== l.qty_received_shop);
      if (precise) return setError(`${po.po_number}, ${precise.item_name}: quantities can have up to 3 decimals.`);
      if (dbStore.isTDPO(po)) {
        const noNeeds = ls.find((l) => (l.qty_sent_site > 0 || l.qty_received_shop > 0) && l.needs === undefined);
        if (noNeeds) return setError(`${po.po_number}, ${noNeeds.item_name}: enter the requirement (it can be less than the PO bought).`);
      }
    }
    const site = dbStore.getSites().find((s) => s.id === first.site_id);
    const entries = pickedPOs.map((po) => {
      const ls = (lines[po.id] ?? []).filter((l) => l.qty_sent_site > 0 || l.qty_received_shop > 0);
      const challanLines: ChallanLine[] = ls.map((l, i) => {
        const f = figures(po, l);
        return {
          id: `cl-${i}`,
          challan_id: '',
          po_line_id: l.po_line_id,
          item_name: l.item_name,
          qty_received_shop: l.qty_received_shop,
          qty_required_po: l.qty_required_po,
          qty_sent_site: l.qty_sent_site,
          outstanding_qty: f.outstanding,
          stock_qty: f.stock,
          ...(l.needs !== undefined ? (dbStore.isTDPO(po) ? { qty_site_needs: l.needs } : { qty_requirement: l.needs }) : {}),
        };
      });
      return {
        challan_number: '',
        po_id: po.id,
        po_number: po.po_number,
        requirement_id: po.requirement_id,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_from_id: 'shop-vendor',
        site_from_name: po.vendor_name,
        site_to_id: po.site_id,
        site_to_name: site?.name ?? po.site_name,
        date: date || todayDateKey(),
        vehicle_number: formatVehicleNumber(vehicle),
        ...(takenBy.trim() ? { taken_by_name: takenBy.trim() } : {}),
        actual_qty: sumQty(challanLines.map((l) => l.qty_sent_site)),
        lines: challanLines,
        attachments: {},
        remarks: remarks.trim(),
        created_by_id: currentUser.id,
        created_by_name: currentUser.name,
      };
    });
    const problem = challanGroupProblem(entries);
    if (problem) return setError(problem);
    try {
      setSaved(dbStore.addChallanGroup(entries, currentUser.name, currentUser.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the challan.');
    }
  };

  if (saved) {
    const lead = saved[0];
    const members = saved.map((c) => ({ challan: c, po: dbStore.getPOs().find((p) => p.id === c.po_id) }));
    return (
      <section className="max-w-3xl mx-auto bg-surface border border-line rounded-2xl p-5 space-y-3" data-testid="merged-challan-saved">
        <h2 className="text-base font-bold">Challan {lead.challan_number} saved</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {saved.map((c) => c.po_number).join(', ')} on vehicle {lead.vehicle_number}, {formatDate(lead.date)}, to {lead.site_to_name}. The site receives it once.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadDeliveryChallanPDF(lead, members[0].po, members)}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-500 inline-flex items-center gap-1.5"
            data-testid="merged-challan-pdf"
          >
            <FileDown className="w-4 h-4" /> Download challan (PDF)
          </button>
          <button type="button" onClick={() => (onDone ?? onBack)()} className="px-4 py-2 rounded-xl text-xs font-bold border border-line">
            Done
          </button>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={save} noValidate className="bg-surface border border-line rounded-2xl p-4 sm:p-6 shadow-sm space-y-4 text-slate-800 dark:text-slate-100" data-testid="merged-challan-form">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
        <h2 className="text-base font-bold flex items-center gap-2">
          <Truck className="w-5 h-5 text-teal-600 dark:text-teal-400" aria-hidden="true" /> One challan for several POs
        </h2>
        <button type="button" onClick={() => askThenClose(onBack)} className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">
          {backLabel}
        </button>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Several POs for one site, on one vehicle. They can be of different parties: each PO keeps its own receipt, bill and payment.
      </p>

      {error && (
        <div role="alert" className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2" data-testid="merged-challan-error">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <label className="block text-xs font-bold">
        {pickedPOs.length === 0 ? 'Pick the first PO' : `Add another PO for ${first.site_name}`}
        <select value="" onChange={(e) => e.target.value && add(e.target.value)} className={`mt-1 ${box} font-bold`} data-testid="merged-challan-add-po">
          <option value="">{choices.length === 0 ? 'No other open PO for this site' : 'Pick a PO…'}</option>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.po_number} • {p.vendor_name} ({p.site_name})
            </option>
          ))}
        </select>
      </label>

      {pickedPOs.map((po) => {
        const td = dbStore.isTDPO(po);
        // What the PO still has to send, per line: what "Same as PO" fills in the two quantity boxes
        const leftOfPO = defaultChallanLines(po, dbStore.getPODeliveryMatrix(po.id), (l) => receivedFromShopBefore(challans, po.id, l));
        const leftOf = (line: LineState): number => leftOfPO.find((r) => r.po_line_id === line.po_line_id)?.qty_sent_site ?? 0;
        const toTake = (line: LineState): number => leftOfPO.find((r) => r.po_line_id === line.po_line_id)?.qty_received_shop ?? 0;
        return (
          <fieldset key={po.id} className="rounded-xl border border-line p-3 space-y-2" data-testid="merged-challan-po">
            <legend className="px-1 text-xs font-black font-mono flex items-center gap-2">
              {po.po_number}
              <button type="button" onClick={() => remove(po.id)} aria-label={`Take ${po.po_number} off this challan`} className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </legend>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 min-w-0">{po.vendor_name}</span>
              <button
                type="button"
                onClick={() => fillRemaining(po)}
                aria-label={`Fill remaining quantity of ${po.po_number}`}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/20 text-xs font-bold"
              >
                Fill Remaining Qty
              </button>
            </div>
            <SameAsPO
              label="Same as PO, all items"
              ariaLabel={`Same as ${po.po_number}, all items`}
              pairs={(lines[po.id] ?? []).flatMap((l) => sameAsPOPairs(l, l.needs, leftOf(l), toTake(l)))}
              onFill={(same) =>
                setLines((prev) => ({
                  ...prev,
                  [po.id]: (prev[po.id] ?? []).map((l) => ({ ...fillSameAsPO(l, leftOf(l), same, toTake(l)), needs: same ? l.qty_required_po : undefined })),
                }))
              }
            />
            <ul className="space-y-2">
              {(lines[po.id] ?? []).map((l, i) => {
                const f = figures(po, l);
                return (
                  <li key={l.po_line_id} className="grid grid-cols-2 sm:grid-cols-[1fr_6rem_6rem_6rem_6rem_6rem] gap-2 items-start text-xs">
                    <span className="col-span-2 sm:col-span-1 font-semibold">
                      {l.item_name}
                      <span className="block text-slate-500 dark:text-slate-400 font-normal">Ordered {formatQty(l.qty_required_po)}</span>
                    </span>
                    <div>
                      <label className="font-bold">
                        Requirement{td ? ' *' : ''}
                        <NumberField
                          decimals={3}
                          value={l.needs ?? (td ? 0 : null)}
                          onValueChange={(v) => change(po.id, i, { needs: v ?? undefined })}
                          aria-label={`${po.po_number} ${l.item_name} requirement`}
                          className={`block ${qtyBox}`}
                        />
                      </label>
                      <SameAsPO
                        label="Same as PO"
                        ariaLabel={`Same as ${po.po_number}: ${l.item_name}`}
                        pairs={[{ value: l.needs, target: l.qty_required_po }]}
                        onFill={(same) => change(po.id, i, { needs: same ? l.qty_required_po : undefined })}
                      />
                    </div>
                    <div>
                      <label className="font-bold">
                        From shop
                        <NumberField
                          decimals={3}
                          value={l.qty_received_shop}
                          onValueChange={(v) => change(po.id, i, { qty_received_shop: v ?? 0 })}
                          aria-label={`${po.po_number} ${l.item_name} received from shop`}
                          className={`block ${qtyBox}`}
                        />
                      </label>
                      <SameAsPOQty
                        box={`${po.po_number} From shop`}
                        itemName={l.item_name}
                        value={l.qty_received_shop}
                        left={toTake(l)}
                        ordered={l.qty_required_po}
                        inStock={subtractQty(leftOf(l), toTake(l))}
                        onFill={(qty) => change(po.id, i, { qty_received_shop: qty })}
                      />
                    </div>
                    <div>
                      <label className="font-bold">
                        Sent to site
                        <NumberField
                          decimals={3}
                          value={l.qty_sent_site}
                          onValueChange={(v) => change(po.id, i, { qty_sent_site: v ?? 0 })}
                          aria-label={`${po.po_number} ${l.item_name} sent to site`}
                          className={`block ${qtyBox}`}
                        />
                      </label>
                      <SameAsPOQty
                        box={`${po.po_number} Sent to site`}
                        itemName={l.item_name}
                        value={l.qty_sent_site}
                        left={leftOf(l)}
                        ordered={l.qty_required_po}
                        onFill={(qty) => change(po.id, i, { qty_sent_site: qty })}
                      />
                    </div>
                    <span className="font-bold">
                      Outstanding
                      <span className="block h-9 leading-9 font-mono">{formatQty(f.outstanding)}</span>
                    </span>
                    <span className="font-bold">
                      {td ? 'Kept at H.O.' : 'Stock'}
                      <span className="block h-9 leading-9 font-mono">{formatQty(f.stock)}</span>
                      <ExtraToStore qty={f.extra} />
                    </span>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        );
      })}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <label className="font-bold">
          Vehicle number *
          <input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="e.g. CG07LY4441 or Auto - 1234" className={`mt-1 ${box} uppercase`} data-testid="merged-challan-vehicle" />
        </label>
        <label className="font-bold">
          Taken by
          <input value={takenBy} onChange={(e) => setTakenBy(e.target.value)} maxLength={MAX_PERSON_NAME} placeholder="Name of who took the goods" className={`mt-1 ${box}`} data-testid="merged-challan-taken-by" />
        </label>
        <label className="font-bold">
          Challan date
          <DateField value={date} max={todayDateKey()} onChange={(d) => setDate(d || todayDateKey())} aria-label="Challan date" className={`mt-1 ${box} pr-9`} />
        </label>
        <label className="font-bold">
          Remarks
          <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className={`mt-1 ${box}`} />
        </label>
      </div>

      <div className="flex justify-end gap-2 pt-2 border-t border-line">
        <button type="button" onClick={() => askThenClose(onBack)} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300">
          Cancel
        </button>
        <button type="submit" className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-500" data-testid="merged-challan-save">
          Save one challan for {pickedPOs.length} POs
        </button>
      </div>
    </form>
  );
}

/** A PO's lines with nothing typed: the Requirement starts from the linked requirement or an earlier challan, as on a single challan. */
function startLines(po: PurchaseOrder, challans: Challan[]): LineState[] {
  const requirement = po.requirement_id ? dbStore.getRequirementById(po.requirement_id) : undefined;
  return defaultChallanLines(po, dbStore.getPODeliveryMatrix(po.id)).map((l) => ({
    ...l,
    qty_received_shop: 0,
    qty_sent_site: 0,
    needs: defaultSiteNeeds({ po_line_id: l.po_line_id, item_name: l.item_name }, challans, po.id, requirement, dbStore.stockAliases()),
  }));
}
