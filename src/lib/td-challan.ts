import type { Challan, ChallanLine, SiteRequirement } from '@/types';
import { subtractQty, sumQty } from './amounts';
import { sameItemName } from './past-rate';
import { requirementServing } from './stock-issue';
import type { DeliveryMatrixLine } from './finance';

/**
 * A T.D PO's challan (client 15 Dec, item 9). "Required" on such a challan was the PO's quantity, so when T.D bought
 * 5 for a site that needed 1 and sent the 1, the challan showed 4 still owed to the site AND 4 in stock. The site's
 * own need is typed per line ("Site needs"), and the two balances never overlap:
 *   outstanding to the site   = site needs − sent to the site (this challan and the PO's earlier ones)
 *   kept at Head Office       = received from the shop − sent to the site (this challan)
 * What the PO still owes from the vendor (ordered − received from the shop) is the PO's own figure, unchanged.
 */
/**
 * Any other PO's challan with a Requirement typed (Karan, 21 Dec evening): outstanding is what the requirement still
 * needs sent to site; stock stays what was received from the shop and not yet sent.
 */
export function requirementOutstanding(requirement: number, sentToSiteInAll: number): number {
  return Math.max(0, subtractQty(requirement, sentToSiteInAll));
}

/**
 * The part of a challan's goods bought over the requirement, which goes into the store's stock when the challan is
 * saved (Sunny, 24 Dec: 30 cones bought and taken, 9 needed and sent, so 21 into stock). Goods taken that the
 * requirement still needs stay on the PO for its next challan. Never more than the PO has left, so a quantity entered
 * twice on an older challan does not become stock.
 */
export function extraForStore(input: {
  requirement: number;
  /** The PO line before this challan. */
  row: Pick<DeliveryMatrixLine, 'ordered' | 'sent' | 'leftShop' | 'closedShort' | 'keptInStore'>;
  receivedBefore: number;
  receivedShop: number;
  sentSite: number;
}): number {
  const { requirement, row, receivedBefore, receivedShop, sentSite } = input;
  if (!(receivedShop > 0) && !(sentSite > 0)) return 0; // nothing of this line moves on the challan
  const stillNeeded = Math.max(0, subtractQty(requirement, sumQty([subtractQty(row.sent, row.keptInStore), row.closedShort, sentSite])));
  const held = subtractQty(sumQty([receivedBefore, receivedShop]), sumQty([row.leftShop, sentSite]));
  const leftOfPO = subtractQty(row.ordered, sumQty([row.sent, row.closedShort, sentSite]));
  return Math.max(0, subtractQty(Math.min(held, leftOfPO), stillNeeded));
}

export function tdChallanFigures(input: {
  siteNeeds: number;
  receivedShop: number;
  sentSite: number;
  /** Sent to the site on this PO line by earlier challans (not counting what they kept at Head Office). */
  sentToSiteBefore: number;
}): { outstanding: number; keptAtHeadOffice: number } {
  const sentInAll = sumQty([input.sentToSiteBefore, input.sentSite]);
  return {
    outstanding: Math.max(0, subtractQty(input.siteNeeds, sentInAll)),
    keptAtHeadOffice: Math.max(0, subtractQty(input.receivedShop, input.sentSite)),
  };
}

const sameLine = (a: Pick<ChallanLine, 'po_line_id' | 'item_name'>, b: Pick<ChallanLine, 'po_line_id' | 'item_name'>) =>
  a.po_line_id && b.po_line_id ? a.po_line_id === b.po_line_id : sameItemName(a.item_name, b.item_name);

/** What earlier challans of this PO sent on to the site for a line: refused challans do not count. */
export function sentToSiteBefore(
  challans: Pick<Challan, 'po_id' | 'status' | 'lines'>[],
  poId: string,
  line: Pick<ChallanLine, 'po_line_id' | 'item_name'>
): number {
  return sumQty(
    challans
      .filter((c) => c.po_id === poId && c.status !== 'Rejected')
      .flatMap((c) => c.lines)
      .filter((l) => sameLine(l, line))
      .map((l) => l.qty_sent_site)
  );
}

/** What earlier challans of this PO took from the shop for a line: refused challans do not count. */
export function receivedFromShopBefore(
  challans: Pick<Challan, 'po_id' | 'status' | 'lines'>[],
  poId: string,
  line: Pick<ChallanLine, 'po_line_id' | 'item_name'>
): number {
  return sumQty(
    challans
      .filter((c) => c.po_id === poId && c.status !== 'Rejected')
      .flatMap((c) => c.lines)
      .filter((l) => sameLine(l, line))
      .map((l) => l.qty_received_shop)
  );
}

/**
 * The "Requirement" (on a T.D PO's challan, "Site needs") a new challan line starts at: what an earlier challan of the PO said for the line, else the
 * requirement's typed quantity for the item, less what stock already sent of it (demo test, 23 Dec: 5 asked, 3 from
 * stock and 2 bought showed 3 outstanding), else undefined (empty, to be typed). `challans` are all the challans held:
 * the PO's own and the requirement's stock challans.
 */
export function defaultSiteNeeds(
  line: Pick<ChallanLine, 'po_line_id' | 'item_name'>,
  challans: Pick<Challan, 'po_id' | 'status' | 'lines'>[],
  poId: string,
  requirement?: (Pick<SiteRequirement, 'items'> & Partial<Pick<SiteRequirement, 'id'>>) | null,
  aliases: Record<string, string> = {}
): number | undefined {
  const said = challans
    .filter((c) => c.po_id === poId && c.status !== 'Rejected')
    .flatMap((c) => c.lines)
    .find((l) => sameLine(l, line) && (l.qty_site_needs !== undefined || l.qty_requirement !== undefined));
  if (said) return said.qty_site_needs ?? said.qty_requirement;
  const asked = (requirement?.items ?? []).find((it) => sameItemName(it.item_name ?? '', line.item_name));
  if (!asked || !(asked.quantity > 0)) return undefined;
  if (!requirement?.id) return asked.quantity;
  const served = requirementServing({ id: requirement.id, items: requirement.items }, { challans: challans as Challan[], pos: [] }, aliases).lines.filter((l) =>
    sameItemName(l.item, line.item_name)
  );
  // An item asked for on several lines (one per vehicle) is served as a whole, so its lines are counted together
  const stillWanted = subtractQty(sumQty(served.map((l) => l.asked)), sumQty([served[0]?.fromStock ?? 0, served[0]?.closedShort ?? 0]));
  return Math.min(asked.quantity, Math.max(0, stillWanted));
}
