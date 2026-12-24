import type { Challan, POLineItem, PurchaseOrder } from '@/types';
import { materialTypeFor } from './material-types';
import { vehicleNumberProblem } from './utils';

/** A diesel (or petrol / bio-diesel) line: its category is Diesel, or, with no category, its name says diesel. */
export function isDieselLine(item: Pick<POLineItem, 'item_name'> & Partial<Pick<POLineItem, 'category'>>): boolean {
  const category = item.category?.trim();
  if (category) return materialTypeFor(category)?.category === 'Diesel' || /\bdiesel\b/i.test(category);
  return /\b(diesel|hsd)\b/i.test(item.item_name);
}

/** A PO with any diesel line can name a vehicle: the one that carries the diesel (Karan, 24 Dec). */
export function poTakesVehicleNumber(po: { items: Pick<POLineItem, 'item_name' | 'category'>[] }): boolean {
  return po.items.some(isDieselLine);
}

/**
 * What is wrong with the vehicle typed on a diesel PO, or null. It may be left empty (Karan, 24 Dec); one that is typed
 * follows the challan's rule, so the fleet view can add it up.
 */
export function poVehicleNumberProblem(
  po: { items: Pick<POLineItem, 'item_name' | 'category'>[] } & Partial<Pick<PurchaseOrder, 'vehicle_number'>>
): string | null {
  if (!poTakesVehicleNumber(po) || !po.vehicle_number?.trim()) return null;
  const problem = vehicleNumberProblem(po.vehicle_number);
  return problem ? `Vehicle number: ${problem}` : null;
}

export interface DieselVehicleRow {
  vehicle: string;
  poNumbers: string[];
  siteNames: string[];
  litres: number;
  amount: number;
}

/** Diesel ordered on POs, one row per vehicle, most diesel first. POs that name no vehicle are left out. */
export function dieselByVehicle(
  pos: Pick<PurchaseOrder, 'po_number' | 'site_name' | 'vehicle_number' | 'items' | 'status'>[]
): DieselVehicleRow[] {
  const rows = new Map<string, DieselVehicleRow>();
  for (const po of pos) {
    if (!po.vehicle_number || po.status === 'Cancelled') continue;
    const dieselLines = po.items.filter(isDieselLine);
    if (dieselLines.length === 0) continue;
    const row = rows.get(po.vehicle_number) ?? { vehicle: po.vehicle_number, poNumbers: [], siteNames: [], litres: 0, amount: 0 };
    row.poNumbers.push(po.po_number);
    if (!row.siteNames.includes(po.site_name)) row.siteNames.push(po.site_name);
    for (const line of dieselLines) {
      row.litres += line.quantity;
      row.amount += line.amount;
    }
    rows.set(po.vehicle_number, row);
  }
  return [...rows.values()].sort((a, b) => b.litres - a.litres);
}

type DirectBillPO = Pick<PurchaseOrder, 'id' | 'status'> & Partial<Pick<PurchaseOrder, 'items' | 'is_inhouse_store'>>;
type PoChallan = Pick<Challan, 'po_id' | 'status'> & Partial<Pick<Challan, 'po_ids' | 'lines'>>;

/** Every line is diesel, petrol or bio-diesel, and it is a vendor's PO, not an in-house store one. */
export function isDieselOnlyPO(po: Partial<Pick<PurchaseOrder, 'items' | 'is_inhouse_store'>>): boolean {
  return !po.is_inhouse_store && Boolean(po.items?.length) && po.items!.every(isDieselLine);
}

/**
 * A PO of diesel, petrol or bio-diesel alone takes no challan and no GRN (Karan's PDF of 24 Dec, point 5): once issued,
 * the vendor's invoice is uploaded straight against it, and then it is paid. A PO with something received on it, or a
 * challan already raised for it, stays on the usual way, so nothing is billed twice. A mixed PO keeps its GRN.
 * (Its status stays Issued: any receipt would have moved it.)
 */
export function isDirectBillPO(po: DirectBillPO, challans: readonly PoChallan[]): boolean {
  if (po.status !== 'Issued' || !isDieselOnlyPO(po)) return false;
  return !challans.some(
    (c) => c.status !== 'Rejected' && (c.po_id === po.id || c.po_ids?.includes(po.id) || c.lines?.some((l) => l.po_id === po.id))
  );
}
