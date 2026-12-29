import type { jsPDF } from 'jspdf';
import type { PurchaseOrder } from '@/types';
import { formatQty, subtractQty, sumMoney, sumQty } from './amounts';
import { clockTime, DAY_TABS, FIGURE_LISTS, figureListPdf, figureRows, figureSheets, filterRows, lineText } from './dashboard-lists';
import {
  approvedRows,
  billRows,
  deliveryRows,
  dieselRows,
  inTimeOrder,
  lowStockRows,
  NO_VEHICLE,
  oneDay,
  orderRows,
  owedAt,
  paymentRows,
  raisedRows,
  stockRows,
  storeUseBySite,
  totalAmount,
  totalQty,
  type DashboardData,
  type FigureRow,
  type OrderLine,
  type PaymentRow,
} from './dashboard-rows';
import { ageingDays, awaitsPaymentApproval, isCommittedPO, labelSite, outstandingAmountOf, poLineOf } from './finance';
import { dayHighlights, highlightSheets, type Highlight } from './key-highlights';
import { posAwaitingInvoice } from './invoice-queue';
import { dueInfo } from './payment-due';
import { generateListPDF, listPdfMoney, type ListPDFRow } from './pdf-generator';
import { addDaysToDateKey } from './requirement-date';
import { siteSpendLines, spendBySite } from './site-spend';
import { isStorePlace } from './store-places';
import { stuckWork } from './stuck-work';
import { formatDate, formatINR, formatRate, toLocalDateKey } from './utils';
import type { XlsxCell, XlsxSheet } from './xlsx-writer';

/** The Director's End of day screen: one day from requirement to payment, site by site, and what is still open. */

export type StageId = 'raised' | 'approved' | 'orders' | 'deliveries' | 'bills' | 'payments';

export interface Stage {
  id: StageId;
  name: string;
  count: number;
  /** Rupees, for the steps that have them. */
  amount?: number;
  /** "from 4 sites", "3 still waiting", "6 not uploaded yet". */
  note?: string;
  noteWaits?: boolean;
  /** Against the day before: "3 more", "₹80,000 less", "the same". */
  change: string;
}

export interface SiteDayRow {
  siteId: string;
  site: string;
  raised: number;
  ordered: number;
  received: number;
  paid: number;
  /** Goods issued to it from our stores, before GST. */
  fromStore: number;
  toApprove: number;
}

export interface WaitingLine {
  id: string;
  label: string;
  count: number;
  note: string;
  tab: 'requirements' | 'pos' | 'payments' | 'stock' | 'invoice';
  /** Late or overdue: shown in red. */
  late?: boolean;
}

export interface DayEvent {
  id: string;
  at?: string;
  siteId: string;
  /** What kind of entry: "Requirement", "Purchase order"... */
  kind: string;
  text: string;
  entry: string;
  who: string;
  party: string;
  amount?: number;
  /** What each item of a PO or a delivery costs, with GST. */
  rates?: string;
  /** The items of a PO that has more than one, listed under the entry and not in its text. */
  lines?: OrderLine[];
  status: string;
  tone: FigureRow['tone'];
}

export interface DayReport {
  day: string;
  isToday: boolean;
  previousDay: string;
  highlights: Highlight[];
  stages: Stage[];
  sites: SiteDayRow[];
  /** Sites with nothing entered that day (and, today, nothing to approve). */
  quietSites: number;
  toApprove: number;
  waiting: WaitingLine[];
  paid: { amount: number; payments: number; parties: number; modes: { mode: string; count: number; amount: number }[]; advances: number; tds: number };
  owed: { total: number; parties: number; owedBack: number; due?: { overdue: DueTotal; tomorrow: DueTotal; week: DueTotal } };
  stock: { litres: number; vehicles: number; unnamedDiesel: boolean; received: number; issues: number; short: number; low: number };
  events: DayEvent[];
}
export interface DueTotal {
  count: number;
  amount: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const waited = (days: number[]) => {
  const most = days.length ? Math.max(...days) : 0;
  return most > 0 ? `Oldest has waited ${plural(most, 'day')}` : 'All from today';
};

function countChange(now: number, before: number): string {
  if (now === before) return 'the same';
  return now > before ? `${now - before} more` : `${before - now} less`;
}
function moneyChange(now: number, before: number): string {
  const diff = sumMoney([now, -before]);
  if (diff === 0) return 'the same';
  return `${formatINR(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}`;
}

/** What is open now, whatever its day; zero lines stay, so the Director sees that nothing is late. */
export function waitingNow(data: DashboardData, today: string, siteId?: string): WaitingLine[] {
  const here = <T extends { site_id: string }>(rows: readonly T[]) => (siteId ? rows.filter((r) => r.site_id === siteId) : [...rows]);
  const at = new Date(`${today}T12:00:00`);
  const days = (iso: string | undefined) => (iso ? ageingDays(toLocalDateKey(iso), at) : 0);
  const requirements = here(data.requirements).filter((r) => r.status === 'Submitted');
  const pos = here(data.pos).filter((p) => p.status === 'Pending Approval');
  const bills = here(data.payments).filter((p) => awaitsPaymentApproval(p) && outstandingAmountOf(p) > 0);
  const advances = here(data.advances).filter((a) => a.status === 'Requested');
  const invoices = posAwaitingInvoice(here(data.pos), data);
  const stuck = stuckWork({ requirements: [], pos: here(data.pos), payments: here(data.payments), challans: data.challans, invoices: data.invoices, advances: [], vendors: data.vendors, awaitsOrder: data.awaitsOrder }, today);
  const line = (id: string) => stuck.find((l) => l.id === id);
  const late = line('late_deliveries');
  const overdue = line('bills_overdue');
  const low = lowStockRows(data, today).length;
  const none = 'None waiting';
  return [
    { id: 'requirements', label: 'Requirements to approve', count: requirements.length, note: requirements.length ? waited(requirements.map((r) => days(r.created_at))) : none, tab: 'requirements' },
    { id: 'pos', label: 'Purchase orders to approve', count: pos.length, note: pos.length ? waited(pos.map((p) => days(p.created_at))) : none, tab: 'pos' },
    { id: 'bills', label: 'Bills to approve', count: bills.length, note: bills.length ? formatINR(sumMoney(bills.map(outstandingAmountOf))) : none, tab: 'payments' },
    ...(advances.length ? [{ id: 'advances', label: 'Advances to approve', count: advances.length, note: formatINR(sumMoney(advances.map((a) => a.amount))), tab: 'pos' as const }] : []),
    { id: 'invoices', label: 'Invoices not uploaded', count: invoices.length, note: invoices.length ? `Oldest delivery was ${plural(Math.max(...invoices.map((i) => days(i.firstReceivedAt))), 'day')} ago` : none, tab: 'invoice' },
    ...(siteId ? [] : [{ id: 'low', label: 'Items running low', count: low, note: low ? 'In Head Office stock' : none, tab: 'stock' as const }]),
    { id: 'late', label: 'Late deliveries', count: late?.count ?? 0, note: late ? `The oldest is ${plural(late.oldestDays ?? 0, 'day')} late` : 'None late', tab: 'pos', late: true },
    { id: 'overdue', label: 'Bills overdue', count: overdue?.count ?? 0, note: overdue ? formatINR(overdue.amount) : 'None overdue', tab: 'payments', late: true },
  ];
}

const approvalsIn = (lines: readonly WaitingLine[]) => lines.filter((l) => ['requirements', 'pos', 'bills', 'advances'].includes(l.id)).reduce((n, l) => n + l.count, 0);

/** Everything entered for a day, in the order it happened. */
export function dayEvents(data: DashboardData, day: string): DayEvent[] {
  const range = oneDay(day);
  const event = (kind: string, verb: string, rows: FigureRow[], ratesLead = 'at ') =>
    rows.map((r): DayEvent => {
      const lines = r.lines && r.lines.length > 1 ? r.lines : undefined;
      return {
      id: `${kind}-${r.id}`, at: r.at, siteId: r.siteId, kind, entry: r.entry, who: r.person ?? '', party: r.party, amount: r.amount, rates: r.rates || undefined, lines, status: r.status, tone: r.tone,
      text: `${kind} ${verb}: ${lines && r.number ? `${r.number}, ${plural(lines.length, 'item')}` : r.entry}${r.rates && !lines ? `, ${ratesLead}${r.rates}` : ''}${r.amount ? `, ${formatINR(r.amount)}` : ''}${r.party ? `, ${r.party}` : ''}. ${r.site}.`,
      };
    });
  return [
    ...event('Requirement', 'raised', raisedRows(data, range)),
    ...event('Requirement', 'approved', approvedRows(data, range)).map((e) => ({ ...e, id: `approved-${e.id}`, kind: 'Approval' })),
    // An order's rates already read "4 Nos at ₹10", quantity first
    ...event('Purchase order', 'made', orderRows(data, range), ''),
    ...event('Delivery', 'received', deliveryRows(data, range)),
    ...event('Invoice', 'logged', billRows(data, range)),
    ...event('Payment', 'made', paymentRows(data, range)),
  ].sort((a, b) => inTimeOrder({ ...a, day } as unknown as FigureRow, { ...b, day } as unknown as FigureRow));
}

export function dayReport(data: DashboardData, day: string, today: string): DayReport {
  const range = oneDay(day);
  const previousDay = addDaysToDateKey(day, -1);
  const before = oneDay(previousDay);
  const isToday = day === today;
  const raised = raisedRows(data, range);
  const approved = approvedRows(data, range);
  const orders = orderRows(data, range);
  const deliveries = deliveryRows(data, range);
  const bills = billRows(data, range);
  const payments = paymentRows(data, range);
  const waiting = waitingNow(data, today);
  const open = (id: string) => waiting.find((l) => l.id === id)?.count ?? 0;
  const money = (rows: FigureRow[], earlier: FigureRow[]) => ({ count: rows.length, amount: totalAmount(rows), change: moneyChange(totalAmount(rows), totalAmount(earlier)) });
  const raisedAt = new Set(raised.map((r) => r.siteId)).size;

  const stages: Stage[] = [
    { id: 'raised', name: 'Requirements raised', count: raised.length, note: raised.length ? `from ${plural(raisedAt, 'site')}` : undefined, change: countChange(raised.length, raisedRows(data, before).length) },
    // What still waits is a figure of now: it says nothing about an earlier day
    { id: 'approved', name: 'Approved', count: approved.length, change: countChange(approved.length, approvedRows(data, before).length), ...(isToday ? { note: `${open('requirements')} still waiting`, noteWaits: open('requirements') > 0 } : {}) },
    { id: 'orders', name: 'Purchase orders', ...money(orders, orderRows(data, before)) },
    { id: 'deliveries', name: 'Deliveries received', ...money(deliveries, deliveryRows(data, before)) },
    { id: 'bills', name: 'Invoices logged', ...money(bills, billRows(data, before)), ...(isToday && open('invoices') ? { note: `${open('invoices')} not uploaded yet`, noteWaits: true } : {}) },
    { id: 'payments', name: 'Payments made', ...money(payments, paymentRows(data, before)) },
  ];

  const bySite = new Map<string, SiteDayRow>();
  const siteRow = (siteId: string, site: string) => {
    const held = bySite.get(siteId) ?? { siteId, site, raised: 0, ordered: 0, received: 0, paid: 0, fromStore: 0, toApprove: 0 };
    bySite.set(siteId, held);
    return held;
  };
  for (const r of raised) siteRow(r.siteId, r.site).raised++;
  for (const r of [...approved, ...bills]) siteRow(r.siteId, r.site);
  const add = (rows: FigureRow[], key: 'ordered' | 'received' | 'paid') => rows.forEach((r) => { const s = siteRow(r.siteId, r.site); s[key] = sumMoney([s[key], r.amount]); });
  add(orders, 'ordered');
  add(deliveries, 'received');
  add(payments, 'paid');
  const issued = stockRows(data, range, 'out');
  for (const [id, use] of storeUseBySite(issued)) siteRow(id, use.site).fromStore = use.amount;
  if (isToday) {
    const approvals = [
      ...data.requirements.filter((r) => r.status === 'Submitted'),
      ...data.pos.filter((p) => p.status === 'Pending Approval'),
      ...data.payments.filter((p) => awaitsPaymentApproval(p) && outstandingAmountOf(p) > 0),
      ...data.advances.filter((a) => a.status === 'Requested'),
    ];
    for (const r of approvals) siteRow(r.site_id, labelSite(r.site_id, data.sites, r.site_name).siteName).toApprove++;
  }
  const sites = [...bySite.values()].sort((a, b) => b.ordered - a.ordered || b.received - a.received || b.paid - a.paid || b.fromStore - a.fromStore || b.raised + b.toApprove - (a.raised + a.toApprove) || a.site.localeCompare(b.site));
  const openSites = data.sites.filter((s) => s.approval_status === 'Approved' && s.active !== false && !isStorePlace(s.id));

  const modes = new Map<string, { mode: string; count: number; amount: number }>();
  for (const p of payments) {
    const m = modes.get(p.status) ?? { mode: p.status, count: 0, amount: 0 };
    modes.set(p.status, { ...m, count: m.count + 1, amount: sumMoney([m.amount, p.amount]) });
  }
  const owed = owedAt(data, day, today);
  const diesel = dieselRows(data, range);
  const toApprove = approvalsIn(waiting);
  const owes: DayReport['owed'] = { total: owed.total, parties: owed.parties, owedBack: owed.owedBack, ...(isToday ? { due: dueTotals(data, today) } : {}) };

  return {
    day,
    isToday,
    previousDay,
    highlights: dayHighlights(data, { day, isToday, waiting, toApprove, owed: owes }, { orders, deliveries, payments }),
    stages,
    sites,
    quietSites: openSites.filter((s) => !bySite.has(s.id)).length,
    toApprove,
    waiting,
    paid: {
      amount: totalAmount(payments),
      payments: payments.length,
      parties: new Set(payments.map((p) => p.party.trim().toLowerCase()).filter(Boolean)).size,
      modes: [...modes.values()].sort((a, b) => b.amount - a.amount),
      advances: totalAmount(payments.filter((p: PaymentRow) => p.advance)),
      tds: sumMoney(payments.map((p) => p.tds)),
    },
    owed: owes,
    stock: {
      litres: totalQty(diesel),
      vehicles: diesel.filter((d) => d.entry !== NO_VEHICLE).length,
      unnamedDiesel: diesel.some((d) => d.entry === NO_VEHICLE),
      received: new Set(stockRows(data, range, 'in').map((r) => `${r.group}|${r.entry}`)).size,
      issues: new Set(issued.map((r) => r.person)).size,
      short: deliveries.filter((d) => d.status === 'Came short').length,
      low: open('low'),
    },
    events: dayEvents(data, day),
  };
}

/** Bills overdue, due tomorrow, and due in the next 7 days: the same rule as the morning alert and the Payments tab. */
function dueTotals(data: DashboardData, today: string) {
  const zero = (): DueTotal => ({ count: 0, amount: 0 });
  const out = { overdue: zero(), tomorrow: zero(), week: zero() };
  const add = (t: DueTotal, amount: number) => {
    t.count++;
    t.amount = sumMoney([t.amount, amount]);
  };
  for (const bill of data.payments) {
    const info = dueInfo(bill, data.vendors, today);
    if (!info || info.state === 'later') continue;
    add(info.state === 'overdue' ? out.overdue : out.week, info.amount);
    if (info.days === 1) add(out.tomorrow, info.amount);
  }
  return out;
}

export interface SiteDay {
  siteId: string;
  site: string;
  raised: { count: number; waiting: number };
  ordered: DueTotal;
  received: DueTotal & { short: number };
  paid: DueTotal;
  /** Goods issued to it from our stores, before GST. */
  fromStore: DueTotal & { noRate: number };
  /** All the site has spent against its budget; none when it has no budget. */
  budgetUsedPct?: number;
  events: DayEvent[];
  /** Only for today: what is open now. */
  waiting?: { toApprove: number; late: number; invoices: number };
  /** Only for today: goods due tomorrow on open POs. */
  expected?: { id: string; goods: string; from: string }[];
}

/** What is still to come on a PO, by line. */
function toCome(po: PurchaseOrder, data: Pick<DashboardData, 'grns'>): string[] {
  const grns = data.grns.filter((g) => g.po_id === po.id);
  return po.items.flatMap((line) => {
    const got = sumQty(grns.filter((g) => poLineOf(po, g.item_name, g.po_line_id)?.id === line.id).map((g) => g.qty_received));
    const left = subtractQty(line.quantity, got);
    return left > 0 ? [`${formatQty(left)} ${line.unit} ${line.item_name}`] : [];
  });
}

/** What a site has used of its budget, over every approved PO so far; none when no budget is set. */
export function budgetUsed(data: Pick<DashboardData, 'pos' | 'grns' | 'sites'>): Map<string, number> {
  const spend = spendBySite(siteSpendLines({ pos: data.pos.filter(isCommittedPO), grns: data.grns, sites: data.sites }));
  return new Map(data.sites.filter((s) => s.allocated_budget > 0).map((s) => [s.id, Math.round(((spend.get(s.id)?.spend ?? 0) / s.allocated_budget) * 100)]));
}

export function siteDay(data: DashboardData, siteId: string, day: string, today: string): SiteDay {
  const range = oneDay(day);
  const mine = <R extends FigureRow>(rows: R[]) => rows.filter((r) => r.siteId === siteId);
  const raised = mine(raisedRows(data, range));
  const sum = (rows: FigureRow[]): DueTotal => ({ count: rows.length, amount: totalAmount(rows) });
  const deliveries = mine(deliveryRows(data, range));
  const waiting = day === today ? waitingNow(data, today, siteId) : undefined;
  const count = (id: string) => waiting?.find((l) => l.id === id)?.count ?? 0;
  const tomorrow = addDaysToDateKey(today, 1);
  const issued = mine(stockRows(data, range, 'out'));
  return {
    siteId,
    site: labelSite(siteId, data.sites).siteName,
    raised: { count: raised.length, waiting: raised.filter((r) => r.tone === 'wait').length },
    ordered: sum(mine(orderRows(data, range))),
    received: { ...sum(deliveries), short: deliveries.filter((d) => d.status === 'Came short').length },
    paid: sum(mine(paymentRows(data, range))),
    fromStore: { ...sum(issued), noRate: storeUseBySite(issued).get(siteId)?.noRate ?? 0 },
    budgetUsedPct: budgetUsed(data).get(siteId),
    events: dayEvents(data, day).filter((e) => e.siteId === siteId && e.kind !== 'Approval'),
    ...(waiting
      ? {
          waiting: { toApprove: approvalsIn(waiting), late: count('late'), invoices: count('invoices') },
          expected: data.pos
            .filter((p) => p.site_id === siteId && (p.status === 'Issued' || p.status === 'Partially Received') && p.delivery_date && toLocalDateKey(p.delivery_date) === tomorrow)
            .flatMap((p) => toCome(p, data).map((goods, i) => ({ id: `${p.id}#${i}`, goods, from: `${p.vendor_name}, ${p.po_number}` }))),
        }
      : {}),
  };
}

/** "Thursday, 24 December 2026", or "Thu, 24 Dec 2026". */
export function dayName(day: string, style: 'long' | 'short' = 'long'): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { weekday: style, day: 'numeric', month: style, year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d))).replace(/^(\w+) /, '$1, ');
}

/** The day on paper: its six steps, each site, what is open, the money and the entries. */
export function dayReportPdf(report: DayReport, printedAt = new Date()): jsPDF {
  const line = (what: string, count: string | number, amount: number | undefined, note: string): string[] => [what, String(count), amount === undefined ? '' : listPdfMoney(amount), note];
  const plain = (text: string) => text.replace(/₹/g, 'Rs. ');
  const group = (label: string): ListPDFRow => ({ kind: 'group', label });
  const against = report.isToday ? 'yesterday' : 'the day before';
  const rows: ListPDFRow[] = [
    ...(report.highlights.length ? [group('Key highlights'), ...report.highlights.map((h) => line(plain(h.title), '', undefined, plain(h.text)))] : []),
    group('The day, from requirement to payment'),
    ...report.stages.map((s) => line(s.name, s.count, s.amount, plain([s.change === 'the same' ? `The same as ${against}` : `${s.change} than ${against}`, s.note].filter(Boolean).join('; ')))),
    group('Site by site (amount ordered)'),
    ...(report.sites.length
      ? report.sites.map((s) => line(s.site, s.raised ? `${s.raised} raised` : '', s.ordered, plain(`Received ${formatINR(s.received)}; paid ${formatINR(s.paid)}${s.fromStore ? `; from store ${formatINR(s.fromStore)}` : ''}${s.toApprove ? `; ${s.toApprove} to approve` : ''}`)))
      : [line('No site had an entry this day', '', undefined, '')]),
    ...(report.isToday ? [group('Still waiting'), ...report.waiting.map((w) => line(w.label, w.count, undefined, plain(w.note)))] : []),
    group('Money'),
    line('Paid', report.paid.payments, report.paid.amount, report.paid.payments ? `To ${plural(report.paid.parties, 'party', 'parties')}` : ''),
    ...report.paid.modes.map((m) => line(`  ${m.mode}`, m.count, m.amount, '')),
    ...(report.paid.advances ? [line('  Of this, advances', '', report.paid.advances, '')] : []),
    ...(report.paid.tds ? [line('  TDS held back', '', report.paid.tds, '')] : []),
    line(report.isToday ? 'Owed to parties' : 'Owed to parties at the end of the day', report.owed.parties, report.owed.total, plural(report.owed.parties, 'party', 'parties')),
    ...(report.owed.due ? [line('  Overdue', report.owed.due.overdue.count, report.owed.due.overdue.amount, 'By credit days'), line('  Due in the next 7 days', report.owed.due.week.count, report.owed.due.week.amount, 'By credit days')] : []),
    group('What happened, in order'),
    ...(report.events.length
      ? report.events.flatMap((e) => [
          line(e.at ? clockTime(e.at) : 'No time', '', undefined, plain(`${e.text}${e.who ? ` ${e.who}` : ''}`)),
          ...(e.lines ?? []).map((l) => line(`  ${l.item}`, lineText(l, 'lineQty'), l.amount, l.rate === undefined ? (l.qty === undefined ? '' : 'No rate') : plain(`at ${formatRate(l.rate)} with GST`))),
        ])
      : [line('Nothing was entered for this day', '', undefined, '')]),
  ];
  return generateListPDF({
    title: 'END OF DAY',
    subtitle: report.isToday ? 'Today so far' : 'Whole day',
    filters: [],
    plain: { heading: formatDate(report.day), intro: `${dayName(report.day)}. Amounts and PO rates include GST; goods from store are at rates before GST.`, portrait: true },
    columns: [
      { header: 'What', width: 28 },
      { header: 'Count', width: 11, align: 'right' },
      { header: 'Amount (Rs.)', width: 16, align: 'right' },
      { header: 'Note', width: 45, maxLines: 30 },
    ],
    rows,
    printedAt,
  });
}

/** The day as an Excel file: its figures, its sites, and each of its six lists, the same as on the screen. */
export function daySheets(data: DashboardData, report: DayReport, today: string): XlsxSheet[] {
  const sites = report.sites.map((s): XlsxCell[] => [s.site, s.raised, s.ordered, s.received, s.paid, s.fromStore, ...(report.isToday ? [s.toApprove] : [])]);
  const headings = ['Site', 'Raised', 'Ordered (Rs.)', 'Received (Rs.)', 'Paid (Rs.)', 'From store (Rs.)', ...(report.isToday ? ['To approve'] : [])];
  const top: XlsxCell[][] = [
    [`End of day, ${dayName(report.day)}`],
    ['Step', 'Number', 'Amount (Rs.)'],
    ...report.stages.map((s): XlsxCell[] => [s.name, s.count, s.amount]),
    ['Owed to parties', report.owed.parties, report.owed.total],
    [],
  ];
  return [
    ...highlightSheets(dayName(report.day), report.highlights),
    { name: 'Day', rows: [...top, headings, ...sites], widths: [32, 12, 16, 16, 16, 16, 12], boldRows: [0, 1, top.length] },
    ...figureSheets(data, DAY_TABS, oneDay(report.day), today),
  ];
}

/** One site's day as one PDF: each of its lists that has something in it, or undefined when none has. */
export function siteDayPdf(data: DashboardData, siteId: string, day: string, today: string, printedAt = new Date()): jsPDF | undefined {
  const site = labelSite(siteId, data.sites).siteName;
  const lists = DAY_TABS.map((id) => ({ def: FIGURE_LISTS[id], all: figureRows(data, id, oneDay(day), today) }))
    .map((l) => ({ ...l, rows: filterRows(l.all, l.def, { site: siteId }) }))
    .filter((l) => l.rows.length > 0);
  return lists.reduce<jsPDF | undefined>(
    (into, l, i) => figureListPdf({ ...l, title: l.def.title, dates: `${site}, ${dayName(day)}`, picks: { site: siteId }, oneDayList: true, printedAt, into, more: i < lists.length - 1 }),
    undefined
  );
}
