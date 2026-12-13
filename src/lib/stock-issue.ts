import type { Challan, PurchaseOrder, SiteRequirement } from '@/types';
import { formatQty, subtractQty, sumQty } from './amounts';
import { acceptedQty, mergedItemKey, stockItemKey, type HeadOfficeItem } from './head-office-stock';
import { posOfRequirement } from './requirement-pos';

export { acceptedQty };

/**
 * Issuing from Head Office stock and serving a requirement both ways (T.D note, cases 1–3).
 */

/**
 * What "Issue from stock" lists to pick from (client 11 Dec, item 2.2): every item in hand, A to Z, without those
 * already on the challan, narrowed by the search.
 */
export function stockPickList<I extends Pick<HeadOfficeItem, 'key' | 'item' | 'inHand'>>(stock: readonly I[], picked: readonly string[], query: string): I[] {
  const q = query.trim().toLowerCase();
  const taken = new Set(picked);
  return stock
    .filter((i) => i.inHand > 0 && !taken.has(i.key) && (!q || i.item.toLowerCase().includes(q)))
    .sort((a, b) => a.item.localeCompare(b.item, 'en', { sensitivity: 'base', numeric: true }));
}

/**
 * What a requirement still needs once a stock challan is saved (item 2.3), for "Raise PO for the rest": "45 Nos QA
 * Tyre 1112 and 49.25 Nos QA Tube 1112". Empty when nothing typed is left.
 */
export function stillToFind(lines: readonly Pick<ServingLine, 'item' | 'unit' | 'left'>[]): string {
  const parts = lines.filter((l) => l.left > 0).map((l) => `${formatQty(l.left)} ${l.unit} ${l.item}`.replace(/\s+/g, ' ').trim());
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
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
