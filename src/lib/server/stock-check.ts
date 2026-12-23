import type { Challan, GoodsReceiptNote, PurchaseOrder, SiteMaster, StockLedgerEntry, UserProfile } from '@/types';
import { withStores, wrongStoreLine } from '@/lib/stock-rights';
import { formatQty } from '@/lib/amounts';
import {
  OPENING_STOCK_CATEGORY,
  headOfficeSiteIds,
  headOfficeStock,
  openingStockOf,
  openingTakenMessage,
  overIssueMessage,
  overIssued,
  stockChangeWithout,
  stockDeleteProblem,
  storeOfRow,
  takesFromHeadOfficeStock,
} from '@/lib/head-office-stock';

type Rec = Record<string, unknown> & { id?: unknown };

/** The stored records Head Office stock is worked out from, as the server reads them. */
export interface StockRecords {
  sites: SiteMaster[];
  grns: GoodsReceiptNote[];
  pos: PurchaseOrder[];
  challans: Challan[];
  stock: StockLedgerEntry[];
  aliases?: Record<string, string>;
}

/** Whether a record sent to the sync route is a new challan out of Head Office stock. */
export function isNewStockChallan(collection: string, record: Rec, existing: Rec | undefined, challansCollection: string): boolean {
  if (collection !== challansCollection || existing || record.deleted_at) return false;
  const lines = Array.isArray(record.lines) ? record.lines : [];
  return (
    lines.length > 0 &&
    takesFromHeadOfficeStock(
      { site_from_id: String(record.site_from_id ?? ''), site_from_name: String(record.site_from_name ?? ''), vendor_id: String(record.vendor_id ?? '') },
      headOfficeSiteIds([])
    )
  );
}

/**
 * The same check the challan form and the store make (T.D note: "a challan can't send more than is in hand"), on the
 * server, against the stored records. New challans are taken in the order sent, so two in one batch add up. Returns
 * the refusal, with the quantity in hand, of each challan that would send more.
 */
export function stockRefusals(records: StockRecords, newChallans: Challan[], user?: Pick<UserProfile, 'id' | 'role'> & Partial<UserProfile>): Map<string, string> {
  const refusals = new Map<string, string>();
  const accepted: Challan[] = [];
  for (const challan of newChallans) {
    const items = headOfficeStock({ ...records, challans: [...records.challans.filter((c) => c.id !== challan.id), ...accepted] });
    // T.D's spare parts only by T.D, a store's items only by that store (Karan, 21 Dec evening)
    const lines = user ? withStores(items, challan.lines ?? [], user, records.aliases) : (challan.lines ?? []);
    const wrong = user ? wrongStoreLine(items, challan.lines ?? [], user, records.aliases) : undefined;
    const over = overIssued(items, lines, records.aliases);
    if (wrong) refusals.set(challan.id, wrong);
    else if (over) refusals.set(challan.id, overIssueMessage(over, formatQty));
    else accepted.push(challan);
  }
  return refusals;
}

/** Whether a record sent to the sync route is a new opening stock entry. */
export function isNewOpeningStock(collection: string, record: Rec, existing: Rec | undefined, stockCollection: string): boolean {
  return collection === stockCollection && !existing && !record.deleted_at && record.item_category === OPENING_STOCK_CATEGORY;
}

/**
 * Opening stock is entered once per item (T.D note, decision G): a new entry for an item that already has one, stored
 * or earlier in the same batch, is refused with the figure already entered.
 */
export function openingRefusals(records: StockRecords, newRows: StockLedgerEntry[]): Map<string, string> {
  const refusals = new Map<string, string>();
  const hoIds = headOfficeSiteIds(records.sites);
  const accepted: StockLedgerEntry[] = [];
  for (const row of newRows) {
    if (!hoIds.has(row.site_id)) continue;
    const earlier = openingStockOf([...records.stock, ...accepted], row.item_name, hoIds, records.aliases, row.id, storeOfRow(row));
    if (earlier) refusals.set(row.id, openingTakenMessage(earlier, formatQty));
    else accepted.push(row);
  }
  return refusals;
}

/** A record a sync batch deletes, with the entry its delete started from ("kind|id"). */
export interface DeletingRecord {
  collection: string;
  id: string;
  root: string;
}

/**
 * The same refusal the delete dialog gives (QA 1112, T17), on the server: a delete whose GRNs and challans would
 * leave Head Office having sent out stock it never held is refused, every record of it, so no half of it is saved.
 * Returns the refusal of each such record, keyed "collection|id".
 */
export function deleteStockRefusals(records: StockRecords, deleting: readonly DeletingRecord[], collections: { grns: string; challans: string }): Map<string, string> {
  const refusals = new Map<string, string>();
  for (const root of new Set(deleting.map((d) => d.root))) {
    const group = deleting.filter((d) => d.root === root);
    const grns = new Set(group.filter((d) => d.collection === collections.grns).map((d) => d.id));
    const challans = new Set(group.filter((d) => d.collection === collections.challans).map((d) => d.id));
    if (grns.size === 0 && challans.size === 0) continue;
    const problem = stockDeleteProblem(stockChangeWithout(records, { grns, challans }), formatQty);
    if (problem) group.forEach((d) => refusals.set(`${d.collection}|${d.id}`, problem));
  }
  return refusals;
}
