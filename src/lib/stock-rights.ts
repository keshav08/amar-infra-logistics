import type { UserProfile } from '@/types';
import { stockItemOf, storeOfRow, type HeadOfficeItem, type StoreId } from './head-office-stock';
import { mayIssueFromStock, storeOfAccount } from './transport-dept';

/**
 * Who sees and issues which Head Office stock. T.D, the mess and the main store (Piyush Sir's) each have their own
 * (Karan, 21 Dec evening voice note; Sunny, 23 Dec): an account sees and issues its own store's items only, and
 * issues only with "Issues from stock" ticked. The Director sees and issues all of it (decision C), and a view-only
 * account sees all of it. Nothing here names a person (decision B): it goes by the ticks on the Users screen.
 */
type Account = Pick<UserProfile, 'id' | 'role'> & Partial<UserProfile>;

/** Sees this store's stock: its own accounts, the Director and a view-only account. */
export function seesStore(store: StoreId, u: Account | undefined | null): boolean {
  if (!u) return false;
  const own = storeOfAccount(u);
  return own === undefined || own === store;
}

/** Keeps this store: receives its goods and issues them. T.D's is any T.D account; the others, one that issues from stock. */
export function keepsStore(store: StoreId, u: Account | undefined | null): boolean {
  if (!u) return false;
  return storeOfAccount(u) === store && (store === 'T.D' || mayIssueFromStock(u));
}

/** Sees the T.D spare parts. */
export const seesTDStock = (u: Account | undefined | null): boolean => seesStore('T.D', u);

/** The Head Office items this account is shown: its own store's. */
export function visibleStock<T extends Pick<HeadOfficeItem, 'store'>>(items: readonly T[], u: Account | undefined | null): T[] {
  return items.filter((i) => seesStore(i.store, u));
}

/** The opening stock and count rows this account is shown. */
export function visibleRows<T extends Parameters<typeof storeOfRow>[0]>(rows: readonly T[], u: Account | undefined | null): T[] {
  return rows.filter((r) => seesStore(storeOfRow(r), u));
}

/** Whether this account may issue this item from Head Office stock. */
export function mayIssueItem(item: Pick<HeadOfficeItem, 'store'>, u: Account | undefined | null): boolean {
  return Boolean(u && mayIssueFromStock(u) && seesStore(item.store, u));
}

/** The items this account may issue: its own store's, all of them for the Director. */
export function issuableStock<T extends Pick<HeadOfficeItem, 'store'>>(items: readonly T[], u: Account | undefined | null): T[] {
  return items.filter((i) => mayIssueItem(i, u));
}

/** The lines of a new challan, each saying the store it comes from: the account's own, or where the Director's item is. */
export function withStores<L extends { item_name: string; stock_store?: StoreId }>(
  items: readonly HeadOfficeItem[],
  lines: readonly L[],
  u: Account | undefined | null,
  aliases: Record<string, string> = {}
): L[] {
  const own = storeOfAccount(u);
  return lines.map((l) => {
    const store = l.stock_store ?? own ?? stockItemOf(items, l.item_name, aliases)?.store;
    return store ? { ...l, stock_store: store } : l;
  });
}

/** The first line this account may not send from Head Office stock, with why; undefined when all may go. */
export function wrongStoreLine(
  items: readonly HeadOfficeItem[],
  lines: readonly { item_name: string; qty_sent_site?: number; stock_store?: StoreId }[],
  u: Account | undefined | null,
  aliases: Record<string, string> = {}
): string | undefined {
  if (!u) return undefined;
  const own = storeOfAccount(u);
  for (const line of lines) {
    if (line.qty_sent_site !== undefined && !(line.qty_sent_site > 0)) continue; // sends nothing
    // Unless the line names its store: the account's own when it has the item, else whichever store does
    const inOwn = own && stockItemOf(items, line.item_name, aliases, own);
    const store = line.stock_store ?? (inOwn ? own : stockItemOf(items, line.item_name, aliases)?.store);
    if (!store) continue; // in no store: the quantity check refuses it with the figure
    if (!mayIssueItem({ store }, u)) return wrongStoreMessage(line.item_name, store);
  }
  return undefined;
}

const STORE_OWNER: Record<StoreId, string> = { 'T.D': 'Transport Department', Mess: 'mess', Main: 'main store' };

export function wrongStoreMessage(itemName: string, store: StoreId): string {
  return store === 'Main'
    ? `${itemName} is main store stock: this account does not issue it.`
    : `${itemName} is ${STORE_OWNER[store]} stock: only the ${STORE_OWNER[store]} issues it.`;
}
