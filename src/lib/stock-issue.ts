import type { Challan, PurchaseOrder, SiteRequirement } from '@/types';
import { roundMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { acceptedQty, mergedItemKey, stockItemKey, stockLineCharge, type HeadOfficeItem } from './head-office-stock';
import { posOfRequirement } from './requirement-pos';

export { acceptedQty };

/**
 * Issuing from Head Office stock and serving a requirement both ways (T.D note, cases 1–3).
 */

/**
 * Who decides whether a stock challan is charged to the site (decision E, still open with the client): for now the
 * person issuing chooses Yes or No on every challan; there is no default. A rule replaces this one function.
 */
export function chargeToSiteDefault(): boolean | undefined {
  return undefined;
}

/** The rate a charged line starts from, and where it came from, shown beside it. Editable. */
export interface SuggestedRate {
  rate: number;
  source: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * The last purchase rate of an item: the newest issued PO line of that item, else the rate typed with its opening
 * stock. Undefined when neither exists: opening-stock items usually have no rate, so it must be typed.
 */
export function suggestedRate(
  itemName: string,
  pos: readonly Pick<PurchaseOrder, 'po_number' | 'status' | 'created_at' | 'items'>[],
  stockItem?: Pick<HeadOfficeItem, 'openingRate'>,
  aliases: Record<string, string> = {}
): SuggestedRate | undefined {
  const key = mergedItemKey(itemName, aliases);
  const lines = pos
    .filter((po) => po.status !== 'Cancelled' && po.status !== 'Pending Approval')
    .flatMap((po) => po.items.filter((l) => l.rate > 0 && mergedItemKey(l.item_name, aliases) === key).map((l) => ({ po, rate: l.rate })))
    .sort((a, b) => String(b.po.created_at).localeCompare(String(a.po.created_at)));
  const last = lines[0];
  if (last) return { rate: last.rate, source: `last bought on ${last.po.po_number}, ${day(last.po.created_at)}` };
  if (stockItem?.openingRate) return { rate: stockItem.openingRate, source: 'rate entered with the opening stock' };
  return undefined;
}

/**
 * The value a stock challan charges to its site (decision E): accepted quantity × rate, line by line, when "Charge to
 * site" is Yes; nothing when No. Never a payment, never owed to anyone.
 */
export function stockChallanValue(challan: Challan): number {
  if (!challan.stock_issue || !challan.charge_to_site) return 0;
  return roundMoney(sumMoney(challan.lines.map((l) => stockLineCharge(challan, l) ?? 0)));
}

/** "Charged from stock" per site: the value of the stock challans sent there with "Charge to site" Yes. */
export function chargedFromStockBySite(challans: readonly Challan[]): Map<string, number> {
  const bySite = new Map<string, number>();
  for (const challan of challans) {
    const value = stockChallanValue(challan);
    if (value > 0) bySite.set(challan.site_to_id, sumMoney([bySite.get(challan.site_to_id) ?? 0, value]));
  }
  return bySite;
}

export interface ServingLine {
  key: string;
  item: string;
  unit: string;
  asked: number;
  fromStock: number;
  ordered: number;
  /** Sent from stock, arrived short, and the site said the rest will not come (client 11 Dec, item 10b). */
  closedShort: number;
  left: number;
}

export interface Serving {
  /** One per typed line of the requirement (none for a photo or voice requirement). */
  lines: ServingLine[];
  stockChallans: Challan[];
  pos: PurchaseOrder[];
  complete: boolean;
  /** Why it is done: marked by someone, the issuer said all of it was sent, or every typed line is covered. */
  completeBy?: 'marked' | 'all-sent' | 'covered' | 'ordered';
}

const sameItem = (a: string, b: string, aliases: Record<string, string>) => {
  const x = mergedItemKey(a, aliases);
  const y = mergedItemKey(b, aliases);
  return x === y || (x.length > 2 && y.length > 2 && (x.includes(y) || y.includes(x)));
};

/**
 * How far a requirement has been served (case 3): per typed line, what was asked, sent from stock (as accepted at
 * site), ordered on its POs, and what is left. It is done once marked complete, once an issuer said a challan sent
 * all of it, or once every typed line is covered. A requirement with no typed lines is done by a PO too, as before.
 */
export function requirementServing(
  req: Pick<SiteRequirement, 'id' | 'po_id' | 'po_ids' | 'items' | 'served_complete_at'>,
  records: { challans: readonly Challan[]; pos: readonly PurchaseOrder[] },
  aliases: Record<string, string> = {}
): Serving {
  const stockChallans = records.challans.filter((c) => c.stock_issue && c.requirement_id === req.id);
  const pos = posOfRequirement(req, records.pos).filter((po) => po.status !== 'Cancelled');
  const sending = stockChallans.filter((c) => c.status !== 'Rejected');
  const lines: ServingLine[] = (req.items ?? [])
    .filter((l) => l.item_name?.trim() && l.quantity > 0)
    .map((l) => {
      const fromStock = sumQty(
        sending.flatMap((c) => c.lines.filter((cl) => sameItem(cl.item_name, l.item_name, aliases)).map((cl) => acceptedQty(c, cl)))
      );
      const ordered = sumQty(pos.flatMap((po) => po.items.filter((pl) => sameItem(pl.item_name, l.item_name, aliases)).map((pl) => pl.quantity)));
      // What arrived short and will not come: the line closes at what arrived (the rest is back in stock)
      const closedShort = sumQty(
        sending.flatMap((c) =>
          c.lines
            .filter((cl) => cl.short_choice === 'will_not_come' && sameItem(cl.item_name, l.item_name, aliases))
            .map((cl) => Math.max(0, subtractQty(cl.qty_sent_site, acceptedQty(c, cl))))
        )
      );
      return {
        key: stockItemKey(l.item_name),
        item: l.item_name,
        unit: l.unit,
        asked: l.quantity,
        fromStock,
        ordered,
        closedShort,
        left: Math.max(0, subtractQty(l.quantity, sumQty([fromStock, ordered, closedShort]))),
      };
    });
  const completeBy: Serving['completeBy'] = req.served_complete_at
    ? 'marked'
    : sending.some((c) => c.completes_requirement)
      ? 'all-sent'
      : lines.length > 0
        ? lines.every((l) => l.left <= 0)
          ? 'covered'
          : undefined
        : pos.length > 0
          ? 'ordered'
          : undefined;
  return { lines, stockChallans, pos, complete: Boolean(completeBy), completeBy };
}

/**
 * Whether an approved requirement still waits for a PO (the "PO pending" lists and badges). A requirement for T.D
 * waits until it is served (case 3); any other, until it has a PO, as before.
 */
export function awaitsOrder(
  req: SiteRequirement,
  isForTD: boolean,
  records: { challans: readonly Challan[]; pos: readonly PurchaseOrder[] },
  aliases: Record<string, string> = {}
): boolean {
  if (req.status !== 'Approved') return false;
  if (!isForTD) return !req.po_id;
  return !requirementServing(req, records, aliases).complete;
}
