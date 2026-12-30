import type { jsPDF } from 'jspdf';
import { formatQty, roundMoney, sumMoney } from './amounts';
import {
  approvedRows,
  billRows,
  deliveryRows,
  dieselRows,
  inTimeOrder,
  lowStockRows,
  monthBillRows,
  OWED_AGES,
  orderRowsWithBalance,
  owedAt,
  paymentRows,
  raisedRows,
  rateRows,
  returnRows,
  stockRows,
  totalAmount,
  totalQty,
  type DashboardData,
  type DayRange,
  type FigureRow,
  type OrderLine,
  type OwedRow,
} from './dashboard-rows';
import { indexBy } from './index-by';
import { creditorOwnerLookup, NO_OWNER, NO_OWNER_LABEL } from './invoice-queue-export';
import { generateListPDF, listPdfMoney } from './pdf-generator';
import { formatDate, formatINR, formatRate } from './utils';
import type { XlsxCell, XlsxSheet } from './xlsx-writer';

/**
 * The list behind a figure on the End of day and End of month screens: its columns, its filters (made from its own
 * rows) and its PDF. The screen, the phone's cards and the PDF all read the same definition.
 */
export type FigureListId = 'raised' | 'approved' | 'orders' | 'deliveries' | 'bills' | 'billed' | 'payments' | 'owed' | 'rate' | 'diesel' | 'stock-out' | 'stock-in' | 'stock-low' | 'returns';

export type ListColumnKey = 'when' | 'entry' | 'site' | 'party' | 'person' | 'group' | 'qty' | 'rate' | 'rates' | 'amount' | 'paid' | 'balance' | 'status' | OrderLineKey;
/** The columns of a PO's items: a line of its own for each item, beside the PO (Karan, 28 Dec). */
export type OrderLineKey = 'lineItem' | 'lineQty' | 'lineRate' | 'lineAmount';
export interface ListColumn {
  key: ListColumnKey;
  label: string;
  /** Share of the table's width. */
  width: number;
}
export type ListFilterKey = 'site' | 'owner' | 'party' | 'status' | 'group' | 'age';

export interface FigureListDef {
  id: FigureListId;
  title: string;
  /** The tab's name, where lists sit side by side. */
  tab: string;
  noun: [string, string];
  columns: ListColumn[];
  filters: { key: ListFilterKey; label: string; all: string }[];
  /** What the last row adds up: rupees, a quantity, or an average rate. */
  foot: 'amount' | 'qty' | 'average' | 'none';
}

const site = { key: 'site', label: 'Site', all: 'All sites' } as const;
/** Whose purchase it is: the Purchase Head the party belongs to (Karan, 25 Dec evening). */
const owner = { key: 'owner', label: 'Creditor owner', all: 'All creditor owners' } as const;
const party = { key: 'party', label: 'Party', all: 'All parties' } as const;
const money: ListColumn = { key: 'amount', label: 'Amount', width: 12 };
/** What each item costs, with GST as the amount beside it is (Karan, 26 and 29 Dec). */
const rates: ListColumn = { key: 'rates', label: 'Rate with GST', width: 14 };
const col = (key: ListColumnKey, label: string, width: number): ListColumn => ({ key, label, width });

export const FIGURE_LISTS: Record<FigureListId, FigureListDef> = {
  raised: {
    id: 'raised', title: 'Requirements raised', tab: 'Raised', noun: ['requirement', 'requirements'], foot: 'none',
    columns: [col('when', 'Time', 10), col('entry', 'Requirement', 28), col('site', 'Site', 24), col('person', 'Raised by', 20), col('status', 'Status', 18)],
    filters: [site, { key: 'group', label: 'Material', all: 'All materials' }, { key: 'status', label: 'Status', all: 'Every status' }],
  },
  approved: {
    id: 'approved', title: 'Requirements approved', tab: 'Approved', noun: ['requirement', 'requirements'], foot: 'none',
    columns: [col('when', 'Time', 10), col('entry', 'Requirement', 28), col('site', 'Site', 24), col('person', 'Approved by', 20), col('status', 'Next step', 18)],
    filters: [site, { key: 'group', label: 'Material', all: 'All materials' }, { key: 'status', label: 'Next step', all: 'Every step' }],
  },
  orders: {
    id: 'orders', title: 'Purchase orders', tab: 'Purchase orders', noun: ['purchase order', 'purchase orders'], foot: 'amount',
    // What is still to pay in place of the PO's status, which stays a filter (Karan, 26 Dec)
    // and each item on its own line with its quantity, rate and amount, as in Excel (Karan, 28 Dec)
    columns: [
      col('when', 'Time', 7), col('entry', 'Purchase order', 10), col('site', 'Site', 11), col('party', 'Party', 11), col('lineItem', 'Item', 14), col('lineQty', 'Quantity', 8), col('lineRate', 'Rate with GST', 7), col('lineAmount', 'Item amount', 8),
      { ...money, label: 'PO amount', width: 8 }, col('paid', 'Paid', 8), col('balance', 'Outstanding', 8),
    ],
    filters: [site, owner, party, { key: 'status', label: 'Status', all: 'Every status' }],
  },
  deliveries: {
    id: 'deliveries', title: 'Deliveries received', tab: 'Deliveries', noun: ['delivery', 'deliveries'], foot: 'amount',
    columns: [col('when', 'Time', 9), col('entry', 'Delivery', 24), col('site', 'Site', 15), col('party', 'Party', 16), rates, { ...money, width: 11 }, col('status', 'Receipt', 11)],
    filters: [site, owner, party, { key: 'status', label: 'Receipt', all: 'Any receipt' }],
  },
  bills: {
    id: 'bills', title: 'Invoices logged', tab: 'Invoices', noun: ['invoice', 'invoices'], foot: 'amount',
    columns: [col('when', 'Time', 10), col('entry', 'Invoice', 27), col('site', 'Site', 20), col('party', 'Party', 20), money, col('status', 'Status', 13)],
    filters: [site, owner, party, { key: 'status', label: 'Status', all: 'Every status' }],
  },
  billed: {
    id: 'billed', title: 'Bills of the month', tab: 'Bills', noun: ['bill', 'bills'], foot: 'amount',
    columns: [col('when', 'Bill date', 10), col('entry', 'Bill', 27), col('site', 'Site', 20), col('party', 'Party', 20), money, col('status', 'Status', 13)],
    filters: [site, owner, party, { key: 'status', label: 'Status', all: 'Every status' }],
  },
  payments: {
    id: 'payments', title: 'Payments made', tab: 'Payments', noun: ['payment', 'payments'], foot: 'amount',
    columns: [col('when', 'Time', 10), col('entry', 'Payment', 27), col('site', 'Site', 20), col('party', 'Party', 20), money, col('status', 'Paid by', 13)],
    filters: [site, owner, party, { key: 'status', label: 'Paid by', all: 'Any way' }],
  },
  owed: {
    id: 'owed', title: 'Owed to parties', tab: 'Owed', noun: ['unpaid bill', 'unpaid bills'], foot: 'amount',
    columns: [col('when', 'Bill date', 11), col('entry', 'Bill', 25), col('site', 'Site', 20), col('party', 'Party', 20), money, col('status', 'Due', 14)],
    filters: [owner, party, site, { key: 'age', label: 'Age', all: 'Any age' }],
  },
  rate: {
    id: 'rate', title: 'Rates', tab: 'Rates', noun: ['purchase order', 'purchase orders'], foot: 'average',
    columns: [col('when', 'Date', 12), col('entry', 'Purchase order', 16), col('site', 'Site', 24), col('party', 'Party', 24), col('qty', 'Quantity', 12), col('rate', 'Rate', 12)],
    filters: [site, party],
  },
  diesel: {
    id: 'diesel', title: 'Diesel by vehicle', tab: 'Diesel', noun: ['vehicle', 'vehicles'], foot: 'qty',
    columns: [col('entry', 'Vehicle', 18), col('site', 'Site', 21), col('party', 'Party', 19), col('status', 'POs', 7), col('qty', 'Litres', 10), { ...rates, width: 13 }, money],
    filters: [site, party],
  },
  'stock-out': {
    id: 'stock-out', title: 'Issued from Head Office stock', tab: 'Issues', noun: ['issue', 'issues'], foot: 'amount',
    // What a site used, in rupees: pick the site and the last line adds it up (Karan, 28 Dec)
    columns: [col('when', 'Time', 10), col('entry', 'Item', 22), col('site', 'Sent to', 17), col('person', 'Challan', 13), col('group', 'Store', 8), col('qty', 'Quantity', 10), col('rate', 'Rate before GST', 9), { ...money, width: 11 }],
    filters: [site, { key: 'group', label: 'Store', all: 'All stores' }],
  },
  'stock-in': {
    id: 'stock-in', title: 'Received into Head Office stock', tab: 'Receipts', noun: ['receipt', 'receipts'], foot: 'none',
    columns: [col('when', 'Time', 11), col('entry', 'Item', 32), col('person', 'GRN', 16), col('group', 'Store', 13), col('status', 'How it came', 15), col('qty', 'Quantity', 13)],
    filters: [{ key: 'group', label: 'Store', all: 'All stores' }, { key: 'status', label: 'How it came', all: 'Any way' }],
  },
  'stock-low': {
    id: 'stock-low', title: 'Items running low', tab: 'Running low', noun: ['item', 'items'], foot: 'none',
    columns: [col('entry', 'Item', 42), col('group', 'Store', 18), col('qty', 'In hand', 18), col('status', 'Set minimum', 22)],
    filters: [{ key: 'group', label: 'Store', all: 'All stores' }],
  },
  returns: {
    id: 'returns', title: 'Returns and credit notes', tab: 'Returns', noun: ['entry', 'entries'], foot: 'amount',
    columns: [col('when', 'Time', 10), col('entry', 'Entry', 31), col('site', 'Site', 18), col('party', 'Party', 18), money, col('status', 'Reason or status', 15)],
    filters: [{ key: 'group', label: 'Type', all: 'Returns and credit notes' }, site, owner, party],
  },
};

/** The purchase orders added up by party: one line each, with its PO numbers beside it (Karan, 26 Dec). */
const ORDERS_BY_PARTY: FigureListDef = {
  id: 'orders', title: 'Purchase orders by party', tab: 'Purchase orders by party', noun: ['party', 'parties'], foot: 'amount', filters: [],
  columns: [col('party', 'Party', 26), col('entry', 'Purchase orders', 38), { ...money, label: 'PO amount' }, col('paid', 'Paid', 12), col('balance', 'Outstanding', 12)],
};

/** One line per party, the most outstanding first. The lines add up to the same totals as the POs they are made from. */
export function partyLines(orders: readonly FigureRow[]): FigureRow[] {
  return [...indexBy(orders, (row) => partyKey(row.party))]
    .map(([key, rows]): FigureRow => {
      const balance = sumMoney(rows.map((r) => r.balance));
      return {
        id: key, day: rows[0].day, entry: rows.map((r) => r.number).join(', '), siteId: '', site: '', party: rows[0].party.trim(), owner: rows[0].owner,
        amount: totalAmount(rows), paid: sumMoney(rows.map((r) => r.paid)), balance, status: '', tone: balance > 0 ? 'wait' : 'good',
      };
    })
    .sort((a, b) => b.balance! - a.balance! || b.amount! - a.amount! || a.party.localeCompare(b.party));
}

/** A list as it is laid out: its own rows, or its POs added up by party. */
export const laidOut = (def: FigureListDef, rows: readonly FigureRow[], byParty: boolean): { def: FigureListDef; rows: readonly FigureRow[] } =>
  byParty && def.id === 'orders' ? { def: ORDERS_BY_PARTY, rows: partyLines(rows) } : { def, rows };

/** Lists shown side by side as tabs: the day's six steps, the month's four, and stock's three. */
export const DAY_TABS: FigureListId[] = ['raised', 'approved', 'orders', 'deliveries', 'bills', 'payments'];
export const MONTH_TABS: FigureListId[] = ['orders', 'deliveries', 'billed', 'payments'];
export const STOCK_TABS: FigureListId[] = ['stock-out', 'stock-in', 'stock-low'];
/** Every record behind the End of month screen. */
export const MONTH_LISTS: FigureListId[] = ['raised', 'approved', ...MONTH_TABS, 'owed', 'diesel', 'returns', ...STOCK_TABS];

export interface RateItem {
  item: string;
  unit: string;
}

/** The rows of a list, in the order it opens in: by time for a day, newest first for a month. */
export function figureRows(data: DashboardData, id: FigureListId, range: DayRange, today: string, rate?: RateItem): FigureRow[] {
  const rows = rowsOf(data, id, range, today, rate);
  if (!FIGURE_LISTS[id].filters.some((f) => f.key === 'owner')) return rows;
  const ownerOf = creditorOwnerLookup(data.vendors);
  return rows.map((row) => ({ ...row, owner: ownerOf(row.vendorId, row.party) }));
}

function rowsOf(data: DashboardData, id: FigureListId, range: DayRange, today: string, rate?: RateItem): FigureRow[] {
  const dated = (rows: FigureRow[]) => (range.from === range.to ? rows.sort(inTimeOrder) : rows.sort((a, b) => inTimeOrder(b, a)));
  switch (id) {
    case 'raised':
      return dated(raisedRows(data, range));
    case 'approved':
      return dated(approvedRows(data, range));
    case 'orders':
      return dated(orderRowsWithBalance(data, range));
    case 'deliveries':
      return dated(deliveryRows(data, range));
    case 'bills':
      return dated(billRows(data, range));
    case 'billed':
      return dated(monthBillRows(data, range.from.slice(0, 7)));
    case 'payments':
      return dated(paymentRows(data, range));
    case 'returns':
      return dated(returnRows(data, range));
    case 'rate':
      return rate ? dated(rateRows(data, range, rate.item, rate.unit)) : [];
    case 'stock-out':
      return dated(stockRows(data, range, 'out'));
    case 'stock-in':
      return dated(stockRows(data, range, 'in'));
    case 'stock-low':
      return lowStockRows(data, today);
    case 'diesel':
      return dieselRows(data, range);
    case 'owed':
      return owedAt(data, range.to, today).rows;
  }
}

export const ANY = '';
/** Every site but the ones named: the month's "The other 15 sites". */
export const OTHER_SITES = '__others';

export type ListPicks = Partial<Record<ListFilterKey, string>> & { search?: string; /** The sites OTHER_SITES leaves out. */ notSites?: readonly string[] };

const partyKey = (name: string) => name.trim().toLowerCase();

/** What a row says for a filter: the value picked, and the name shown. */
function facet(row: FigureRow, key: ListFilterKey): { value: string; label: string } {
  switch (key) {
    case 'site':
      return { value: row.siteId || row.site, label: row.site };
    case 'owner':
      return { value: row.owner ?? NO_OWNER, label: row.owner ?? NO_OWNER_LABEL };
    case 'party':
      return { value: partyKey(row.party), label: row.party.trim() };
    case 'status':
      return { value: row.status, label: row.status };
    case 'group':
      return { value: row.group ?? '', label: row.group ?? '' };
    case 'age':
      return { value: (row as OwedRow).age ?? '', label: (row as OwedRow).age ?? '' };
  }
}

export function filterRows<R extends FigureRow>(rows: readonly R[], def: FigureListDef, picks: ListPicks): R[] {
  const q = picks.search?.trim().toLowerCase();
  return rows.filter((row) => {
    for (const { key } of def.filters) {
      const pick = picks[key];
      if (!pick) continue;
      const { value } = facet(row, key);
      if (key === 'site' && pick === OTHER_SITES ? picks.notSites?.includes(value) : value !== pick) return false;
    }
    return !q || [row.entry, row.site, row.party, row.owner, row.person, row.status, row.group, ...(row.lines ?? []).map((l) => l.item)].some((v) => v?.toLowerCase().includes(q));
  });
}

export interface FilterChoice {
  value: string;
  label: string;
  count: number;
}

/** A filter's choices, each with how many rows it would show with the other filters as they are. */
export function choicesOf(rows: readonly FigureRow[], def: FigureListDef, picks: ListPicks, key: ListFilterKey): FilterChoice[] {
  const reach = filterRows(rows, def, { ...picks, [key]: ANY });
  const found = new Map<string, FilterChoice>();
  for (const row of rows) {
    const { value, label } = facet(row, key);
    if (value && !found.has(value)) found.set(value, { value, label, count: 0 });
  }
  for (const row of reach) {
    const choice = found.get(facet(row, key).value);
    if (choice) choice.count++;
  }
  const list = [...found.values()];
  // The value picked stays a choice when its last row goes, or the box would show another
  const pick = picks[key];
  if (pick && pick !== OTHER_SITES && !found.has(pick)) list.push({ value: pick, label: pick === NO_OWNER ? NO_OWNER_LABEL : pick, count: 0 });
  if (key === 'age') list.sort((a, b) => OWED_AGES.indexOf(a.label as never) - OWED_AGES.indexOf(b.label as never));
  else list.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true, sensitivity: 'base' }));
  // "No creditor owner" goes last, and is no choice at all while no row has an owner
  if (key === 'owner') {
    const none = list.findIndex((c) => c.value === NO_OWNER);
    if (none >= 0) list.push(...list.splice(none, 1));
    if (list.length === 1 && none === 0 && !pick) return [];
  }
  if (key === 'site' && picks.notSites?.length) {
    const others = filterRows(reach, def, { site: OTHER_SITES, notSites: picks.notSites });
    list.unshift({ value: OTHER_SITES, label: 'The other sites', count: others.length });
  }
  return list;
}

const timeFormat = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
/** "9:12 AM". */
export const clockTime = (iso: string): string => timeFormat.format(new Date(iso)).toUpperCase();

/** A day list shows the time, or "No time" for a step dated on another day than it was entered; a month list, the day. */
export function whenText(row: FigureRow, oneDayList: boolean): string {
  if (!oneDayList) return formatDate(row.day);
  return row.at ? clockTime(row.at) : 'No time';
}

export const amountColumns: readonly ListColumnKey[] = ['amount', 'paid', 'balance', 'qty', 'rate', 'lineQty', 'lineRate', 'lineAmount'];
const orderLineKeys: readonly ListColumnKey[] = ['lineItem', 'lineQty', 'lineRate', 'lineAmount'];
/** A column of a PO's items, which has a line for each item where the PO's other columns have one for them all. */
export const isLineColumn = (key: ListColumnKey): key is OrderLineKey => orderLineKeys.includes(key);
/** The items a row is laid out over: a PO's, or one empty line for any other row. */
export const linesOf = (row: FigureRow): (OrderLine | undefined)[] => (row.lines?.length ? row.lines : [undefined]);

export function lineText(line: OrderLine | undefined, key: OrderLineKey): string {
  if (!line) return '';
  switch (key) {
    case 'lineItem':
      return line.item;
    case 'lineQty':
      return line.qty === undefined ? '' : `${formatQty(line.qty)} ${line.unit}`.trim();
    case 'lineRate':
      return line.rate === undefined ? '' : formatRate(line.rate);
    case 'lineAmount':
      return line.amount === undefined ? '' : formatINR(line.amount);
  }
}
/** Columns in rupees. */
const moneyKeys = ['amount', 'paid', 'balance'] as const;
const isMoney = (key: ListColumnKey): key is (typeof moneyKeys)[number] => (moneyKeys as readonly ListColumnKey[]).includes(key);
const headingUnit = (c: ListColumn) => (isMoney(c.key) || c.key === 'rate' || c.key === 'lineRate' || c.key === 'lineAmount' ? `${c.label} (Rs.)` : c.label);
const totalOf = (rows: readonly FigureRow[], key: (typeof moneyKeys)[number]) => sumMoney(rows.map((r) => r[key]));

export function cellText(row: FigureRow, key: ListColumnKey, oneDayList: boolean): string {
  switch (key) {
    case 'when':
      return whenText(row, oneDayList);
    // With its items beside it, a PO is named by its number alone
    case 'entry':
      return row.lines?.length && row.number ? row.number : row.entry;
    case 'lineItem':
    case 'lineQty':
    case 'lineRate':
    case 'lineAmount':
      return linesOf(row).map((l) => lineText(l, key)).join('; ');
    case 'qty':
      return `${formatQty(row.qty)} ${row.unit ?? ''}`.trim();
    case 'rate':
      return row.rate === undefined ? '' : formatRate(row.rate);
    case 'amount':
      return row.amount === undefined ? '' : formatINR(row.amount);
    case 'paid':
    case 'balance':
      return formatINR(row[key]);
    default:
      return row[key] ?? '';
  }
}

/** The average rate of these PO lines, weighted by quantity: the figure of the month's rates table. */
export function averageRate(rows: readonly FigureRow[]): number {
  const quantity = totalQty(rows);
  return quantity > 0 ? roundMoney(totalAmount(rows) / quantity) : 0;
}

const countText = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;

/** "2 of 9 purchase orders, ₹5,12,400." */
export function summaryText(def: FigureListDef, shown: readonly FigureRow[], all: number): string {
  const count = shown.length === all ? countText(all, def.noun) : `${shown.length} of ${countText(all, def.noun)}`;
  const figure =
    def.foot === 'amount' ? `, ${formatINR(totalAmount(shown))}` : def.foot === 'qty' ? `, ${formatQty(totalQty(shown))} L, ${formatINR(totalAmount(shown))}` : def.foot === 'average' && shown.length ? `, average ${formatRate(averageRate(shown))}` : '';
  return `${count}${figure}.`;
}

/** The last row, by column; nothing when there is nothing to add up. */
export function footCells(def: FigureListDef, shown: readonly FigureRow[]): Partial<Record<ListColumnKey, string>> | null {
  if (def.foot === 'none' || shown.length === 0) return null;
  if (def.foot === 'average') return { qty: `${formatQty(totalQty(shown))} ${shown[0].unit ?? ''}`.trim(), rate: formatRate(averageRate(shown)) };
  const sums = Object.fromEntries(def.columns.flatMap((c) => (isMoney(c.key) ? [[c.key, formatINR(totalOf(shown, c.key))]] : [])));
  return { ...sums, ...(def.foot === 'qty' ? { qty: `${formatQty(totalQty(shown))} L` } : {}) };
}
export const footLabel = (def: FigureListDef, shown: number): string => (def.foot === 'average' ? 'Average rate' : `Total of ${shown}`);

/** The creditor owner a list is narrowed to, by name. */
export const ownerPicked = (picks: ListPicks): string | undefined => (picks.owner === NO_OWNER ? 'none' : picks.owner || undefined);

/** The filters in words, for the PDF: "Site: OD-01 Narbhangpur Odisha". */
export function picksInWords(rows: readonly FigureRow[], def: FigureListDef, picks: ListPicks): string[] {
  const words = def.filters.flatMap(({ key, label }) => {
    const pick = picks[key];
    if (!pick) return [];
    return [`${label}: ${choicesOf(rows, def, picks, key).find((c) => c.value === pick)?.label ?? pick}`];
  });
  return picks.search?.trim() ? [...words, `Search: "${picks.search.trim()}"`] : words;
}

/** How the outstanding figure is made, for a reader who takes Paid off the PO amount and gets another number. */
export const BALANCE_NOTE = 'Paid (advance and bills) and Outstanding are as of today. Outstanding also takes off TDS, retention, returns and credit notes, and counts billed goods at the bill amount.';

/** Said under what was issued from stock, whose figures are worked out and not charged. */
export const ISSUED_NOTE = "Rates are before GST: the item's last purchase rate on the day it was issued, or its opening stock rate. An item with neither has no amount and is not in the total. What came back later is not taken off. A site's spend on its own POs does not include these.";
/** What a list says about its own figures. */
export const notesOf = (def: FigureListDef, rows: readonly FigureRow[]): string[] =>
  rows.length === 0 ? [] : [...(def.columns.some((c) => c.key === 'balance') ? [BALANCE_NOTE] : []), ...(def.id === 'stock-out' ? [ISSUED_NOTE] : [])];

/** The list as it is filtered on screen, every page of it. */
export function figureListPdf({ def, title, dates, rows, all, picks, oneDayList, byParty = false, printedAt = new Date(), into, more }: {
  def: FigureListDef;
  title: string;
  dates: string;
  /** The rows shown. */
  rows: readonly FigureRow[];
  /** Every row of the list, to name the filters. */
  all: readonly FigureRow[];
  picks: ListPicks;
  oneDayList: boolean;
  /** Purchase orders only: one line per party. */
  byParty?: boolean;
  printedAt?: Date;
  /** Several lists in one PDF: the one this goes on after, and whether another follows. */
  into?: jsPDF;
  more?: boolean;
}): jsPDF {
  const words = picksInWords(all, def, picks);
  const heading = (c: ListColumn) => (c.key === 'when' && !oneDayList && c.label === 'Time' ? 'Date' : headingUnit(c));
  const cell = (row: FigureRow, key: ListColumnKey) => (isMoney(key) ? (row[key] === undefined ? '' : listPdfMoney(row[key])) : key === 'rate' ? cellText(row, key, oneDayList).replace('₹', '') : cellText(row, key, oneDayList).replace(/₹/g, 'Rs. '));
  const lineCell = (line: OrderLine | undefined, key: OrderLineKey) => (key === 'lineAmount' && line?.amount !== undefined ? listPdfMoney(line.amount) : lineText(line, key).replace('₹', ''));
  const table = laidOut(def, rows, byParty);
  const foot = footCells(table.def, table.rows);
  const count = `${table.def === def ? '' : `${countText(table.rows.length, table.def.noun)}, `}${countText(rows.length, def.noun)}`;
  // One owner's list says whose it is under the title, over the date (Karan, 25 Dec evening)
  const ownerWords = ownerPicked(picks);
  return generateListPDF({
    title: title.toUpperCase(),
    subtitle: ownerWords ? `${dates}, ${count}` : dates,
    filters: words,
    plain: { heading: ownerWords ? `Creditor owner: ${ownerWords}` : count, intro: `Filters: ${words.length ? words.join('; ') : 'none, the whole list'}.` },
    // A party's PO numbers and a PO's rates are all printed, however many
    columns: table.def.columns.map((c) => ({ header: heading(c), width: c.width, align: amountColumns.includes(c.key) ? 'right' : 'left', ...((table.def !== def && c.key === 'entry') || c.key === 'rates' ? { maxLines: 40 } : {}) })),
    // A PO takes a line for each item; its own cells are on the first
    rows: table.rows.flatMap((row) => linesOf(row).map((line, i) => table.def.columns.map((c) => (isLineColumn(c.key) ? lineCell(line, c.key) : i === 0 ? cell(row, c.key) : '')))),
    ...(foot
      ? { totals: table.def.columns.map((c, i) => (i === 0 ? footLabel(table.def, table.rows.length) : isMoney(c.key) ? listPdfMoney(totalOf(rows, c.key)) : (foot[c.key] ?? '').replace('₹', ''))) }
      : {}),
    ...(notesOf(def, rows).length ? { notes: notesOf(def, rows) } : {}),
    printedAt,
    into,
    more,
  });
}

/** The list as a sheet of an Excel file: numbers and dates as such, a quantity's unit in a column of its own. */
export function figureListSheet({ byParty = false, oneDayList, name, ...list }: { def: FigureListDef; name?: string; rows: readonly FigureRow[]; oneDayList: boolean; byParty?: boolean }): XlsxSheet {
  const { def, rows } = laidOut(list.def, list.rows, byParty);
  const chars: Partial<Record<ListColumnKey, number>> = { when: 13, entry: 44, qty: 12, rate: 14, rates: 40, amount: 16, paid: 16, balance: 16, lineItem: 34, lineRate: 20, lineAmount: 18 };
  const lineCells = (line: OrderLine | undefined, key: OrderLineKey): XlsxCell[] =>
    key === 'lineQty' ? [line?.qty, line?.unit] : [key === 'lineItem' ? line?.item : key === 'lineRate' ? line?.rate : line?.amount];
  // On a PO's further lines its number, date, site and party stay, so a filter keeps them; its money does not, so a sum is right
  const cells = (row: FigureRow, key: ListColumnKey, line: OrderLine | undefined, first: boolean): XlsxCell[] =>
    isLineColumn(key) ? lineCells(line, key) : !first && isMoney(key) ? [undefined] : key === 'entry' ? [cellText(row, key, oneDayList)] : key === 'when' ? [oneDayList ? whenText(row, true) : { day: row.day }] : key === 'qty' ? [row.qty, row.unit] : key === 'rate' ? [row.rate] : [row[key]];
  const headings = def.columns.flatMap((c) => (c.key === 'qty' || c.key === 'lineQty' ? [c.label, 'Unit'] : [c.key === 'when' && c.label === 'Time' && !oneDayList ? 'Date' : headingUnit(c)]));
  const total =
    def.foot === 'none' || rows.length === 0
      ? undefined
      : def.columns.flatMap((c, i): XlsxCell[] =>
          i === 0
            ? [footLabel(def, rows.length)]
            : c.key === 'lineQty' || (c.key === 'qty' && def.foot === 'amount')
              ? ['', '']
              : c.key === 'qty'
              ? [totalQty(rows), rows[0].unit]
              : c.key === 'rate' && def.foot === 'average'
                ? [averageRate(rows)]
                : [isMoney(c.key) ? totalOf(rows, c.key) : '']
        );
  const body = rows.flatMap((row) => linesOf(row).map((line, i) => def.columns.flatMap((c) => cells(row, c.key, line, i === 0))));
  return {
    // A sheet's name holds 31 characters
    name: name ?? (def === list.def ? def.tab : 'POs by party'),
    rows: [headings, ...body, ...(total ? [total] : [])],
    widths: def.columns.flatMap((c) => (c.key === 'qty' || c.key === 'lineQty' ? [12, 9] : [chars[c.key] ?? 24])),
    boldRows: [0, ...(total ? [body.length + 1] : [])],
    filterRows: body.length + 1,
  };
}

/** The lists of some dates as sheets, one each, whole or for one site. A list with nothing in it keeps its headings. */
export const figureSheets = (data: DashboardData, ids: readonly FigureListId[], range: DayRange, today: string, picks: ListPicks = {}): XlsxSheet[] =>
  ids.map((id) => figureListSheet({ def: FIGURE_LISTS[id], rows: filterRows(figureRows(data, id, range, today), FIGURE_LISTS[id], picks), oneDayList: range.from === range.to }));
