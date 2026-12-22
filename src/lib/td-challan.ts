import type { Challan, ChallanLine, SiteRequirement } from '@/types';
import { subtractQty, sumQty } from './amounts';
import { sameItemName } from './past-rate';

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
 * requirement's typed quantity for the item, else undefined (empty, to be typed).
 */
export function defaultSiteNeeds(
  line: Pick<ChallanLine, 'po_line_id' | 'item_name'>,
  earlier: Pick<Challan, 'po_id' | 'status' | 'lines'>[],
  poId: string,
  requirement?: Pick<SiteRequirement, 'items'> | null
): number | undefined {
  const said = earlier
    .filter((c) => c.po_id === poId && c.status !== 'Rejected')
    .flatMap((c) => c.lines)
    .find((l) => sameLine(l, line) && (l.qty_site_needs !== undefined || l.qty_requirement !== undefined));
  if (said) return said.qty_site_needs ?? said.qty_requirement;
  const asked = (requirement?.items ?? []).find((it) => sameItemName(it.item_name ?? '', line.item_name));
  return asked && asked.quantity > 0 ? asked.quantity : undefined;
}
