import type { jsPDF } from 'jspdf';
import { formatQty, sumMoney } from './amounts';
import {
  deliveryRows,
  dieselRows,
  lowStockRows,
  monthBillRows,
  NO_VEHICLE,
  OWED_AGES,
  orderRows,
  owedAt,
  paymentRows,
  returnRows,
  stockRows,
  storeUseBySite,
  totalAmount,
  totalQty,
  type DashboardData,
  type DayRange,
  type FigureRow,
  type OwedAge,
} from './dashboard-rows';
import { budgetUsed } from './day-report';
import { isDirectBillPO } from './diesel-po';
import { grnVerifierIds, verifiersPending } from './grn-verify';
import { posAwaitingInvoice } from './invoice-queue';
import { monthHighlights, type Highlight } from './key-highlights';
import { monthLabel, monthlyReport, previousMonthOf, type PriceRow } from './monthly-report';
import { generateListPDF, listPdfMoney, type ListPDFRow } from './pdf-generator';
import { addDaysToDateKey } from './requirement-date';
import { poDateOf, receivedDateOf } from './step-dates';
import { formatDate, formatINR, formatRate, toLocalDateKey } from './utils';

/** The Director's End of month screen: what the month ordered, received, billed and paid, and what is open before it closes. */

export type HeadId = 'orders' | 'deliveries' | 'billed' | 'payments';
export interface MonthHead {
  id: HeadId;
  name: string;
  amount: number;
  note: string;
}

export interface CloseCheck {
  id: 'invoices' | 'receipts' | 'bills' | 'stock';
  label: string;
  done: string;
  note: string;
  state: 'done' | 'open' | 'off';
}

export interface SiteSpendRow {
  siteId: string;
  site: string;
  amount: number;
  /** Goods issued to it from our stores this month, before GST; not in `amount`. */
  fromStore: number;
  /** Everything the site has spent so far against its budget; none when no budget is set. */
  budgetPct?: number;
}

export interface PartyMonthRow {
  /** The name in lower case, as the lists filter by it. */
  key: string;
  party: string;
  amount: number;
  onTime: number;
  late: number;
  avgDays?: number;
}

export interface MonthOverview {
  month: string;
  label: string;
  /** "December". */
  name: string;
  isCurrent: boolean;
  range: DayRange;
  /** Days of the month gone, and in it. */
  day: number;
  days: number;
  lastDay: string;
  /** What the month is compared with: the same days of the month before while it runs, all of it once it is over. */
  previousLabel: string;
  highlights: Highlight[];
  checks: CloseCheck[];
  heads: MonthHead[];
  /** Every site that ordered, most first. */
  sites: SiteSpendRow[];
  owed: {
    total: number;
    ages: { age: OwedAge; amount: number; bills: number }[];
    late: number;
    /** From what was owed when the month began to what is owed now. The last line is what the others leave over. */
    bridge: { opening: number; bills: number; paid: number; returns: number; other: number };
  };
  trend: { month: string; name: string; ordered: number; paid: number }[];
  rates: PriceRow[];
  parties: PartyMonthRow[];
  diesel: { litres: number; amount: number; vehicles: number; highest?: { vehicle: string; litres: number } };
  stock: { issues: number; receipts: number; low: number; counted: number };
  returns: { amount: number; returns: number; returnsAmount: number; notes: number; notesAmount: number };
}

const TREND_MONTHS = 6;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const monthName = (month: string, style: 'long' | 'short' = 'long') => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: style, timeZone: 'UTC' });
};

export function nextMonthOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** The month's days, up to today while it runs. */
export function monthRange(month: string, today: string): DayRange & { lastDay: string } {
  const lastDay = addDaysToDateKey(`${nextMonthOf(month)}-01`, -1);
  return { from: `${month}-01`, to: today < lastDay && today >= `${month}-01` ? today : lastDay, lastDay };
}

/** "12% more than 1 to 24 November". */
function against(now: number, before: number, label: string): string {
  if (!(before > 0)) return now > 0 ? `Nothing in ${label}` : `Nothing in ${label} either`;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return `About the same as ${label}`;
  // Past ten times, a percentage says less than the amount
  if (pct > 1000) return `${formatINR(before)} in ${label}`;
  return `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} than ${label}`;
}

function closeChecks(data: DashboardData, range: DayRange, bills: readonly FigureRow[]): CloseCheck[] {
  const inMonth = (day: string) => day >= range.from && day <= range.to;
  const open = (left: number, note: string, clear: string): Pick<CloseCheck, 'note' | 'state'> => (left > 0 ? { note, state: 'open' } : { note: clear, state: 'done' });

  // POs with goods received in the month, and diesel POs dated in it, which are billed with no receipt
  const toBill = new Set([
    ...data.grns.filter((g) => inMonth(receivedDateOf(g))).map((g) => g.po_id),
    ...data.pos.filter((p) => isDirectBillPO(p, data.challans) && inMonth(poDateOf(p))).map((p) => p.id),
  ]);
  const unbilled = posAwaitingInvoice(data.pos, data).filter((r) => toBill.has(r.po.id)).length;

  const named = grnVerifierIds(data.settings).length > 0;
  const from = data.settings.grn_verify_from;
  const toVerify = named ? data.grns.filter((g) => inMonth(receivedDateOf(g)) && (!from || Date.parse(g.created_at) >= Date.parse(from))) : [];
  const unverified = toVerify.filter((g) => verifiersPending(g, data.settings).length > 0).length;

  const waiting = bills.filter((b) => b.status === 'Waiting for approval').length;
  const counts = data.stockCounts.filter((c) => inMonth(toLocalDateKey(c.counted_at ?? c.updated_at)));
  const none = { done: 'None', note: 'Nothing to check', state: 'done' as const };

  return [
    { id: 'invoices', label: 'Invoices uploaded', ...(toBill.size ? { done: `${toBill.size - unbilled} of ${toBill.size} POs`, ...open(unbilled, `${unbilled} still to come`, 'All in') } : none) },
    { id: 'receipts', label: 'Receipts verified', ...(!named ? { done: 'Not in use', note: 'Nobody is named to verify', state: 'off' as const } : toVerify.length ? { done: `${toVerify.length - unverified} of ${toVerify.length}`, ...open(unverified, `${unverified} still to verify`, 'All verified') } : none) },
    { id: 'bills', label: 'Bills approved', ...(bills.length ? { done: `${bills.length - waiting} of ${bills.length}`, ...open(waiting, `${waiting} waiting for the Director`, 'All approved') } : none) },
    { id: 'stock', label: 'Stock count', ...(counts.length ? { done: plural(counts.length, 'item'), note: `Last corrected ${formatDate(counts.map((c) => toLocalDateKey(c.counted_at ?? c.updated_at)).sort().at(-1))}`, state: 'done' as const } : { done: 'Not done', note: 'No count entered this month', state: 'open' as const }) },
  ];
}

export function monthOverview(data: DashboardData, month: string, today: string): MonthOverview {
  const { lastDay, ...range } = monthRange(month, today);
  const isCurrent = today.slice(0, 7) === month;
  const day = Number(range.to.slice(8));
  const days = Number(lastDay.slice(8));
  const previous = previousMonthOf(month);
  const previousLast = monthRange(previous, '9999-12-31').lastDay;
  // A month still running is held against the same days of the one before, not against all of it
  const part = isCurrent && day < days;
  const previousDay = Math.min(day, Number(previousLast.slice(8)));
  const before: DayRange = { from: `${previous}-01`, to: part ? `${previous}-${String(previousDay).padStart(2, '0')}` : previousLast };
  const previousLabel = part ? (previousDay === 1 ? `1 ${monthName(previous)}` : `1 to ${previousDay} ${monthName(previous)}`) : monthName(previous);

  const orders = orderRows(data, range);
  const deliveries = deliveryRows(data, range);
  const bills = monthBillRows(data, month);
  const payments = paymentRows(data, range);
  const returned = returnRows(data, range);
  const report = monthlyReport(data, month);
  const ordered = totalAmount(orders);
  const billed = totalAmount(bills);
  const paid = totalAmount(payments);
  const partiesOf = (rows: readonly FigureRow[]) => new Set(rows.map((r) => r.party.trim().toLowerCase())).size;

  const used = budgetUsed(data);
  const siteTotals = new Map<string, SiteSpendRow>();
  const issued = stockRows(data, range, 'out');
  const siteTotal = (siteId: string, site: string) => siteTotals.get(siteId) ?? { siteId, site, amount: 0, fromStore: 0, budgetPct: used.get(siteId) };
  for (const r of orders) {
    const held = siteTotal(r.siteId, r.site);
    siteTotals.set(r.siteId, { ...held, amount: sumMoney([held.amount, r.amount]) });
  }
  for (const [id, use] of storeUseBySite(issued)) if (use.amount > 0) siteTotals.set(id, { ...siteTotal(id, use.site), fromStore: use.amount });

  const owed = owedAt(data, range.to, today);
  const opening = owedAt(data, addDaysToDateKey(range.from, -1), today).total;
  const returnsTotal = totalAmount(returned);
  const ages = OWED_AGES.map((age) => {
    const rows = owed.rows.filter((r) => r.age === age);
    return { age, amount: totalAmount(rows), bills: rows.length };
  });

  const trend: MonthOverview['trend'] = [];
  for (let m = month, i = 0; i < TREND_MONTHS; i++, m = previousMonthOf(m)) {
    const r = monthRange(m, today);
    trend.unshift({ month: m, name: monthName(m, 'short'), ordered: m === month ? ordered : totalAmount(orderRows(data, r)), paid: m === month ? paid : totalAmount(paymentRows(data, r)) });
  }

  const delivered = new Map(report.deliveries.map((d) => [d.party.toLowerCase(), d]));
  const diesel = dieselRows(data, range);
  const highest = diesel.find((d) => d.entry !== NO_VEHICLE);
  const notes = returned.filter((r) => r.group === 'Credit note');
  const goodsBack = returned.filter((r) => r.group === 'Return');

  const o: Omit<MonthOverview, 'highlights'> = {
    month,
    label: monthLabel(month),
    name: monthName(month),
    isCurrent,
    range,
    day,
    days,
    lastDay,
    previousLabel,
    checks: closeChecks(data, range, bills),
    heads: [
      { id: 'orders', name: 'Ordered', amount: ordered, note: against(ordered, totalAmount(orderRows(data, before)), previousLabel) },
      { id: 'deliveries', name: 'Received', amount: totalAmount(deliveries), note: against(totalAmount(deliveries), totalAmount(deliveryRows(data, before)), previousLabel) },
      { id: 'billed', name: 'Billed', amount: billed, note: bills.length ? `${plural(bills.length, 'bill')} from ${plural(partiesOf(bills), 'party', 'parties')}, by bill date` : `No bill is dated in ${monthName(month)}` },
      { id: 'payments', name: 'Paid', amount: paid, note: against(paid, totalAmount(paymentRows(data, before)), previousLabel) },
    ],
    sites: [...siteTotals.values()].sort((a, b) => b.amount - a.amount || b.fromStore - a.fromStore || a.site.localeCompare(b.site)),
    owed: {
      total: owed.total,
      ages,
      late: sumMoney(ages.filter((a) => / late$/.test(a.age)).map((a) => a.amount)),
      bridge: { opening, bills: billed, paid, returns: returnsTotal, other: sumMoney([owed.total, -opening, -billed, paid, returnsTotal]) },
    },
    trend,
    rates: report.prices,
    parties: report.byParty.map((p) => {
      const d = delivered.get(p.name.toLowerCase());
      return { key: p.name.trim().toLowerCase(), party: p.name, amount: p.amount, onTime: d?.onTime ?? 0, late: d?.late ?? 0, avgDays: d?.avgDays };
    }),
    diesel: {
      litres: totalQty(diesel),
      amount: totalAmount(diesel),
      vehicles: diesel.filter((d) => d.entry !== NO_VEHICLE).length,
      ...(highest ? { highest: { vehicle: highest.entry, litres: highest.qty ?? 0 } } : {}),
    },
    stock: {
      issues: issued.length,
      receipts: stockRows(data, range, 'in').length,
      low: lowStockRows(data, today).length,
      counted: data.stockCounts.filter((c) => { const d = toLocalDateKey(c.counted_at ?? c.updated_at); return d >= range.from && d <= range.to; }).length,
    },
    returns: { amount: returnsTotal, returns: goodsBack.length, returnsAmount: totalAmount(goodsBack), notes: notes.length, notesAmount: totalAmount(notes) },
  };
  return { ...o, highlights: monthHighlights(o) };
}

/** "up 6.0%", "down 4.8%", "no change", or "new this month". */
export function rateChange(price: Pick<PriceRow, 'changePct' | 'previousRate'>): string {
  if (price.previousRate === undefined || price.changePct === undefined) return 'not bought last month';
  if (price.changePct === 0) return 'no change';
  return `${price.changePct > 0 ? 'up' : 'down'} ${Math.abs(price.changePct).toFixed(1)}%`;
}

/** "Goods from store ₹500, ₹1,680 in all"; nothing when the store sent none. */
export const storeWords = (s: Pick<SiteSpendRow, 'amount' | 'fromStore'>): string => (s.fromStore ? `Goods from store ${formatINR(s.fromStore)}, ${formatINR(sumMoney([s.amount, s.fromStore]))} in all` : '');

/** The month on paper: every site and party that ordered, not only the five largest on the screen. */
export function monthOverviewPdf(o: MonthOverview, printedAt = new Date()): jsPDF {
  const plain = (text: string) => text.replace(/₹/g, 'Rs. ');
  const line = (what: string, amount: number | undefined, note = ''): string[] => [what, amount === undefined ? '' : listPdfMoney(amount), plain(note)];
  const group = (label: string): ListPDFRow => ({ kind: 'group', label });
  const b = o.owed.bridge;
  const rows: ListPDFRow[] = [
    ...(o.highlights.length ? [group('Key highlights'), ...o.highlights.map((h) => line(plain(h.title), undefined, h.text))] : []),
    group('The month in four figures'),
    ...o.heads.map((h) => line(h.name, h.amount, h.note)),
    group(`Closing ${o.name}`),
    ...o.checks.map((c) => line(c.label, undefined, `${c.done}. ${c.note}`)),
    group('Spend by site'),
    ...(o.sites.length ? o.sites.map((s) => line(s.site, s.amount, [s.budgetPct === undefined ? 'No budget set' : `${s.budgetPct}% of budget used so far`, storeWords(s)].filter(Boolean).join('. '))) : [line('Nothing was ordered', undefined)]),
    group('Owed to parties, by age'),
    ...o.owed.ages.filter((a) => a.amount > 0).map((a) => line(a.age, a.amount, plural(a.bills, 'bill'))),
    line('Owed in all', o.owed.total),
    group('How it got there'),
    line(`Owed when ${o.name} began`, b.opening),
    line(`Bills dated in ${o.name}`, b.bills),
    line('Paid', -b.paid),
    line('Returns and credit notes', -b.returns),
    ...(b.other ? [line('Advances set off, TDS and other', b.other)] : []),
    group('Rates against last month (before GST)'),
    ...(o.rates.length ? o.rates.map((r): string[] => [`${r.item}, per ${r.unit}`, formatRate(r.rate).replace('₹', ''), plain(r.previousRate === undefined ? rateChange(r) : `${formatRate(r.previousRate)} last month, ${rateChange(r)}`)]) : [line('No rates this month', undefined)]),
    group('Parties: spend and deliveries'),
    ...o.parties.map((p) => line(p.party, p.amount, p.onTime + p.late ? `${p.onTime} of ${p.onTime + p.late} on time${p.avgDays === undefined ? '' : `, ${p.avgDays} ${p.avgDays === 1 ? 'day' : 'days'} on average`}` : 'No dated delivery yet')),
    group('Diesel, stock and returns'),
    line('Diesel ordered', o.diesel.amount, `${formatQty(o.diesel.litres)} L, ${plural(o.diesel.vehicles, 'vehicle')}`),
    line('Head Office stock', undefined, `${plural(o.stock.issues, 'issue')}, ${plural(o.stock.receipts, 'receipt')}, ${o.stock.low} running low`),
    line('Returns and credit notes', o.returns.amount, `${plural(o.returns.returns, 'return')}, ${plural(o.returns.notes, 'credit note')}`),
  ];
  return generateListPDF({
    title: 'END OF MONTH',
    subtitle: o.isCurrent ? `1 to ${o.day} ${o.name}, month still running` : 'Whole month',
    filters: [],
    plain: { heading: o.label, intro: `Compared with ${o.previousLabel}. Amounts include GST unless a line says otherwise.`, portrait: true },
    columns: [
      { header: 'What', width: 44 },
      { header: 'Amount (Rs.)', width: 18, align: 'right' },
      { header: 'Note', width: 38 },
    ],
    rows,
    printedAt,
  });
}
