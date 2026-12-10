import type { Challan, GoodsReceiptNote, PurchaseOrder, SiteMaster, StockLedgerEntry } from '@/types';
import { formatQty } from '@/lib/amounts';
import { headOfficeSiteIds, headOfficeStock, overIssueMessage, overIssued, takesFromHeadOfficeStock } from '@/lib/head-office-stock';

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
export function stockRefusals(records: StockRecords, newChallans: Challan[]): Map<string, string> {
  const refusals = new Map<string, string>();
  const accepted: Challan[] = [];
  for (const challan of newChallans) {
    const items = headOfficeStock({ ...records, challans: [...records.challans.filter((c) => c.id !== challan.id), ...accepted] });
    const over = overIssued(items, challan.lines ?? [], records.aliases);
    if (over) refusals.set(challan.id, overIssueMessage(over, formatQty));
    else accepted.push(challan);
  }
  return refusals;
}
