import type { Challan, GoodsReceiptNote, POLineItem, PurchaseOrder, SiteMaster } from '@/types';
import { lineAmount, lineValueAt, subtractMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { poLineOf, pricedLinesOf, resolveMaterialCategory } from './finance';
import { HEAD_OFFICE_SITE_ID, acceptedQty, headOfficeSiteIds, stockLineCharge } from './head-office-stock';

/**
 * What each site spent, line by line: the one source for Home's Sites view, a site's drill-down, the Materials split
 * and the spend chart.
 *  - A PO's lines count at the PO's site, except what came off them into Head Office stock (T.D case 2, a balance
 *    kept from the challan; or "Receive into stock"): that part counts at the Head Office site that holds it, so a
 *    site does not pay for what Head Office kept.
 *  - A challan out of Head Office stock with "Charge to site" Yes counts at the site it went to, as "from stock":
 *    the quantity the site accepted at the challan's rate (T.D note, decision E).
 * A PO's parts always add up to its grand total, so the sites together still match what was committed; what Head
 * Office stock charged out comes on top of that.
 */
export interface SpendLine {
  siteId: string;
  itemName: string;
  category: string;
  unit: string;
  qty: number;
  rate: number;
  /** Quantity × rate, before GST and charges: the drill-down's and the Materials tab's figure. */
  base: number;
  /** With GST and the line's share of freight and charges: the site's spend. */
  amount: number;
  /**
   * po: a PO line at the PO's site; kept: the part of a PO line held in Head Office stock; stock: charged from Head
   * Office stock; rest: what of a PO's grand total its lines do not carry (rounding, an old PO's odd totals), at its site.
   */
  source: 'po' | 'kept' | 'stock' | 'rest';
  /** The PO number, or the challan number of an issue from stock. */
  ref: string;
  date: string;
  po?: PurchaseOrder;
  line?: POLineItem;
  challan?: Challan;
}

/**
 * The spend lines of these POs and challans. Pass the POs and challans of the period; the GRNs are all of them, since
 * what came into stock off a PO belongs to the PO's date whenever it arrived.
 */
export function siteSpendLines({
  pos,
  grns,
  challans,
  sites,
}: {
  pos: readonly PurchaseOrder[];
  grns: readonly GoodsReceiptNote[];
  challans: readonly Challan[];
  sites: readonly Pick<SiteMaster, 'id' | 'code' | 'name'>[];
}): SpendLine[] {
  const hoIds = headOfficeSiteIds([...sites]);
  const out: SpendLine[] = [];

  for (const po of pos) {
    // What came off this PO into Head Office stock: by PO line, then by the Head Office site holding it
    const intoStock = new Map<string, Map<string, number>>();
    if (!hoIds.has(po.site_id)) {
      for (const grn of grns) {
        if (grn.po_id !== po.id || !(grn.qty_received > 0)) continue;
        const kept = Boolean(grn.kept_from_challan_id);
        if (!kept && !hoIds.has(grn.site_id)) continue;
        const line = poLineOf(po, grn.item_name, grn.po_line_id);
        if (!line) continue;
        const holder = hoIds.has(grn.site_id) ? grn.site_id : HEAD_OFFICE_SITE_ID;
        const bySite = intoStock.get(line.id) ?? new Map<string, number>();
        bySite.set(holder, sumQty([bySite.get(holder), grn.qty_received]));
        intoStock.set(line.id, bySite);
      }
    }

    const priced = pricedLinesOf(po);
    const linesFrom = out.length;
    po.items.forEach((item, i) => {
      const pricedLine = priced[i] ?? item;
      const category = resolveMaterialCategory(item);
      const common = { itemName: item.item_name, category, unit: item.unit, rate: item.rate, ref: po.po_number, date: po.created_at, po, line: item };
      // Each part is valued as the step from what came before it, so a line's parts add up to exactly its value
      let held = 0;
      for (const [siteId, qty] of intoStock.get(item.id) ?? []) {
        const part = Math.min(qty, subtractQty(item.quantity, held));
        if (!(part > 0)) continue;
        const upTo = sumQty([held, part]);
        out.push({
          ...common,
          siteId,
          qty: part,
          base: subtractMoney(lineAmount(upTo, item.rate), lineAmount(held, item.rate)),
          amount: subtractMoney(lineValueAt(pricedLine, upTo), lineValueAt(pricedLine, held)),
          source: 'kept',
        });
        held = upTo;
      }
      out.push({
        ...common,
        siteId: po.site_id,
        qty: subtractQty(item.quantity, held),
        base: subtractMoney(item.amount, lineAmount(held, item.rate)),
        amount: subtractMoney(lineValueAt(pricedLine, item.quantity), lineValueAt(pricedLine, held)),
        source: 'po',
      });
    });
    const rest = subtractMoney(po.grand_total, sumMoney(out.slice(linesFrom).map((l) => l.amount)));
    if (rest !== 0) {
      out.push({ siteId: po.site_id, itemName: '', category: '', unit: '', qty: 0, rate: 0, base: 0, amount: rest, source: 'rest', ref: po.po_number, date: po.created_at, po });
    }
  }

  for (const challan of challans) {
    if (!challan.stock_issue || !challan.charge_to_site) continue;
    for (const line of challan.lines) {
      const amount = stockLineCharge(challan, line) ?? 0;
      if (!(amount > 0)) continue;
      out.push({
        siteId: challan.site_to_id,
        itemName: line.item_name,
        category: resolveMaterialCategory({ item_name: line.item_name }),
        unit: line.unit ?? '',
        qty: acceptedQty(challan, line),
        rate: line.rate ?? 0,
        base: amount,
        amount,
        source: 'stock',
        ref: challan.challan_number,
        date: challan.created_at ?? challan.date,
        challan,
      });
    }
  }
  return out;
}

export interface SiteSpend {
  /** Everything the site spent: its POs (less what Head Office kept), Head Office's share of others' POs, and stock charged to it. */
  spend: number;
  /** Of which charged from Head Office stock. */
  fromStock: number;
  /** Of which what this site (Head Office) kept off other sites' POs. */
  keptFromPOs: number;
}

/** Each site's spend, from its spend lines. */
export function spendBySite(lines: readonly SpendLine[]): Map<string, SiteSpend> {
  const bySite = new Map<string, SiteSpend>();
  for (const l of lines) {
    const row = bySite.get(l.siteId) ?? { spend: 0, fromStock: 0, keptFromPOs: 0 };
    row.spend = sumMoney([row.spend, l.amount]);
    if (l.source === 'stock') row.fromStock = sumMoney([row.fromStock, l.amount]);
    if (l.source === 'kept') row.keptFromPOs = sumMoney([row.keptFromPOs, l.amount]);
    bySite.set(l.siteId, row);
  }
  return bySite;
}
