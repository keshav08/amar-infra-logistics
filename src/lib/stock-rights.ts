import type { UserProfile } from '@/types';
import { mergedItemKey, type HeadOfficeItem } from './head-office-stock';
import { isTransportAccount, mayIssueFromStock } from './transport-dept';

/**
 * Who sees and issues which Head Office stock (Karan, 21 Dec evening voice note):
 *  - the T.D spare parts (the ~6,000 items Karan sent, tagged "T.D") are seen only by the Transport Department and
 *    issued only by a T.D account the Director ticked "Issues from stock" (Sandeep Chaudhary): "only you can issue
 *    from your stock, nobody else can";
 *  - a store outside T.D with that tick (Piyush's) issues only the other Head Office items, never T.D's; T.D still
 *    issues any Head Office item, as before;
 *  - the Director sees and issues all of it, as with every other step (decision C).
 * Nothing here names a person (decision B): it goes by the ticks on the Users screen.
 */
type Account = Pick<UserProfile, 'id' | 'role'> & Partial<UserProfile>;

/** Sees the T.D spare parts: the Director and T.D accounts. */
export function seesTDStock(u: Account | undefined | null): boolean {
  return Boolean(u && (u.role === 'director' || isTransportAccount(u)));
}

/** The Head Office items this account is shown: without T.D's spare parts unless it sees them. */
export function visibleStock<T extends Pick<HeadOfficeItem, 'td'>>(items: readonly T[], u: Account | undefined | null): T[] {
  return seesTDStock(u) ? [...items] : items.filter((i) => !i.td);
}

/** Whether this account may issue this item from Head Office stock. */
export function mayIssueItem(item: Pick<HeadOfficeItem, 'td'> | undefined, u: Account | undefined | null): boolean {
  if (!u || !mayIssueFromStock(u)) return false;
  if (u.role === 'director' || isTransportAccount(u)) return true;
  return !item?.td;
}

/** The items this account may issue: all for T.D (as before) and the Director, all but T.D's for another store. */
export function issuableStock<T extends Pick<HeadOfficeItem, 'td'>>(items: readonly T[], u: Account | undefined | null): T[] {
  return items.filter((i) => mayIssueItem(i, u));
}

/** The first line this account may not send from Head Office stock, with why; undefined when all may go. */
export function wrongStoreLine(
  items: readonly HeadOfficeItem[],
  lines: readonly { item_name: string; qty_sent_site?: number }[],
  u: Account | undefined | null,
  aliases: Record<string, string> = {}
): string | undefined {
  if (!u) return undefined;
  for (const line of lines) {
    if (line.qty_sent_site !== undefined && !(line.qty_sent_site > 0)) continue; // sends nothing
    const item = items.find((i) => i.key === mergedItemKey(line.item_name, aliases));
    if (!item) continue; // not in hand: the quantity check refuses it with the figure
    if (!mayIssueItem(item, u)) return wrongStoreMessage(line.item_name, Boolean(item.td));
  }
  return undefined;
}

export function wrongStoreMessage(itemName: string, td: boolean): string {
  return td
    ? `${itemName} is Transport Department stock: only the Transport Department issues it.`
    : `${itemName} cannot be issued from Head Office stock by this account.`;
}
