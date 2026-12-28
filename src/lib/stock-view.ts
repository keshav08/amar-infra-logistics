import { formatQty, roundMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { addsToStock, inOutOf, movementOrder, type HeadOfficeItem, type StockMovement, type StoreId } from './head-office-stock';
import { generateListPDF, listPdfMoney, type ListPDFColumn } from './pdf-generator';
import { formatDate, formatINR, formatRate, toLocalDateKey } from './utils';
import type { XlsxCell, XlsxSheet } from './xlsx-writer';

/**
 * The Stock page (client 11 Dec, item 2.5): the current stock, one row per item with its last movement, and each
 * item's trail over a date range, starting from the balance brought forward. Quantities only (item 2.1).
 */

/** What a movement was, in the trail's words: "Received on PO", "Issued to OD-01". */
export function movementWhat(m: Pick<StockMovement, 'kind' | 'site'>): string {
  switch (m.kind) {
    case 'opening':
      return 'Opening stock';
    case 'in':
      return 'Received on PO';
    case 'kept':
      return 'Kept from PO challan';
    case 'out':
      return `Issued to ${m.site ?? 'site'}`;
    case 'returned':
      return `Back from ${m.site ?? 'site'}`;
    case 'count':
      return 'Count adjustment';
  }
}

/** The reference a trail row shows: the GRN, the challan, or who entered the opening stock. */
export function movementReference(m: Pick<StockMovement, 'kind' | 'ref' | 'source'>): string {
  if (m.kind === 'opening' || m.kind === 'count') return m.source ?? '';
  if (m.kind === 'kept') return m.source ?? m.ref;
  return m.ref.replace(/^Challan /, '');
}

/** The calendar day of a movement (YYYY-MM-DD, local time). */
const dayOf = (date: string) => toLocalDateKey(date);

/** Movements in the order the stock card counts them: the opening stock first, then by date. */
const inOrder = <M extends Pick<StockMovement, 'kind' | 'date'>>(movements: readonly M[]): M[] =>
  [...movements].sort(movementOrder);

/**
 * An item's latest movement, for the list's "Last movement": "11 Dec, issued to OD-01". Counted as the stock card
 * counts, so the opening stock is never later than a movement after it, whatever time of day it is dated.
 */
export function lastMovement(item: Pick<HeadOfficeItem, 'movements'>): { date: string; text: string } | undefined {
  const last = inOrder(item.movements).at(-1);
  if (!last) return undefined;
  const what = movementWhat(last);
  return { date: last.date, text: `${shortDay(last.date)}, ${what.charAt(0).toLowerCase()}${what.slice(1)}` };
}

/** "11 Dec": a day this year, without the year. */
function shortDay(date: string): string {
  const d = new Date(dayOf(date) || date);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/** Text as the search compares it: lower case, punctuation and runs of spaces as one space. */
const searchText = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Whether an item matches a search: every word typed is somewhere in its name or unit, in any order, so "filter oil"
 * finds "Oil Filter" and "81008623" finds "Cater piler braekliner PN 81008623".
 */
export function matchesSearch(item: Pick<HeadOfficeItem, 'item'> & Partial<Pick<HeadOfficeItem, 'unit'>>, query: string): boolean {
  const words = searchText(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const text = ` ${searchText(`${item.item} ${item.unit ?? ''}`)} `;
  const compact = text.replace(/ /g, '');
  return words.every((w) => text.includes(w) || compact.includes(w));
}

/** The current stock as listed: A to Z, narrowed by the search. */
export function currentStockRows<I extends Pick<HeadOfficeItem, 'item'> & Partial<Pick<HeadOfficeItem, 'unit'>>>(items: readonly I[], query: string): I[] {
  return items
    .filter((i) => matchesSearch(i, query))
    .sort((a, b) => a.item.localeCompare(b.item, 'en', { sensitivity: 'base', numeric: true }));
}

/** Which store's items the list shows: all of Head Office, or one store's own (Sunny, 23 Dec). */
export type StockStore = 'all' | 'td' | 'mess' | 'ho';

/** The lists under the names the client gave them (Karan, 26 Dec evening), in the order they are shown. */
export const STORE_LABEL: Record<StockStore, string> = { all: 'All', td: 'Transport Department stock', ho: 'Piyush Sir stock list', mess: 'Anay Sir stock list (Mess item)' };
export const LIST_ORDER: readonly Exclude<StockStore, 'all'>[] = ['td', 'ho', 'mess'];
export const LIST_OF_STORE: Record<StoreId, Exclude<StockStore, 'all'>> = { 'T.D': 'td', Mess: 'mess', Main: 'ho' };

export function inStore(item: Pick<HeadOfficeItem, 'store'>, store: StockStore): boolean {
  return store === 'all' || LIST_OF_STORE[item.store] === store;
}

/** The list's quick filters. */
export type StockFilter = 'all' | 'inHand' | 'nil' | 'low' | 'belowZero' | 'noRate';

export const FILTER_LABEL: Record<StockFilter, string> = {
  all: 'All',
  inHand: 'In hand',
  nil: 'Nil',
  low: 'Low',
  belowZero: 'Went below 0',
  noRate: 'No rate',
};

/**
 * An item's minimum level in its store (0: none set). A level set before each store had its own stock is kept by the
 * item's name alone, and counts until one is set for the store.
 */
export const minLevelOf = (item: Pick<HeadOfficeItem, 'key'> & Partial<Pick<HeadOfficeItem, 'nameKey'>>, levels: Record<string, number> = {}) =>
  levels[item.key] ?? levels[item.nameKey ?? item.key] ?? 0;

/** Low: a minimum level is set and what is in hand is at or below it. */
export function isLow(item: Pick<HeadOfficeItem, 'key' | 'inHand'> & Partial<Pick<HeadOfficeItem, 'nameKey'>>, levels: Record<string, number> = {}): boolean {
  const min = minLevelOf(item, levels);
  return min > 0 && item.inHand <= min + 1e-9;
}

/**
 * The first moment an item's balance fell below 0, counted as the stock card counts (QA: the trail went negative
 * within a day), with the lowest it reached. Undefined when it never did.
 */
export function belowZeroAt(item: Pick<HeadOfficeItem, 'movements'>): { date: string; lowest: number } | undefined {
  let balance = 0;
  let first: string | undefined;
  let lowest = 0;
  for (const m of inOrder(item.movements)) {
    balance = addsToStock(m.kind) ? sumQty([balance, m.qty]) : subtractQty(balance, m.qty);
    if (balance < -1e-9) {
      first ??= m.date;
      lowest = Math.min(lowest, balance);
    }
  }
  return first ? { date: first, lowest } : undefined;
}

/** Opening stock entered without a rate: such an item counts as Rs. 0 wherever stock is valued. */
export const missingRate = (item: Pick<HeadOfficeItem, 'hasOpening' | 'openingRate'>) => Boolean(item.hasOpening && !item.openingRate);

export function passesFilter(item: HeadOfficeItem, filter: StockFilter, levels: Record<string, number> = {}): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'inHand':
      return item.inHand > 1e-9;
    case 'nil':
      return Math.abs(item.inHand) <= 1e-9;
    case 'low':
      return isLow(item, levels);
    case 'belowZero':
      return item.inHand < -1e-9 || Boolean(belowZeroAt(item));
    case 'noRate':
      return missingRate(item);
  }
}

/** How many items each quick filter holds, for the chips. */
export function filterCounts(items: readonly HeadOfficeItem[], levels: Record<string, number> = {}): Record<StockFilter, number> {
  const counts = { all: 0, inHand: 0, nil: 0, low: 0, belowZero: 0, noRate: 0 } as Record<StockFilter, number>;
  for (const item of items) {
    for (const f of Object.keys(counts) as StockFilter[]) if (passesFilter(item, f, levels)) counts[f]++;
  }
  return counts;
}

/** How many rows the list shows at first, and adds with each "Show more". */
export const STOCK_PAGE_SIZE = 50;

/**
 * The items an issue from stock took to or below their minimum level: low after it, not low before. What was
 * already low is not told again with every issue.
 */
export function newlyLow(
  before: readonly HeadOfficeItem[],
  after: readonly HeadOfficeItem[],
  levels: Record<string, number> = {}
): HeadOfficeItem[] {
  const wasLow = new Set(before.filter((i) => isLow(i, levels)).map((i) => i.key));
  return after.filter((i) => isLow(i, levels) && !wasLow.has(i.key));
}

/** "Tyre 10.00-20: 2 Nos in hand (minimum 5)". */
export function lowStockText(item: Pick<HeadOfficeItem, 'key' | 'item' | 'unit' | 'inHand'> & Partial<Pick<HeadOfficeItem, 'nameKey'>>, levels: Record<string, number> = {}): string {
  return `${item.item}: ${formatQty(item.inHand)}${unitText(item.unit)} in hand (minimum ${formatQty(minLevelOf(item, levels))})`;
}

/** Units offered when entering opening stock: the ones already in use, then the usual ones not yet used. */
export const COMMON_UNITS = ['Nos', 'Set', 'Pair', 'Kg', 'Ltr', 'Mtr', 'Box', 'Bags', 'Roll', 'Ft'];

/** How many items are in hand (more than 0). */
export const itemsInHand = (items: readonly Pick<HeadOfficeItem, 'inHand'>[]) => items.filter((i) => i.inHand > 0).length;

export interface TrailRow {
  date: string;
  what: string;
  reference: string;
  in: number;
  out: number;
  balance: number;
}

export interface StockTrail {
  from: string;
  to: string;
  /** In hand at the start of `from`: every movement before it. */
  broughtForward: number;
  rows: TrailRow[];
  /** In hand at the end of `to`. */
  closing: number;
}

/**
 * An item's trail from `from` to `to` (YYYY-MM-DD, both days included): the balance brought forward from every
 * earlier movement, then each movement with what it was, its reference, what came in or went out, and the balance.
 */
export function stockTrail(item: Pick<HeadOfficeItem, 'movements'>, from: string, to: string): StockTrail {
  const movements = inOrder(item.movements);
  const before = movements.filter((m) => dayOf(m.date) < from);
  const within = movements.filter((m) => dayOf(m.date) >= from && dayOf(m.date) <= to);
  const effect = (m: StockMovement) => (addsToStock(m.kind) ? m.qty : -m.qty);
  const broughtForward = sumQty(before.map(effect));
  let balance = broughtForward;
  const rows = within.map((m) => {
    balance = addsToStock(m.kind) ? sumQty([balance, m.qty]) : subtractQty(balance, m.qty);
    return {
      date: m.date,
      what: movementWhat(m),
      reference: movementReference(m),
      in: inOutOf(m).in,
      out: inOutOf(m).out,
      balance,
    };
  });
  return { from, to, broughtForward, rows, closing: balance };
}

/** The first day of the month of `day` (YYYY-MM-DD): the trail's default start. */
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

const itemsText = (n: number) => (n === 1 ? '1 item' : `${n} items`);
const unitText = (unit: string) => (unit ? ` ${unit}` : '');

export interface StockListOptions {
  /** The minimum levels the Director set: a Minimum column and a Low mark when any item has one. */
  levels?: Record<string, number>;
  /** The store shown, for the title. */
  store?: StockStore;
  /** What an item was last bought at (or its opening stock's rate), before GST: a Rate and a Value column. */
  rateOf?: StockRateOf;
}

export type StockRateOf = (item: HeadOfficeItem) => number | undefined;
/** What is in hand at the item's rate; none without a rate, nor for a balance below 0. */
export const stockValue = (item: Pick<HeadOfficeItem, 'inHand'>, rate: number | undefined) => (rate === undefined || item.inHand < 0 ? undefined : roundMoney(item.inHand * rate));
/** What the items in hand are worth together, and how many of them have no rate to count. */
export function stockWorth(items: readonly HeadOfficeItem[], rateOf: StockRateOf): { total: number; noRate: number } {
  const held = items.filter((i) => i.inHand > 1e-9);
  return { total: sumMoney(held.map((i) => stockValue(i, rateOf(i)) ?? 0)), noRate: held.filter((i) => rateOf(i) === undefined).length };
}
/** "Worth ₹2,000 before GST, 3 items without a rate not counted". */
export function stockWorthText({ total, noRate }: { total: number; noRate: number }): string {
  return `Worth ${formatINR(total)} before GST${noRate ? `, ${itemsText(noRate)} without a rate not counted` : ''}`;
}

const listTitle = (store: StockStore = 'all') => (store === 'td' ? 'T.D SPARE PARTS STOCK' : store === 'mess' ? 'MESS STORE STOCK' : store === 'ho' ? 'MAIN STORE STOCK' : 'HEAD OFFICE STOCK');

/** The stock listed as an Excel sheet: Item | Unit | In hand | Rate | Value | Last movement, with Minimum and Low when levels are set. */
export function stockListSheet(items: readonly HeadOfficeItem[], { levels = {}, rateOf }: StockListOptions = {}): XlsxSheet {
  const withMin = items.some((i) => minLevelOf(i, levels) > 0);
  const columns: { header: string; width: number; cell: (i: HeadOfficeItem) => XlsxCell }[] = [
    { header: 'Item', width: 36, cell: (i) => i.item },
    { header: 'Unit', width: 8, cell: (i) => i.unit },
    { header: 'In hand', width: 12, cell: (i) => i.inHand },
    ...(rateOf
      ? [
          { header: 'Rate before GST (Rs.)', width: 21, cell: (i: HeadOfficeItem) => rateOf(i) ?? null },
          { header: 'Value (Rs.)', width: 14, cell: (i: HeadOfficeItem) => stockValue(i, rateOf(i)) ?? null },
        ]
      : []),
    ...(withMin
      ? [
          { header: 'Minimum', width: 10, cell: (i: HeadOfficeItem) => minLevelOf(i, levels) || null },
          { header: 'Low', width: 6, cell: (i: HeadOfficeItem) => (isLow(i, levels) ? 'Low' : '') },
        ]
      : []),
    { header: 'Last movement', width: 32, cell: (i) => lastMovement(i)?.text ?? '' },
  ];
  return {
    name: 'Stock',
    widths: columns.map((c) => c.width),
    boldRows: [0],
    rows: [columns.map((c) => c.header), ...items.map((i) => columns.map((c) => c.cell(i)))],
  };
}

/** The stock listed as a PDF, with what it was narrowed to in its filters line. */
export function stockListPdf(items: readonly HeadOfficeItem[], { filters = [] as string[], printedAt = new Date(), levels = {}, store = 'all', rateOf }: StockListOptions & { filters?: string[]; printedAt?: Date } = {}) {
  const withMin = items.some((i) => minLevelOf(i, levels) > 0);
  const columns: (ListPDFColumn & { cell: (i: HeadOfficeItem) => string })[] = [
    { header: 'Item', width: withMin ? 56 : 60, cell: (i) => i.item },
    { header: 'Unit', width: 13, cell: (i) => i.unit },
    { header: 'In hand', width: 18, align: 'right', cell: (i) => formatQty(i.inHand) },
    ...(rateOf
      ? [
          { header: 'Rate (Rs.)', width: 20, align: 'right' as const, cell: (i: HeadOfficeItem) => { const rate = rateOf(i); return rate === undefined ? '' : formatRate(rate).replace('₹', ''); } },
          { header: 'Value (Rs.)', width: 24, align: 'right' as const, cell: (i: HeadOfficeItem) => { const value = stockValue(i, rateOf(i)); return value === undefined ? '' : listPdfMoney(value); } },
        ]
      : []),
    ...(withMin
      ? [{ header: 'Minimum', width: 17, align: 'right' as const, cell: (i: HeadOfficeItem) => (minLevelOf(i, levels) ? `${formatQty(minLevelOf(i, levels))}${isLow(i, levels) ? ' (low)' : ''}` : '') }]
      : []),
    { header: 'Last movement', width: 44, cell: (i) => lastMovement(i)?.text ?? '' },
  ];
  return generateListPDF({
    title: listTitle(store),
    subtitle: `${itemsText(items.length)}, ${itemsInHand(items)} in hand${rateOf ? `. ${stockWorthText(stockWorth(items, rateOf)).replace('₹', 'Rs. ')}` : ''}`,
    filters,
    columns: columns.map(({ cell: _cell, ...c }) => c),
    rows: items.map((i) => columns.map((c) => c.cell(i))),
    printedAt,
    notes: [
      `${rateOf ? "Rates are before GST: the item's last purchase rate, else its opening stock rate. " : 'Quantities only: '}${rateOf ? 'I' : 'i'}ssuing from stock charges no site. Each purchase counts where it was booked.`,
    ],
  });
}

const rangeText = (trail: Pick<StockTrail, 'from' | 'to'>) => `${formatDate(trail.from)} to ${formatDate(trail.to)}`;

/** An item's trail as an Excel sheet: the brought-forward row, the movements, and the closing balance. */
export function stockTrailSheet(item: Pick<HeadOfficeItem, 'item' | 'unit'>, trail: StockTrail): XlsxSheet {
  return {
    name: item.item,
    widths: [14, 26, 28, 10, 10, 12],
    boldRows: [0, 2, trail.rows.length + 4],
    rows: [
      [`${item.item}${unitText(item.unit)}, ${rangeText(trail)}`],
      [],
      ['Date', 'What', 'Reference', 'In', 'Out', 'Balance'],
      [formatDate(trail.from), 'Brought forward', '', null, null, trail.broughtForward],
      ...trail.rows.map((r) => [formatDate(r.date), r.what, r.reference, r.in || null, r.out || null, r.balance]),
      [formatDate(trail.to), 'In hand at the end', '', null, null, trail.closing],
    ],
  };
}

const TRAIL_COLUMNS: ListPDFColumn[] = [
  { header: 'Date', width: 18 },
  { header: 'What', width: 34 },
  { header: 'Reference', width: 40 },
  { header: 'In', width: 14, align: 'right' },
  { header: 'Out', width: 14, align: 'right' },
  { header: 'Balance', width: 16, align: 'right' },
];

/** An item's trail as a PDF. */
export function stockTrailPdf(item: Pick<HeadOfficeItem, 'item' | 'unit'>, trail: StockTrail, { printedAt = new Date() } = {}) {
  const qty = (n: number) => (n ? formatQty(n) : '');
  return generateListPDF({
    title: 'STOCK TRAIL',
    subtitle: `${item.item}${unitText(item.unit)}`,
    filters: [`Dates: ${rangeText(trail)}`],
    columns: TRAIL_COLUMNS,
    rows: [
      [formatDate(trail.from), 'Brought forward', '', '', '', formatQty(trail.broughtForward)],
      ...trail.rows.map((r) => [formatDate(r.date), r.what, r.reference, qty(r.in), qty(r.out), formatQty(r.balance)]),
      { kind: 'subtotal', cells: [formatDate(trail.to), 'In hand at the end', '', '', '', `${formatQty(trail.closing)}${unitText(item.unit)}`] },
    ],
    printedAt,
  });
}

/**
 * What merging two items would do (QA defect 27): both quantities and the total, under the name kept. The other
 * name counts as the kept one from then on; "Separate" undoes it.
 */
export function mergePreview(
  keep: Pick<HeadOfficeItem, 'item' | 'unit' | 'inHand'>,
  other: Pick<HeadOfficeItem, 'item' | 'unit' | 'inHand'>
): { into: string; from: string; total: number; unitsDiffer: boolean; text: string } {
  const total = sumQty([keep.inHand, other.inHand]);
  const unitsDiffer = Boolean(keep.unit && other.unit && keep.unit.trim().toLowerCase() !== other.unit.trim().toLowerCase());
  return {
    into: keep.item,
    from: other.item,
    total,
    unitsDiffer,
    text: `${other.item} (${formatQty(other.inHand)}${unitText(other.unit)}) will count as ${keep.item} (${formatQty(keep.inHand)}${unitText(keep.unit)}): ${formatQty(total)}${unitText(keep.unit)} in hand together.`,
  };
}
