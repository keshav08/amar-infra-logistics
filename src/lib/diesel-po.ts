import type { POLineItem, PurchaseOrder } from '@/types';
import { materialTypeFor } from './material-types';
import { vehicleNumberProblem } from './utils';

/** A diesel (or petrol / bio-diesel) line: its category is Diesel, or, with no category, its name says diesel. */
export function isDieselLine(item: Pick<POLineItem, 'item_name'> & Partial<Pick<POLineItem, 'category'>>): boolean {
  const category = item.category?.trim();
  if (category) return materialTypeFor(category)?.category === 'Diesel' || /\bdiesel\b/i.test(category);
  return /\b(diesel|hsd)\b/i.test(item.item_name);
}

/** Diesel is bought for one vehicle, so a PO with any diesel line names it. */
export function poNeedsVehicleNumber(po: { items: Pick<POLineItem, 'item_name' | 'category'>[] }): boolean {
  return po.items.some(isDieselLine);
}

/** What stops this PO being raised for want of its vehicle number, or null. */
export function poVehicleNumberProblem(
  po: { items: Pick<POLineItem, 'item_name' | 'category'>[] } & Partial<Pick<PurchaseOrder, 'vehicle_number'>>
): string | null {
  if (!poNeedsVehicleNumber(po)) return null;
  const problem = vehicleNumberProblem(po.vehicle_number);
  return problem ? `A diesel PO needs the vehicle it is for. ${problem}` : null;
}

export interface DieselVehicleRow {
  vehicle: string;
  poNumbers: string[];
  siteNames: string[];
  litres: number;
  amount: number;
}

/** Diesel ordered on POs, one row per vehicle, most diesel first. POs raised before vehicles were asked for are left out. */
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
