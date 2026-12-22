import type { Challan, PurchaseOrder, Vehicle } from '@/types';
import { parseDelimited } from './opening-stock-import';
import { formatVehicleNumber, vehicleNumberProblem } from './utils';

/**
 * The client's fleet (client 15 Dec, item 3): the vehicles material is issued or bought for. A vehicle number is
 * kept in one format, CG07LY4441, and old records match a vehicle when their typed number reads the same in it.
 */

/** A vehicle number in the fleet's one format: capitals and digits only, "cg-07 ly 4441" is CG07LY4441. */
export function vehicleKey(raw: string | undefined | null): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Every full vehicle number the app has seen, most used first: the fleet list, then challans and receipts. One typed
 * in part ("CK1111") is left out when a fuller number ends with it, so the short form is not offered back.
 */
export function knownVehicles(
  fleet: readonly Pick<Vehicle, 'number'>[],
  challans: readonly Pick<Challan, 'vehicle_number'>[],
  grns: readonly { vehicle_number?: string }[] = []
): string[] {
  const seen = new Map<string, { number: string; uses: number }>();
  for (const number of [...fleet.map((v) => v.number), ...challans.map((c) => c.vehicle_number), ...grns.map((g) => g.vehicle_number)]) {
    const key = vehicleKey(number);
    if (!number || vehicleNumberProblem(number)) continue;
    const entry = seen.get(key);
    if (entry) entry.uses++;
    else seen.set(key, { number: formatVehicleNumber(number), uses: 1 });
  }
  const keys = [...seen.keys()];
  return [...seen.entries()]
    .filter(([key]) => !keys.some((other) => other !== key && other.endsWith(key)))
    .sort(([, a], [, b]) => b.uses - a.uses || a.number.localeCompare(b.number))
    .map(([, v]) => v.number);
}

/** The known vehicles holding what is typed, from two characters on; none once it is one of them in full. */
export function vehicleMatches(known: readonly string[], typed: string, limit = 6): string[] {
  const key = vehicleKey(typed);
  if (key.length < 2 || known.some((n) => vehicleKey(n) === key)) return [];
  return known.filter((n) => vehicleKey(n).includes(key)).slice(0, limit);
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
  rate?: number;
  ref: string;
  by: string;
}

/**
 * Everything issued or bought for a vehicle, newest first: challan lines picked for it, and older challans and diesel
 * POs whose typed vehicle number reads the same (nothing on them is rewritten).
 */
export function vehicleHistory(vehicle: Pick<Vehicle, 'id' | 'number'>, challans: readonly Challan[], pos: readonly PurchaseOrder[]): VehicleHistoryRow[] {
  const key = vehicleKey(vehicle.number);
  const rows: VehicleHistoryRow[] = [];
  for (const c of challans) {
    if (c.status === 'Rejected' || (c as { deleted_at?: string }).deleted_at) continue;
    const linesForIt = c.lines.filter((l) => l.for_vehicle_id === vehicle.id || (l.for_vehicle_number && vehicleKey(l.for_vehicle_number) === key));
    // A challan from before item 3 names no vehicle on its lines: its truck number counts when it matches
    const lines = linesForIt.length > 0 ? linesForIt : c.lines.every((l) => !l.for_vehicle_number) && c.stock_issue && vehicleKey(c.vehicle_number) === key ? c.lines : [];
    for (const l of lines) {
      rows.push({
        date: c.challan_date || c.date || c.created_at,
        kind: c.stock_issue ? 'Issue from stock' : 'Challan',
        item: l.item_name,
        qty: l.qty_sent_site,
        unit: l.unit,
        ref: c.challan_number,
        by: c.created_by_name,
      });
    }
  }
  for (const po of pos) {
    if (po.status === 'Cancelled' || (po as { deleted_at?: string }).deleted_at) continue;
    // A line picked for the vehicle counts on its own; a PO for the vehicle (diesel) counts whole
    const forLine = (l: PurchaseOrder['items'][number]) => l.for_vehicle_id === vehicle.id || (Boolean(l.for_vehicle_number) && vehicleKey(l.for_vehicle_number) === key);
    const wholePO = po.vehicle_id === vehicle.id || (Boolean(po.vehicle_number) && vehicleKey(po.vehicle_number) === key);
    const lines = (po.items ?? []).filter((l) => wholePO || forLine(l));
    for (const l of lines) {
      rows.push({
        date: po.po_date || po.created_at,
        kind: /diesel|hsd/i.test(l.item_name) ? 'Diesel PO' : 'PO',
        item: l.item_name,
        qty: l.quantity,
        unit: l.unit,
        rate: l.rate,
        ref: po.po_number,
        by: po.created_by_name ?? '',
      });
    }
  }
  return rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
