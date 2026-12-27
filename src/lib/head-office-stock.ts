import type { Challan, GoodsReceiptNote, PurchaseOrder, SiteMaster, StockLedgerEntry } from '@/types';
import { roundQty, subtractQty, sumQty } from './amounts';
import { TD_PERSON_ID, TRANSPORT_SITE_ID, isTransportSite } from './transport-dept';

/**
 * What Head Office holds (Changes.pdf point 9), worked out from the records themselves so it cannot drift from them.
 * The Transport Department's stock IS this stock (T.D note, decision A), and Transport Dept counts as Head Office.
 *  in:  the opening stock, receipts (GRNs) at Head Office or Transport Dept, receipts of in-house store POs, and the
 *       part of a PO challan kept in stock (T.D case 2);
 *  out: challans sent from Head Office (4.1, meaning (b), and T.D's issues from stock, case 1) and challans issued
 *       from the In-House Central Store;
 *  back: what a site refused (a rejected challan) or did not get (short on receipt) goes back into stock.
 */

export const HEAD_OFFICE_SITE_ID = 'site-head-office';
/** "From" on a challan sent out of Head Office stock (Changes.pdf 4.1): first in the list. */
export const HEAD_OFFICE_FROM = 'Head Office (H.O.)';
/** The In-House Central Store, as the challan form names it. */
export const INHOUSE_STORE_VENDOR_ID = 'inhouse-central-store';
export const INHOUSE_STORE_NAME = 'In-House Central Store';
/** The "vendor" of a challan issued from Head Office stock (T.D case 1): no party, no PO. */
export const HEAD_OFFICE_STOCK_VENDOR_ID = 'head-office-stock';
/** A stock row holding the opening stock, as the first movement of its item. */
export const OPENING_STOCK_CATEGORY = 'Opening stock';
/** A stock row holding a count's adjustment (client 15 Dec, item 4). */
export const STOCK_COUNT_CATEGORY = 'Stock count';
/**
 * A physical-count row written by the 17 Dec interim build (feat/karan-dec16-enhancements), which the demo ran for a
 * few hours: read as a count adjustment so nothing entered then is lost. New counts use STOCK_COUNT_CATEGORY.
 */
export const LEGACY_STOCK_ADJUSTMENT_CATEGORY = 'Stock adjustment';
/** Why a count differs from the book; "Other" needs a note. */
export const STOCK_COUNT_REASONS = ['Count difference', 'Damaged', 'Lost', 'Found', 'Wrong entry earlier', 'Other'] as const;

/** `count`: a stock count's adjustment, its qty signed (−10 when 10 fewer were counted than the book held). */
export type StockMovementKind = 'opening' | 'in' | 'kept' | 'out' | 'returned' | 'count';

export interface StockMovement {
  date: string;
  kind: StockMovementKind;
  qty: number;
  ref: string;
  detail: string;
  /** The site an issue went to or came back from, by its code ("OD-01"), for the item's trail (client 11 Dec, item 2.5). */
  site?: string;
  /** What a movement rests on: the PO of a receipt, the challan a balance was kept from, who entered the opening stock. */
  source?: string;
}

/**
 * The stores inside Head Office, each with its own stock (Sunny, 23 Dec: "T.D, Mess and Piyush" each have their own):
 * the Transport Department's, the mess's, and the main store (Piyush Sir's). The same item in two stores is two items.
 */
export type StoreId = 'T.D' | 'Mess' | 'Main';
export const STORES: readonly StoreId[] = ['Main', 'T.D', 'Mess'];
/** Each with whose it is, so it reads as the same store as its list on the Stock page (Karan, 26 Dec evening). */
export const STORE_NAME: Record<StoreId, string> = { 'T.D': 'Transport Department store', Mess: 'Mess store (Anay Sir)', Main: 'Main store (Piyush Sir)' };
/** The short names, for a table's column and for the views the Auditor keeps. */
export const STORE_SHORT: Record<StoreId, string> = { 'T.D': 'T.D store', Mess: 'Mess store', Main: 'Main store' };
export const isStoreId = (v: unknown): v is StoreId => typeof v === 'string' && (STORES as readonly string[]).includes(v);

/** An item's key in one store: the main store's is the item's own key, the others add the store. */
export const storeItemKey = (nameKey: string, store: StoreId): string => (store === 'Main' ? nameKey : `${nameKey}@${store}`);

/** The store an opening stock or count row belongs to: its list, or the main store when it has none. */
export const storeOfRow = (row: Pick<StockLedgerEntry, 'stock_group'>): StoreId => (isStoreId(row.stock_group) ? row.stock_group : 'Main');

const isMessCategory = (category?: string | null) => /\bmess\b/i.test(category ?? '');

type StorePO = Pick<PurchaseOrder, 'id' | 'is_inhouse_store' | 'vendor_name'> & Partial<Pick<PurchaseOrder, 'items' | 'purchase_person_id' | 'material' | 'stock_store'>>;

/**
 * The store a receipt went into. New receipts say so; an older one is read from what it was: received at Transport
 * Dept, kept from a T.D challan or bought by T.D is T.D's, a mess item is the mess's, the rest the main store's.
 */
export function storeOfReceipt(grn: Pick<GoodsReceiptNote, 'site_id' | 'item_name' | 'po_line_id' | 'kept_from_challan_id' | 'stock_store'>, po: StorePO | undefined, sites: Pick<SiteMaster, 'id' | 'code' | 'name'>[]): StoreId {
  if (grn.stock_store) return grn.stock_store;
  if (po?.stock_store) return po.stock_store;
  if (isTransportSite(grn.site_id, sites) || grn.kept_from_challan_id || po?.purchase_person_id === TD_PERSON_ID) return 'T.D';
  const line = po?.items?.find((l) => (grn.po_line_id ? l.id === grn.po_line_id : l.item_name === grn.item_name));
  return isMessCategory(line?.category ?? po?.material) ? 'Mess' : 'Main';
}

export interface HeadOfficeItem {
  /** One per item and store (storeItemKey). */
  key: string;
  /** The item's key by name alone, the same in every store. */
  nameKey: string;
  store: StoreId;
  item: string;
  unit: string;
  inHand: number;
  lastReceipt?: string;
  /** The rate typed with the opening stock, if any. */
  openingRate?: number;
  /** The item has opening stock (so a missing rate can be pointed out). */
  hasOpening?: boolean;
  /** A Transport Department item: its opening stock was entered as T.D's, or T.D received it at Transport Dept. */
  td?: boolean;
  movements: StockMovement[];
}

/** The store an opening stock row is entered for: T.D's spare parts carry this group. */
export const TD_STOCK_GROUP = 'T.D';

/** Whether a movement adds to stock (a count's signed qty is added as it is). */
export const addsToStock = (kind: StockMovementKind) => kind !== 'out';

/** What a movement does to the balance: + in, − out. */
export const signedQty = (m: Pick<StockMovement, 'kind' | 'qty'>): number => (addsToStock(m.kind) ? m.qty : -m.qty);
/** The In and Out columns of a movement: a count that lowers the stock shows under Out. */
export const inOutOf = (m: Pick<StockMovement, 'kind' | 'qty'>): { in: number; out: number } => {
  const q = signedQty(m);
  return q >= 0 ? { in: q, out: 0 } : { in: 0, out: -q };
};

/** A movement's moment, as a number: a bare date ("2026-12-11") and a full time compare as times (QA 1312, D3). */
const momentOf = (date: string) => {
  const t = Date.parse(date);
  return Number.isNaN(t) ? 0 : t;
};

/**
 * The order the stock card counts movements in: the opening stock first, then by the moment each happened, and of
 * movements at the same moment, receipts before issues, so the trail does not dip below what was there
 * (QA 1312, D3).
 */
export function movementOrder(a: Pick<StockMovement, 'kind' | 'date'>, b: Pick<StockMovement, 'kind' | 'date'>): number {
  return (
    Number(b.kind === 'opening') - Number(a.kind === 'opening') ||
    momentOf(a.date) - momentOf(b.date) ||
    tieRank(a.kind) - tieRank(b.kind)
  );
}

/**
 * At the same moment: receipts before issues. What came back from an issue keeps its place after the issue (it is
 * listed with it, and cannot come back before it went).
 */
const tieRank = (kind: StockMovementKind) => (kind === 'out' || kind === 'returned' ? 1 : 0);

/** What each movement is called on the stock card and in its exports (T.D note 2). */
export const MOVEMENT_LABEL: Record<StockMovementKind, string> = {
  opening: 'Opening stock',
  in: 'Received',
  kept: 'Kept from challan',
  out: 'Sent to site',
  returned: 'Back from site',
  count: 'Count adjustment',
};

/** An item's movements, oldest first, each with the quantity in hand after it. */
export function withBalance(movements: readonly StockMovement[]): (StockMovement & { balance: number })[] {
  let balance = 0;
  return movements.map((m) => {
    balance = addsToStock(m.kind) ? sumQty([balance, m.qty]) : subtractQty(balance, m.qty);
    return { ...m, balance };
  });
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

/**
 * A challan out of Head Office stock that only T.D may make and that cannot send more than is in hand: From Head
 * Office (4.1, and T.D's issues, case 1). The In-House Central Store's own challans keep their own rules.
 */
export function takesFromHeadOfficeStock(challan: Pick<Challan, 'site_from_id' | 'site_from_name' | 'vendor_id'>, hoIds: Set<string>): boolean {
  if (challan.vendor_id === INHOUSE_STORE_VENDOR_ID) return false;
  return hoIds.has(challan.site_from_id) || challan.site_from_name === HEAD_OFFICE_FROM;
}

/**
 * One item, however it was typed: case and spaces do not matter, nor spaces around - . / , ( ) ×, so "Tyre 10.00-20",
 * "tyre 10.00 - 20" and "TYRE  10.00-20" are the same item. The Director merges what this cannot tell (aliases).
 */
export const stockItemKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*([-./,()×*])\s*/g, '$1')
    .trim();

/** The item key after the Director's merges: an alias points at the item it was merged into. */
export function mergedItemKey(name: string, aliases: Record<string, string> = {}): string {
  let key = stockItemKey(name);
  for (let i = 0; i < 5 && aliases[key]; i++) key = aliases[key];
  return key;
}

/** What a stock line counts for: what the site accepted once received, all of it while on its way, none if refused. */
export function acceptedQty(challan: Pick<Challan, 'status'>, line: Pick<Challan['lines'][number], 'qty_sent_site' | 'qty_received_site'>): number {
  if (challan.status === 'Rejected') return 0;
  if ((challan.status === 'Received' || challan.status === 'Discrepancy') && line.qty_received_site !== undefined) return line.qty_received_site;
  return line.qty_sent_site;
}

/** What came back to stock from a challan line: all of it if the site rejected it, else what the site did not get. */
export function challanLineReturn(challan: Pick<Challan, 'status'>, line: Pick<Challan['lines'][number], 'qty_sent_site' | 'qty_received_site'>): number {
  if (challan.status === 'Rejected') return line.qty_sent_site;
  if ((challan.status === 'Received' || challan.status === 'Discrepancy') && line.qty_received_site !== undefined) {
    return Math.max(0, subtractQty(line.qty_sent_site, line.qty_received_site));
  }
  return 0;
}

export function headOfficeStock({
  sites,
  grns,
  pos,
  challans,
  stock,
  aliases = {},
}: {
  sites: Pick<SiteMaster, 'id' | 'code' | 'name'>[];
  grns: GoodsReceiptNote[];
  pos: StorePO[];
  challans: Challan[];
  stock: StockLedgerEntry[];
  aliases?: Record<string, string>;
}): HeadOfficeItem[] {
  const hoIds = headOfficeSiteIds(sites);
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name;
  const siteCode = (id: string) => sites.find((s) => s.id === id)?.code;
  const items = new Map<string, HeadOfficeItem>();
  // Stores that held an item before each store had its own stock: an older challan, which names no store, drew on these
  const older = new Map<string, Set<StoreId>>();
  const itemFor = (name: string, unit: string | undefined, store: StoreId, fromBefore = false) => {
    const nameKey = mergedItemKey(name, aliases);
    const key = storeItemKey(nameKey, store);
    let item = items.get(key);
    if (!item) {
      item = { key, nameKey, store, item: name.trim(), unit: unit ?? '', inHand: 0, movements: [], ...(store === 'T.D' ? { td: true } : {}) };
      items.set(key, item);
    }
    if (!item.unit && unit) item.unit = unit;
    // A merged item goes by the name of the item it joined
    if (stockItemKey(name) === nameKey && stockItemKey(item.item) !== nameKey) item.item = name.trim();
    if (fromBefore) older.set(nameKey, (older.get(nameKey) ?? new Set()).add(store));
    return item;
  };
  const held = (item: HeadOfficeItem) => sumQty(item.movements.map(signedQty));
  /** The store an older challan line came from: the one that held the item then; of two, the first with enough. */
  const storeOfOlderLine = (name: string, qty: number): StoreId => {
    const nameKey = mergedItemKey(name, aliases);
    const having = STORES.filter((st) => older.get(nameKey)?.has(st));
    const among = having.length > 0 ? having : STORES.filter((st) => items.has(storeItemKey(nameKey, st)));
    return among.find((st) => held(items.get(storeItemKey(nameKey, st))!) >= qty - 1e-9) ?? among[0] ?? 'Main';
  };

  for (const row of stock) {
    if (!hoIds.has(row.site_id) || row.item_category !== OPENING_STOCK_CATEGORY || !(row.opening_stock > 0)) continue;
    const item = itemFor(row.item_name, row.unit, storeOfRow(row), !row.own_store);
    item.hasOpening = true;
    if (row.opening_rate) item.openingRate = row.opening_rate;
    item.movements.push({
      date: row.opening_date ?? row.updated_at,
      kind: 'opening',
      qty: row.opening_stock,
      ref: 'Opening stock',
      detail: [row.opening_entered_by ? `entered by ${row.opening_entered_by}` : '', row.opening_corrected_by ? `corrected by ${row.opening_corrected_by}` : '']
        .filter(Boolean)
        .join(', '),
      ...(row.opening_entered_by ? { source: row.opening_entered_by } : {}),
    });
  }
  // Stock counts (client 15 Dec, item 4): each adds its adjustment on the day counted
  for (const row of stock) {
    if (!hoIds.has(row.site_id) || row.item_category !== STOCK_COUNT_CATEGORY || !row.adjustment_qty) continue;
    const item = itemFor(row.item_name, row.unit, storeOfRow(row), !row.own_store);
    item.movements.push({
      date: row.counted_at ?? row.updated_at,
      kind: 'count',
      qty: row.adjustment_qty,
      ref: 'Stock count',
      detail: stockCountDetail(row),
      ...(row.counted_by_name ? { source: row.counted_by_name } : {}),
    });
  }
  for (const row of stock) {
    if (!hoIds.has(row.site_id) || row.item_category !== LEGACY_STOCK_ADJUSTMENT_CATEGORY) continue;
    const delta = roundQty((row.received_qty || 0) - (row.issued_qty || 0));
    if (!delta) continue;
    const item = itemFor(row.item_name, row.unit, storeOfRow(row), !row.own_store);
    item.movements.push({
      date: row.opening_date ?? row.updated_at,
      kind: 'count',
      qty: delta,
      ref: 'Stock count',
      detail: [row.opening_corrected_by ? `Director approved: ${row.opening_corrected_by}` : '', row.opening_entered_by ? `by ${row.opening_entered_by}` : '', row.opening_correction_reason ?? '']
        .filter(Boolean)
        .join(', '),
      ...(row.opening_entered_by ? { source: row.opening_entered_by } : {}),
    });
  }
  const posById = new Map(pos.map((p) => [p.id, p]));
  for (const grn of grns) {
    const po = posById.get(grn.po_id);
    const inHouse = po?.is_inhouse_store ? po : undefined;
    if (!hoIds.has(grn.site_id) && !inHouse) continue;
    const kept = Boolean(grn.kept_from_challan_id);
    const received = itemFor(grn.item_name, grn.unit, storeOfReceipt(grn, po, sites), !grn.stock_store);
    received.movements.push({
      date: grn.created_at,
      kind: kept ? 'kept' : 'in',
      qty: grn.qty_received,
      ref: grn.id,
      detail: kept ? `balance kept from the challan of ${grn.po_number}` : `${grn.po_number}${inHouse?.vendor_name ? `, ${inHouse.vendor_name}` : ''}`,
      source: kept ? (challans.find((c) => c.id === grn.kept_from_challan_id)?.challan_number ?? grn.po_number) : grn.po_number,
    });
  }
  // Oldest first (then by number), so movements made in the same moment keep the order they were made in
  const inOrder = [...challans].sort(
    (a, b) => String(a.created_at ?? a.date).localeCompare(String(b.created_at ?? b.date)) || a.challan_number.localeCompare(b.challan_number, 'en', { numeric: true })
  );
  for (const challan of inOrder) {
    if (!isHeadOfficeChallan(challan, hoIds)) continue;
    const to = challan.site_to_name || siteName(challan.site_to_id) || 'site';
    const toCode = siteCode(challan.site_to_id) || to;
    const by = challan.stock_issue ? `, issued by ${challan.issued_by_department ?? 'T.D'} (${challan.created_by_name})` : '';
    for (const line of challan.lines) {
      if (!(line.qty_sent_site > 0)) continue;
      const item = itemFor(line.item_name, line.unit, line.stock_store ?? storeOfOlderLine(line.item_name, line.qty_sent_site));
      item.movements.push({
        date: challan.created_at ?? challan.date,
        kind: 'out',
        qty: line.qty_sent_site,
        ref: `Challan ${challan.challan_number}`,
        detail: `to ${to}${by}`,
        site: toCode,
      });
      const back = challanLineReturn(challan, line);
      if (back > 0) {
        item.movements.push({
          date: challan.rejected_at ?? challan.received_at ?? challan.created_at ?? challan.date,
          kind: 'returned',
          qty: back,
          ref: `Challan ${challan.challan_number}`,
          detail: challan.status === 'Rejected' ? `returned from ${to}: rejected at site` : `returned from ${to}: short on receipt`,
          site: toCode,
        });
      }
    }
  }

  return [...items.values()]
    .map((item) => {
      // The opening stock is the item's first movement, whatever day it was entered as of
      const movements = [...item.movements].sort(movementOrder);
      const added = sumQty(movements.filter((m) => addsToStock(m.kind)).map((m) => m.qty));
      const sent = sumQty(movements.filter((m) => m.kind === 'out').map((m) => m.qty));
      const receipts = movements.filter((m) => m.kind === 'in' || m.kind === 'kept');
      return { ...item, movements, inHand: subtractQty(added, sent), lastReceipt: receipts.at(-1)?.date };
    })
    .sort((a, b) => a.item.localeCompare(b.item, 'en', { sensitivity: 'base' }));
}

/** How deleting entries changes one item of Head Office stock. */
export interface StockChange {
  item: string;
  unit: string;
  before: number;
  after: number;
  /**
   * Set when, without those entries, the item's balance would fall below 0 at some movement (lower than it already
   * falls today): stock sent out of what the deleted entries had put in. Such a delete is refused. `usedBy` names
   * every challan that sent out what would no longer be there (client 11 Dec, QA defect 4).
   */
  belowZero?: { balance: number; ref: string; date: string; usedBy: string[] };
}

type StockInputs = Parameters<typeof headOfficeStock>[0];

/**
 * Head Office stock with these GRNs and challans gone (QA 1112, T17). A challan that loses its receipt at site is on
 * its way again, so what it had sent back (short on receipt) is no longer back. Lists each item whose quantity in
 * hand changes, or whose balance would fall below 0.
 */
export function stockChangeWithout(records: StockInputs, going: { grns: ReadonlySet<string>; challans: ReadonlySet<string> }): StockChange[] {
  if (going.grns.size === 0 && going.challans.size === 0) return [];
  const grns = records.grns.filter((g) => !going.grns.has(g.id));
  const lostReceipt = (c: Challan) =>
    (c.status === 'Received' || c.status === 'Discrepancy') &&
    records.grns.some((g) => going.grns.has(g.id) && g.challan_id === c.id) &&
    !grns.some((g) => g.challan_id === c.id);
  const challans = records.challans
    .filter((c) => !going.challans.has(c.id))
    .map((c) =>
      lostReceipt(c)
        ? {
            ...c,
            status: 'Dispatched' as const,
            lines: c.lines.map((l) => {
              const line = { ...l };
              delete line.qty_received_site;
              return line;
            }),
          }
        : c
    );
  const before = headOfficeStock(records);
  const after = headOfficeStock({ ...records, grns, challans });
  const lowest = (item?: HeadOfficeItem) =>
    item ? withBalance(item.movements).reduce<ReturnType<typeof withBalance>[number] | undefined>((low, m) => (!low || m.balance < low.balance ? m : low), undefined) : undefined;
  const changes: StockChange[] = [];
  for (const key of new Set([...before, ...after].map((i) => i.key))) {
    const was = before.find((i) => i.key === key);
    const now = after.find((i) => i.key === key);
    const low = lowest(now);
    const dips = low !== undefined && low.balance < -1e-9 && low.balance < (lowest(was)?.balance ?? 0) - 1e-9;
    const inBefore = was?.inHand ?? 0;
    const inAfter = now?.inHand ?? 0;
    if (Math.abs(inAfter - inBefore) < 1e-9 && !dips) continue;
    const named = (now ?? was)!;
    // Every challan out of this item that would leave it below 0: each sent stock the deleted entries had put in
    const usedBy = dips && now ? [...new Set(withBalance(now.movements).filter((m) => m.kind === 'out' && m.balance < -1e-9).map((m) => m.ref.replace(/^Challan /, '')))] : [];
    changes.push({
      item: named.item,
      unit: named.unit,
      before: inBefore,
      after: inAfter,
      ...(dips ? { belowZero: { balance: low.balance, ref: low.ref, date: low.date, usedBy } } : {}),
    });
  }
  return changes.sort((a, b) => a.item.localeCompare(b.item, 'en', { sensitivity: 'base' }));
}

/** Why a delete cannot go ahead for stock's sake, or null: it would leave stock sent out that Head Office never held. */
export function stockDeleteProblem(changes: readonly StockChange[], fmt: (n: number) => string = String): string | null {
  const c = changes.find((x) => x.belowZero);
  if (!c?.belowZero) return null;
  const unit = c.unit ? ` ${c.unit}` : '';
  const used = c.belowZero.usedBy;
  const named = used.length === 0 ? '' : used.length === 1 ? `, on challan ${used[0]}` : `, on challans ${used.slice(0, -1).join(', ')} and ${used[used.length - 1]}`;
  const deleteFirst = used.length === 0 ? 'what was sent from it' : used.length === 1 ? 'that challan' : 'those challans';
  return `Part of the ${c.item} this put into Head Office stock has been sent out since${named}: without it, stock would fall to ${fmt(c.belowZero.balance)}${unit}. Delete ${deleteFirst} first.`;
}

/** The opening stock row already entered for an item in a store, if any (merged names count as the item). */
export function openingStockOf(
  stock: readonly StockLedgerEntry[],
  itemName: string,
  hoIds: Set<string>,
  aliases: Record<string, string> = {},
  exceptId?: string,
  store: StoreId = 'Main'
): StockLedgerEntry | undefined {
  const key = mergedItemKey(itemName, aliases);
  return stock.find(
    (r) =>
      r.id !== exceptId &&
      !(r as { deleted_at?: string }).deleted_at &&
      hoIds.has(r.site_id) &&
      r.item_category === OPENING_STOCK_CATEGORY &&
      storeOfRow(r) === store &&
      mergedItemKey(r.item_name, aliases) === key
  );
}

/**
 * The opening stock rows at Head Office by item and store (storeItemKey, merges counted), first entered first: one pass, for a file of
 * thousands of rows where openingStockOf on each would read the whole list every time.
 */
export function openingStockIndex(
  stock: readonly StockLedgerEntry[],
  hoIds: Set<string>,
  aliases: Record<string, string> = {}
): Map<string, StockLedgerEntry> {
  const index = new Map<string, StockLedgerEntry>();
  for (const r of stock) {
    if ((r as { deleted_at?: string }).deleted_at || !hoIds.has(r.site_id) || r.item_category !== OPENING_STOCK_CATEGORY) continue;
    const key = storeItemKey(mergedItemKey(r.item_name, aliases), storeOfRow(r));
    if (!index.has(key)) index.set(key, r);
  }
  return index;
}

/** "Opening stock of Bolt is already entered: 8 PC as of 01 Dec 2026, by Karan. The Director corrects it, with a reason." */
export function openingTakenMessage(row: StockLedgerEntry, fmt: (n: number) => string = String): string {
  const asOf = row.opening_date ? ` as of ${new Date(row.opening_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : '';
  const by = row.opening_entered_by ? `, by ${row.opening_entered_by}` : '';
  return `Opening stock of ${row.item_name} is already entered: ${fmt(row.opening_stock)} ${row.unit}${asOf}${by}. The Director corrects it, with a reason.`;
}

/** An item as one store holds it. With no store, the first store that holds the item. */
export function stockItemOf<I extends Pick<HeadOfficeItem, 'key' | 'nameKey' | 'inHand'>>(
  items: readonly I[],
  name: string,
  aliases: Record<string, string> = {},
  store?: StoreId
): I | undefined {
  const nameKey = mergedItemKey(name, aliases);
  if (store) return items.find((i) => i.key === storeItemKey(nameKey, store));
  const named = STORES.map((st) => items.find((i) => i.key === storeItemKey(nameKey, st))).filter((i): i is I => Boolean(i));
  return named.find((i) => i.inHand > 0) ?? named[0];
}

/** What Head Office holds of an item, by name (0 when none), in one store or the first that has it. */
export function inHandOf(items: readonly HeadOfficeItem[], name: string, aliases: Record<string, string> = {}, store?: StoreId): number {
  return stockItemOf(items, name, aliases, store)?.inHand ?? 0;
}

/**
 * The first line of new challans that would take more out of a store than it holds, with what is in hand.
 * Lines are counted together, so two lines of the same item add up.
 */
export function overIssued(
  items: readonly HeadOfficeItem[],
  lines: readonly { item_name: string; qty_sent_site: number; stock_store?: StoreId }[],
  aliases: Record<string, string> = {}
): { item: string; asked: number; inHand: number; unit: string } | undefined {
  const taken = new Map<string, number>();
  for (const line of lines) {
    const held = stockItemOf(items, line.item_name, aliases, line.stock_store);
    const key = held?.key ?? mergedItemKey(line.item_name, aliases);
    const total = sumQty([taken.get(key) ?? 0, line.qty_sent_site]);
    taken.set(key, total);
    const inHand = held?.inHand ?? 0;
    if (total > inHand + 1e-9) return { item: line.item_name, asked: total, inHand, unit: held?.unit ?? '' };
  }
  return undefined;
}

/** "Only 3 Nos of Tyre 10.00-20 in hand at Head Office: you are sending 4." */
export function overIssueMessage(over: { item: string; asked: number; inHand: number; unit: string }, fmt: (n: number) => string = String): string {
  const unit = over.unit ? ` ${over.unit}` : '';
  return over.inHand > 0
    ? `Only ${fmt(over.inHand)}${unit} of ${over.item} in hand at Head Office: this sends ${fmt(over.asked)}.`
    : `${over.item} is not in hand at Head Office (0${unit}): this sends ${fmt(over.asked)}.`;
}

/** "counted 90, book 100: Damaged (box wet), by Karan" */
export function stockCountDetail(
  row: Pick<StockLedgerEntry, 'counted_qty' | 'book_qty' | 'count_reason' | 'count_note' | 'counted_by_name'>,
  fmt: (n: number) => string = String
): string {
  const why = [row.count_reason, row.count_note ? `(${row.count_note})` : ''].filter(Boolean).join(' ');
  return `counted ${fmt(row.counted_qty ?? 0)}, book ${fmt(row.book_qty ?? 0)}${why ? `: ${why}` : ''}${row.counted_by_name ? `, by ${row.counted_by_name}` : ''}`;
}
