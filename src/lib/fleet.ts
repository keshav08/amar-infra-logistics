import type { Challan, DieselConsumptionEntry, FleetVehicle, PurchaseOrder } from '@/types';
import { formatVehicleNumber } from './utils';
import { sortAZ } from './sort-az';

/** Normalizes a vehicle registration string (uppercase, trimmed, collapsed spaces). */
export function normalizeFleetNumber(raw: string): string {
  return formatVehicleNumber(raw).replace(/\s+/g, '');
}

/** Parses a bulk-pasted list of vehicle numbers (newlines, commas, tabs, semicolons) into deduplicated FleetVehicle rows. */
export function parseFleetBulkText(text: string): FleetVehicle[] {
  const seen = new Set<string>();
  const out: FleetVehicle[] = [];
  for (const part of text.split(/[\r\n,;\t]+/)) {
    const num = normalizeFleetNumber(part);
    if (!num || num.length < 4 || seen.has(num)) continue;
    seen.add(num);
    out.push({ id: `flt-${num.toLowerCase()}`, vehicle_number: num });
  }
  return sortAZ(out, (v) => v.vehicle_number);
}

/** Merges the Director's Fleet master list with any vehicles already recorded in POs, Challans, and Diesel logs, A–Z. */
export function fleetChoices(params: {
  master?: readonly FleetVehicle[];
  dieselLogs?: readonly Pick<DieselConsumptionEntry, 'vehicle_or_machine_id' | 'vehicle_name'>[];
  pos?: readonly Pick<PurchaseOrder, 'vehicle_number'>[];
  challans?: readonly Pick<Challan, 'vehicle_number'>[];
}): FleetVehicle[] {
  const byNum = new Map<string, FleetVehicle>();
  for (const v of params.master ?? []) {
    const num = normalizeFleetNumber(v.vehicle_number);
    if (num) byNum.set(num, { ...v, vehicle_number: num });
  }
  for (const d of params.dieselLogs ?? []) {
    const num = normalizeFleetNumber(d.vehicle_or_machine_id || '');
    if (num && !byNum.has(num)) {
      byNum.set(num, { id: `flt-${num.toLowerCase()}`, vehicle_number: num, label: d.vehicle_name });
    }
  }
  for (const p of params.pos ?? []) {
    for (const part of (p.vehicle_number ?? '').split(',')) {
      const num = normalizeFleetNumber(part);
      if (num && !byNum.has(num)) byNum.set(num, { id: `flt-${num.toLowerCase()}`, vehicle_number: num });
    }
  }
  for (const c of params.challans ?? []) {
    for (const part of (c.vehicle_number ?? '').split(',')) {
      const num = normalizeFleetNumber(part);
      if (num && !byNum.has(num)) byNum.set(num, { id: `flt-${num.toLowerCase()}`, vehicle_number: num });
    }
  }
  return sortAZ([...byNum.values()], (v) => v.vehicle_number);
}
