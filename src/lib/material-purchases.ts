import type { PurchaseOrder } from '@/types';
import { lineAmount, sumMoney, sumQty } from './amounts';
import { isCommittedPO, resolveMaterialCategory } from './finance';
import { poDateOf } from './step-dates';

/**
 * Past purchases of one material and who they were bought from, for the Director's Material wise screen (Karan,
 * 3 Dec: tap a material, see its old purchases and vendors). Amounts are the lines' own, before GST and freight.
 */

/** One line of a PO for the material. */
export interface MaterialPurchase {
  key: string;
  poId: string;
  poNumber: string;
  date: string;
  vendor: string;
  site: string;
  item: string;
  qty: number;
  unit: string;
  rate: number;
  amount: number;
}

export interface MaterialVendor {
  vendor: string;
  /** How many POs, not lines. */
  orders: number;
  /** What was bought, per unit: "30 MT, 12 Nos". */
  quantities: { unit: string; qty: number }[];
  amount: number;
  lastDate: string;
  /** The newest line: the item, and what it cost. */
  last: Pick<MaterialPurchase, 'item' | 'rate' | 'unit'>;
}

/** Every line ordered of the material, newest first. POs not issued yet, and cancelled ones, are left out. */
export function materialPurchases(pos: readonly PurchaseOrder[], category: string): MaterialPurchase[] {
  const wanted = category.toLowerCase();
  const rows: (MaterialPurchase & { at: string })[] = [];
  for (const po of pos) {
    if (!isCommittedPO(po)) continue;
    for (const line of po.items) {
      if (!(line.quantity > 0) || resolveMaterialCategory(line).toLowerCase() !== wanted) continue;
      rows.push({
        key: `${po.id}:${line.id}`,
        poId: po.id,
        poNumber: po.po_number,
        date: poDateOf(po),
        vendor: po.vendor_name,
        site: po.site_name,
        item: line.item_name,
        qty: line.quantity,
        unit: line.unit,
        rate: line.rate,
        amount: lineAmount(line.quantity, line.rate),
        at: po.created_at ?? '',
      });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at)).map(({ at: _at, ...row }) => row);
}

/** The vendors those purchases were from, the one bought from most first. */
export function materialVendors(purchases: readonly MaterialPurchase[]): MaterialVendor[] {
  const byVendor = new Map<string, MaterialPurchase[]>();
  for (const p of purchases) byVendor.set(p.vendor, [...(byVendor.get(p.vendor) ?? []), p]);
  return [...byVendor.entries()]
    .map(([vendor, rows]) => {
      // Newest first already, so the first row is the last purchase
      const [last] = rows;
      const units = [...new Set(rows.map((r) => r.unit))];
      return {
        vendor,
        orders: new Set(rows.map((r) => r.poId)).size,
        quantities: units.map((unit) => ({ unit, qty: sumQty(rows.filter((r) => r.unit === unit).map((r) => r.qty)) })),
        amount: sumMoney(rows.map((r) => r.amount)),
        lastDate: last.date,
        last: { item: last.item, rate: last.rate, unit: last.unit },
      };
    })
    .sort((a, b) => b.amount - a.amount || a.vendor.localeCompare(b.vendor));
}
