import type { Challan, PurchaseOrder, StockLedgerEntry, Vehicle } from '@/types';
import { roundMoney, roundRate, subtractQty, sumMoney } from './amounts';
import { acceptedQty, mergedItemKey, storeOfRow } from './head-office-stock';
import { parseDelimited } from './opening-stock-import';
import { vehicleNumberProblem } from './utils';

/**
 * The client's fleet (client 15 Dec, item 3): the vehicles material is issued or bought for. A vehicle number is
 * kept in one format, CG07LY4441, and old records match a vehicle when their typed number reads the same in it.
 */

/** A vehicle number in the fleet's one format: capitals and digits only, "cg-07 ly 4441" is CG07LY4441. */
export function vehicleKey(raw: string | undefined | null): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * The vehicle a receipt with no challan of its own starts with: the one on the PO's latest challan still on its way,
 * else the vehicle a diesel PO is for, else none, and the site types it.
 */
export function vehicleForReceipt(
  po: Pick<PurchaseOrder, 'id' | 'vehicle_number'>,
  challans: readonly Pick<Challan, 'po_id' | 'status' | 'vehicle_number' | 'date' | 'created_at'>[]
): string {
  const onItsWay = challans
    .filter((c) => c.po_id === po.id && c.status === 'Dispatched')
    .sort((a, b) => String(b.created_at ?? b.date).localeCompare(String(a.created_at ?? a.date)))[0];
  return onItsWay?.vehicle_number || po.vehicle_number || '';
}

/** Why a typed number cannot be a fleet vehicle, or null. */
export function fleetNumberProblem(raw: string | undefined | null): string | null {
  const key = vehicleKey(raw);
  if (!key) return 'Enter the vehicle number.';
  return vehicleNumberProblem(key);
}

/** The vehicle types offered as suggestions; any other is typed. */
export const VEHICLE_TYPES = ['Tipper', 'Hyva', 'JCB', 'Grader', 'Car'];

export interface FleetImportRow {
  line: number;
  number: string;
  type?: string;
  site?: string;
}

export interface FleetImportPreview {
  added: FleetImportRow[];
  /** Already in the list by number: their type or site will be updated from the file. */
  updated: { row: FleetImportRow; existing: Vehicle }[];
  unchanged: FleetImportRow[];
  unreadable: { line: number; text: string; problem: string }[];
  problem?: string;
}

const HEADINGS: Record<'number' | 'type' | 'site', RegExp> = {
  number: /^(vehicle|vehicle no|vehicle number|number|no|reg no|registration|registration no|registration number|gaadi|gadi|gaadi no)$/,
  type: /^(type|vehicle type|kind|model)$/,
  site: /^(site|site name|location|working at)$/,
};
const heading = (cell: string) =>
  cell
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Reads a fleet file (CSV, or an Excel sheet read as CSV): a heading row naming the number, type and site columns. */
export function parseFleetFile(text: string): { rows: FleetImportRow[]; unreadable: FleetImportPreview['unreadable']; problem?: string } {
  const all = parseDelimited(text).filter((r) => r.some((c) => c.trim()));
  const headIndex = all.findIndex((r) => r.some((c) => HEADINGS.number.test(heading(c))));
  if (headIndex < 0) return { rows: [], unreadable: [], problem: 'No column named "Vehicle number" was found. The first row should name the columns: Vehicle number, Type, Site.' };
  const head = all[headIndex].map(heading);
  const col = (k: keyof typeof HEADINGS) => head.findIndex((h) => HEADINGS[k].test(h));
  const [n, t, s] = [col('number'), col('type'), col('site')];
  const rows: FleetImportRow[] = [];
  const unreadable: FleetImportPreview['unreadable'] = [];
  all.slice(headIndex + 1).forEach((r, i) => {
    const line = headIndex + i + 2;
    const number = vehicleKey(r[n]);
    const problem = fleetNumberProblem(number);
    if (problem) {
      unreadable.push({ line, text: r.join(', '), problem });
      return;
    }
    rows.push({ line, number, ...(t >= 0 && r[t]?.trim() ? { type: r[t].trim() } : {}), ...(s >= 0 && r[s]?.trim() ? { site: r[s].trim() } : {}) });
  });
  return { rows, unreadable };
}

/** What importing the rows would do: rows already in the list (by number) are updated, never added twice. */
export function previewFleetImport(text: string, existing: readonly Vehicle[]): FleetImportPreview {
  const { rows, unreadable, problem } = parseFleetFile(text);
  const byKey = new Map(existing.filter((v) => !v.deleted_at).map((v) => [vehicleKey(v.number), v]));
  const seen = new Set<string>();
  const out: FleetImportPreview = { added: [], updated: [], unchanged: [], unreadable: [...unreadable], ...(problem ? { problem } : {}) };
  for (const row of rows) {
    if (seen.has(row.number)) {
      out.unreadable.push({ line: row.line, text: row.number, problem: 'The same number is on an earlier line.' });
      continue;
    }
    seen.add(row.number);
    const found = byKey.get(row.number);
    if (!found) out.added.push(row);
    else if ((row.type && row.type !== found.type) || (row.site && row.site !== found.site_name)) out.updated.push({ row, existing: found });
    else out.unchanged.push(row);
  }
  return out;
}

/** One thing sent or bought for a vehicle. */
export interface VehicleHistoryRow {
  date: string;
  kind: 'Issue from stock' | 'Challan' | 'Diesel PO' | 'PO';
  item: string;
  qty: number;
  unit?: string;
  /** Before GST. Absent when no rate is known, or when the PO's own row already carries the cost. */
  rate?: number;
  /** Where an issue's rate came from: the item's last purchase, or its opening stock when it was never bought. */
  rateFrom?: string;
  /** Quantity × rate, before GST. */
  amount?: number;
  /** The PO that already counts this challan's goods for the vehicle, so they are not counted twice. */
  costOnPO?: string;
  ref: string;
  by: string;
}

/** What the cost of stock issued to a vehicle is read from, besides the POs. */
export interface VehicleRateSources {
  /** Opening stock rows, for an item never bought on a PO. */
  opening?: readonly (Pick<StockLedgerEntry, 'item_name' | 'unit' | 'opening_rate' | 'stock_group'> & { deleted_at?: string })[];
  aliases?: Record<string, string>;
}

const dayOf = (at: string | undefined) => String(at ?? '').slice(0, 10);
const unitKey = (u: string | undefined) => (u ?? '').trim().toLowerCase();

/**
 * The rate stock is issued to a vehicle at: the last purchase rate (Sunny, 23 Dec), that is the newest PO of the item
 * on or before the day it was issued, else the opening stock's rate. A later purchase never changes an older issue.
 * A PO in another unit is passed over: a rate per box is not a rate per piece.
 */
export function purchaseRates(pos: readonly PurchaseOrder[], { opening = [], aliases = {} }: VehicleRateSources = {}) {
  const bought = new Map<string, { day: string; at: string; rate: number; unit: string; po: string }[]>();
  for (const po of pos) {
    if (po.status === 'Cancelled' || (po as { deleted_at?: string }).deleted_at) continue;
    for (const l of po.items ?? []) {
      if (!(l.rate > 0)) continue;
      const key = mergedItemKey(l.item_name, aliases);
      const at = String(po.created_at ?? '');
      const entry = { day: dayOf(po.po_date) || dayOf(at), at, rate: l.rate, unit: unitKey(l.unit), po: po.po_number };
      const list = bought.get(key);
      if (list) list.push(entry);
      else bought.set(key, [entry]);
    }
  }
  const opened = new Map<string, (typeof opening)[number][]>();
  for (const r of opening) {
    if (r.deleted_at || !(Number(r.opening_rate) > 0)) continue;
    const key = mergedItemKey(r.item_name, aliases);
    const list = opened.get(key);
    if (list) list.push(r);
    else opened.set(key, [r]);
  }
  for (const list of bought.values()) list.sort((a, b) => b.day.localeCompare(a.day) || b.at.localeCompare(a.at));
  return (item: string, unit: string | undefined, on: string, store?: string): { rate: number; from: string } | undefined => {
    const key = mergedItemKey(item, aliases);
    const sameUnit = (u: string | undefined) => !unitKey(unit) || !unitKey(u) || unitKey(u) === unitKey(unit);
    const last = bought.get(key)?.find((e) => e.day <= dayOf(on) && sameUnit(e.unit));
    if (last) return { rate: roundRate(last.rate), from: last.po };
    const rows = (opened.get(key) ?? []).filter((r) => sameUnit(r.unit));
    const row = rows.find((r) => store && storeOfRow(r) === store) ?? rows[0];
    return row ? { rate: roundRate(Number(row.opening_rate)), from: 'Opening stock' } : undefined;
  };
}

/**
 * Everything issued or bought for a vehicle, newest first, with what each cost: challan lines picked for it, and older
 * challans and diesel POs whose typed vehicle number reads the same (nothing on them is rewritten). Stock is counted
 * at what the site accepted: what it sent back or refused is in stock again.
 */
export function vehicleHistory(
  vehicle: Pick<Vehicle, 'id' | 'number'>,
  challans: readonly Challan[],
  pos: readonly PurchaseOrder[],
  sources: VehicleRateSources = {},
  rateOf = purchaseRates(pos, sources)
): VehicleHistoryRow[] {
  const key = vehicleKey(vehicle.number);
  const rows: VehicleHistoryRow[] = [];
  const names = (l: { for_vehicle_id?: string; for_vehicle_number?: string }) =>
    l.for_vehicle_id === vehicle.id || (Boolean(l.for_vehicle_number) && vehicleKey(l.for_vehicle_number) === key);
  // A PO for the vehicle (diesel) counts whole; on any other, the lines picked for it
  const wholePO = (po: PurchaseOrder) => po.vehicle_id === vehicle.id || (Boolean(po.vehicle_number) && vehicleKey(po.vehicle_number) === key);
  const live = pos.filter((po) => po.status !== 'Cancelled' && !(po as { deleted_at?: string }).deleted_at);
  const posById = new Map(live.map((po) => [po.id, po]));
  for (const c of challans) {
    if (c.status === 'Rejected' || (c as { deleted_at?: string }).deleted_at) continue;
    const linesForIt = c.lines.filter(names);
    // A challan from before item 3 names no vehicle on its lines: its truck number counts when it matches
    const lines = linesForIt.length > 0 ? linesForIt : !c.general_items && c.lines.every((l) => !l.for_vehicle_number) && c.stock_issue && vehicleKey(c.vehicle_number) === key ? c.lines : [];
    for (const l of lines) {
      const date = c.challan_date || c.date || c.created_at;
      const qty = c.stock_issue ? acceptedQty(c, l) : l.qty_sent_site;
      const po = c.stock_issue ? undefined : posById.get(l.po_id ?? c.po_id);
      const poLine = po?.items?.find((i) => i.id === l.po_line_id) ?? po?.items?.find((i) => i.item_name === l.item_name);
      const costOnPO = po && poLine && (wholePO(po) || names(poLine)) ? po.po_number : undefined;
      const found = costOnPO ? undefined : po && poLine && poLine.rate > 0 ? { rate: roundRate(poLine.rate), from: po.po_number } : rateOf(l.item_name, l.unit, date, l.stock_store);
      rows.push({
        date,
        kind: c.stock_issue ? 'Issue from stock' : 'Challan',
        item: l.item_name,
        qty,
        unit: l.unit ?? poLine?.unit,
        ...(costOnPO ? { costOnPO } : {}),
        ...(found ? { rate: found.rate, rateFrom: found.from, amount: roundMoney(qty * found.rate) } : {}),
        ref: c.challan_number,
        by: c.created_by_name,
      });
    }
  }
  for (const po of live) {
    const lines = (po.items ?? []).filter((l) => wholePO(po) || names(l));
    for (const l of lines) {
      // A line the vendor will not send all of costs what came
      const short = (po.short_closures ?? []).filter((s) => s.po_line_id === l.id).reduce((sum, s) => sum + (Number(s.qty) || 0), 0);
      const qty = Math.max(0, subtractQty(l.quantity, short));
      rows.push({
        date: po.po_date || po.created_at,
        kind: /diesel|hsd/i.test(l.item_name) ? 'Diesel PO' : 'PO',
        item: l.item_name,
        qty,
        unit: l.unit,
        ...(l.rate > 0 ? { rate: roundRate(l.rate), amount: roundMoney(qty * l.rate) } : {}),
        ref: po.po_number,
        by: po.created_by_name ?? '',
      });
    }
  }
  return rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** What a vehicle has cost, before GST, and how many of its rows have no rate and so are not in it. */
export function vehicleTotal(rows: readonly VehicleHistoryRow[]): { amount: number; noRate: number } {
  return {
    amount: sumMoney(rows.map((r) => r.amount ?? 0)),
    noRate: rows.filter((r) => r.amount === undefined && !r.costOnPO && r.qty > 0).length,
  };
}
