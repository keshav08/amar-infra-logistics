import { formatQty, subtractQty, sumQty } from './amounts';
import { addsToStock, type HeadOfficeItem, type StockMovement } from './head-office-stock';
import { generateListPDF, type ListPDFColumn } from './pdf-generator';
import { formatDate, toLocalDateKey } from './utils';
import type { XlsxSheet } from './xlsx-writer';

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
  }
}

/** The reference a trail row shows: the GRN, the challan, or who entered the opening stock. */
export function movementReference(m: Pick<StockMovement, 'kind' | 'ref' | 'source'>): string {
  if (m.kind === 'opening') return m.source ?? '';
  if (m.kind === 'kept') return m.source ?? m.ref;
  return m.ref.replace(/^Challan /, '');
}

/** The calendar day of a movement (YYYY-MM-DD, local time). */
const dayOf = (date: string) => toLocalDateKey(date);

/** Movements in the order the stock card counts them: the opening stock first, then by date. */
const inOrder = <M extends Pick<StockMovement, 'kind' | 'date'>>(movements: readonly M[]): M[] =>
  [...movements].sort((a, b) => Number(b.kind === 'opening') - Number(a.kind === 'opening') || String(a.date).localeCompare(String(b.date)));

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

/** The current stock as listed: A to Z, narrowed by the search. */
export function currentStockRows<I extends Pick<HeadOfficeItem, 'item'>>(items: readonly I[], query: string): I[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((i) => !q || i.item.toLowerCase().includes(q))
    .sort((a, b) => a.item.localeCompare(b.item, 'en', { sensitivity: 'base', numeric: true }));
}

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
      in: addsToStock(m.kind) ? m.qty : 0,
      out: addsToStock(m.kind) ? 0 : m.qty,
      balance,
    };
  });
  return { from, to, broughtForward, rows, closing: balance };
}

/** The first day of the month of `day` (YYYY-MM-DD): the trail's default start. */
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

const itemsText = (n: number) => (n === 1 ? '1 item' : `${n} items`);
const unitText = (unit: string) => (unit ? ` ${unit}` : '');

/** The whole current stock as an Excel sheet: Item | Unit | In hand | Last movement. */
export function stockListSheet(items: readonly HeadOfficeItem[]): XlsxSheet {
  return {
    name: 'Stock',
    widths: [36, 8, 12, 32],
    boldRows: [0],
    rows: [['Item', 'Unit', 'In hand', 'Last movement'], ...items.map((i) => [i.item, i.unit, i.inHand, lastMovement(i)?.text ?? ''])],
  };
}

const LIST_COLUMNS: ListPDFColumn[] = [
  { header: 'Item', width: 60 },
  { header: 'Unit', width: 14 },
  { header: 'In hand', width: 20, align: 'right' },
  { header: 'Last movement', width: 50 },
];

/** The whole current stock as a PDF. */
export function stockListPdf(items: readonly HeadOfficeItem[], { filters = [] as string[], printedAt = new Date() } = {}) {
  return generateListPDF({
    title: 'HEAD OFFICE STOCK',
    subtitle: `${itemsText(items.length)}, ${itemsInHand(items)} in hand`,
    filters,
    columns: LIST_COLUMNS,
    rows: items.map((i) => [i.item, i.unit, formatQty(i.inHand), lastMovement(i)?.text ?? '']),
    printedAt,
    notes: ['Quantities only: issuing from stock charges no site. Each purchase counts where it was booked.'],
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
