import type { Challan, GoodsReceiptNote, PurchaseOrder, SiteMaster, StockLedgerEntry } from '@/types';
import { subtractQty, sumQty } from './amounts';
import { TRANSPORT_SITE_ID, isTransportSite } from './transport-dept';

/**
 * What Head Office holds (Changes.pdf point 9), worked out from the records themselves so it cannot drift from them:
 *  in:  the opening stock the Director enters, receipts (GRNs) at Head Office, and receipts of in-house store POs;
 *  out: challans sent from Head Office (4.1, meaning (b): a transfer out of Head Office stock) and challans issued
 *       from the In-House Central Store.
 */

export const HEAD_OFFICE_SITE_ID = 'site-head-office';
/** "From" on a challan sent out of Head Office stock (Changes.pdf 4.1): first in the list. */
export const HEAD_OFFICE_FROM = 'Head Office (H.O.)';
/** The In-House Central Store, as the challan form names it. */
export const INHOUSE_STORE_VENDOR_ID = 'inhouse-central-store';
/** A stock row holding the opening stock the Director entered, as the first movement of its item. */
export const OPENING_STOCK_CATEGORY = 'Opening stock';

export interface StockMovement {
  date: string;
  kind: 'opening' | 'in' | 'out';
  qty: number;
  ref: string;
  detail: string;
}

export interface HeadOfficeItem {
  key: string;
  item: string;
  unit: string;
  inHand: number;
  lastReceipt?: string;
  movements: StockMovement[];
}

/**
 * The Head Office site(s): by id, by its code HO, or by its name. Transport Dept counts as Head Office: the T.D stock
 * IS the Head Office stock (client's note, decision A), so what T.D receives there is in it.
 */
export function headOfficeSiteIds(sites: Pick<SiteMaster, 'id' | 'code' | 'name'>[]): Set<string> {
  const ids = new Set([HEAD_OFFICE_SITE_ID, TRANSPORT_SITE_ID]);
  for (const s of sites) {
    if (s.code?.trim().toUpperCase() === 'HO' || /^head\s*office\b/i.test(s.name?.trim() ?? '') || isTransportSite(s.id, [s])) ids.add(s.id);
  }
  return ids;
}

/** Whether a challan sends goods out of Head Office stock or the in-house store. */
export function isHeadOfficeChallan(challan: Pick<Challan, 'site_from_id' | 'site_from_name' | 'vendor_id'>, hoIds: Set<string>): boolean {
  return hoIds.has(challan.site_from_id) || challan.site_from_name === HEAD_OFFICE_FROM || challan.vendor_id === INHOUSE_STORE_VENDOR_ID;
}

export const stockItemKey = (name: string) => name.toLowerCase().replace(/\s+/g, ' ').trim();

export function headOfficeStock({
  sites,
  grns,
  pos,
  challans,
  stock,
}: {
  sites: Pick<SiteMaster, 'id' | 'code' | 'name'>[];
  grns: GoodsReceiptNote[];
  pos: Pick<PurchaseOrder, 'id' | 'is_inhouse_store' | 'vendor_name'>[];
  challans: Challan[];
  stock: StockLedgerEntry[];
}): HeadOfficeItem[] {
  const hoIds = headOfficeSiteIds(sites);
  const items = new Map<string, HeadOfficeItem>();
  const itemFor = (name: string, unit = '') => {
    const key = stockItemKey(name);
    let item = items.get(key);
    if (!item) {
      item = { key, item: name.trim(), unit, inHand: 0, movements: [] };
      items.set(key, item);
    }
    if (!item.unit && unit) item.unit = unit;
    return item;
  };

  for (const row of stock) {
    if (!hoIds.has(row.site_id) || row.item_category !== OPENING_STOCK_CATEGORY || !(row.opening_stock > 0)) continue;
    itemFor(row.item_name, row.unit).movements.push({
      date: row.opening_date ?? row.updated_at,
      kind: 'opening',
      qty: row.opening_stock,
      ref: 'Opening stock',
      detail: row.opening_entered_by ? `entered by ${row.opening_entered_by}` : '',
    });
  }
  const inHousePOs = new Map(pos.filter((p) => p.is_inhouse_store).map((p) => [p.id, p]));
  for (const grn of grns) {
    const inHouse = inHousePOs.get(grn.po_id);
    if (!hoIds.has(grn.site_id) && !inHouse) continue;
    itemFor(grn.item_name, grn.unit).movements.push({
      date: grn.created_at,
      kind: 'in',
      qty: grn.qty_received,
      ref: grn.id,
      detail: `${grn.po_number}${inHouse?.vendor_name ? `, ${inHouse.vendor_name}` : ''}`,
    });
  }
  for (const challan of challans) {
    if (challan.status === 'Rejected' || !isHeadOfficeChallan(challan, hoIds)) continue;
    for (const line of challan.lines) {
      if (!(line.qty_sent_site > 0)) continue;
      itemFor(line.item_name).movements.push({
        date: challan.created_at ?? challan.date,
        kind: 'out',
        qty: line.qty_sent_site,
        ref: `Challan ${challan.challan_number}`,
        detail: `to ${challan.site_to_name}`,
      });
    }
  }

  return [...items.values()]
    .map((item) => {
      const movements = [...item.movements].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const received = sumQty(movements.filter((m) => m.kind !== 'out').map((m) => m.qty));
      const sent = sumQty(movements.filter((m) => m.kind === 'out').map((m) => m.qty));
      const receipts = movements.filter((m) => m.kind === 'in');
      return { ...item, movements, inHand: subtractQty(received, sent), lastReceipt: receipts.at(-1)?.date };
    })
    .sort((a, b) => a.item.localeCompare(b.item, 'en', { sensitivity: 'base' }));
}
