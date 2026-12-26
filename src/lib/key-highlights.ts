import { formatQty, lineAmount, roundMoney, subtractMoney, sumMoney } from './amounts';
import type { FigureListId, ListPicks, RateItem } from './dashboard-lists';
import type { DashboardData, FigureRow, Tone } from './dashboard-rows';
import type { DayReport, WaitingLine } from './day-report';
import { isCommittedPO } from './finance';
import type { MonthOverview } from './month-overview';
import type { PriceRow } from './monthly-report';
import { RATE_MARGIN_PERCENT, rateChecks } from './rate-check';
import { poDateOf } from './step-dates';
import { formatDate, formatINR, formatRate } from './utils';
import type { XlsxSheet } from './xlsx-writer';

/**
 * Key highlights at the top of the End of day and End of month reports (Sunny, 26 Dec): the few things worth knowing
 * first, in words. What needs attention comes before the plain figures, and a line with nothing to say is left out.
 */
export interface Highlight {
  id: string;
  tone: Tone;
  title: string;
  text: string;
  /** The list or the tab it was counted from. */
  list?: { id: FigureListId; picks?: ListPicks; rate?: RateItem };
  tab?: WaitingLine['tab'];
}

/** The sites of the End of month screen turn amber at 85% of their budget and red at all of it. */
export const NEAR_BUDGET = 85;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const share = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;
const largest = (rows: readonly FigureRow[]) => rows.reduce<FigureRow | undefined>((a, b) => (a && (a.amount ?? 0) >= (b.amount ?? 0) ? a : b), undefined);

/** The item bought that day whose rise over its last rate costs the most. */
function dearestRise(data: DashboardData, day: string): Highlight | undefined {
  const checks = rateChecks(data.pos);
  const rises = data.pos
    .filter((po) => isCommittedPO(po) && poDateOf(po) === day)
    .flatMap((po) => po.items.flatMap((line, i) => {
      const check = checks.get(`${po.id}|${i}`);
      return check?.last && check.extra ? [{ po, line, last: check.last, rise: check.rise!, extra: check.extra }] : [];
    }))
    .sort((a, b) => b.extra - a.extra);
  if (!rises.length) return undefined;
  const { po, line, last, rise, extra } = rises[0];
  return {
    id: 'rate-up',
    tone: 'bad',
    title: `${line.item_name.trim()} cost ${rise}% more than last time`,
    text: `${formatRate(line.rate)} per ${line.unit} from ${po.vendor_name}, against ${formatRate(last.rate)} on ${formatDate(last.day)}: ${formatINR(extra)} more on this order, before GST.${rises.length > 1 ? ` ${plural(rises.length - 1, 'other purchase')} also went up.` : ''}`,
    list: { id: 'orders', picks: { search: po.po_number } },
  };
}

export function dayHighlights(data: DashboardData, report: Pick<DayReport, 'day' | 'isToday' | 'waiting' | 'toApprove' | 'owed'>, rows: { orders: FigureRow[]; deliveries: FigureRow[]; payments: FigureRow[] }): Highlight[] {
  const out: Highlight[] = [];
  const short = rows.deliveries.filter((d) => d.status === 'Came short');
  if (short.length) {
    out.push({
      id: 'short', tone: 'bad', title: `${plural(short.length, 'delivery', 'deliveries')} came short`,
      text: `${short[0].entry}, ${short[0].site}${short.length > 1 ? `, and ${short.length - 1} more` : ''}.`,
      list: { id: 'deliveries', picks: { status: 'Came short' } },
    });
  }
  const rise = dearestRise(data, report.day);
  if (rise) out.push(rise);
  // What is open is a figure of now: it says nothing about an earlier day
  if (report.isToday) {
    const line = (id: string) => report.waiting.find((w) => w.id === id);
    const overdue = report.owed.due?.overdue;
    if (overdue?.count) out.push({ id: 'overdue', tone: 'bad', title: `${formatINR(overdue.amount)} is overdue to parties`, text: `${plural(overdue.count, 'bill')} past the credit days.`, tab: 'payments' });
    const late = line('late');
    if (late?.count) out.push({ id: 'late', tone: 'bad', title: `${plural(late.count, 'delivery is', 'deliveries are')} late`, text: `${late.note}.`, tab: late.tab });
    if (report.toApprove) {
      const kinds: [string, string][] = [['requirements', 'requirement'], ['pos', 'purchase order'], ['bills', 'bill'], ['advances', 'advance']];
      const parts = kinds.flatMap(([id, one]) => (line(id)?.count ? [plural(line(id)!.count, one)] : []));
      out.push({ id: 'approve', tone: 'wait', title: `${report.toApprove} waiting for approval`, text: `${parts.join(', ')}.` });
    }
  }
  const order = largest(rows.orders);
  if (order?.amount) {
    const total = sumMoney(rows.orders.map((r) => r.amount));
    out.push({
      id: 'largest-order', tone: 'plain', title: rows.orders.length > 1 ? `Largest order: ${formatINR(order.amount)}` : `One order: ${formatINR(order.amount)}`,
      text: `${order.party}, for ${order.site}${rows.orders.length > 1 ? `. ${share(order.amount, total)} of the ${formatINR(total)} ordered` : ''}.`,
      list: { id: 'orders', picks: { search: order.number } },
    });
  }
  const paid = largest(rows.payments);
  if (paid?.amount) {
    const total = sumMoney(rows.payments.map((r) => r.amount));
    out.push({
      id: 'largest-payment', tone: 'plain', title: rows.payments.length > 1 ? `Largest payment: ${formatINR(paid.amount)}` : `One payment: ${formatINR(paid.amount)}`,
      text: `${paid.party}, for ${paid.site}${rows.payments.length > 1 ? `. ${share(paid.amount, total)} of the ${formatINR(total)} paid` : ''}.`,
      list: { id: 'payments' },
    });
  }
  return out;
}

/** The item whose change against last month's rate moved the most money on this month's quantity, up or down. */
function rateMove(rates: readonly PriceRow[], up: boolean): Highlight | undefined {
  const moved = rates
    .filter((r) => r.previousRate !== undefined && r.changePct !== undefined && (up ? r.changePct > RATE_MARGIN_PERCENT : r.changePct < -RATE_MARGIN_PERCENT))
    .map((r) => ({ ...r, cost: Math.abs(roundMoney(subtractMoney(lineAmount(r.quantity, r.rate), lineAmount(r.quantity, r.previousRate!)))) }))
    .sort((a, b) => b.cost - a.cost)[0];
  if (!moved) return undefined;
  return {
    id: up ? 'rate-up' : 'rate-down',
    tone: up ? 'bad' : 'good',
    title: `${moved.item} cost ${Math.abs(moved.changePct!)}% ${up ? 'more' : 'less'} than last month`,
    text: `${formatRate(moved.rate)} per ${moved.unit} on average, against ${formatRate(moved.previousRate!)}: about ${formatINR(moved.cost)} ${up ? 'more' : 'less'} on ${formatQty(moved.quantity)} ${moved.unit}, before GST.`,
    list: { id: 'rate', rate: { item: moved.item, unit: moved.unit } },
  };
}

export function monthHighlights(o: Omit<MonthOverview, 'highlights'>): Highlight[] {
  const out: Highlight[] = [];
  const tight = o.sites.filter((s) => (s.budgetPct ?? 0) >= NEAR_BUDGET).sort((a, b) => b.budgetPct! - a.budgetPct!);
  if (tight.length) {
    const over = tight.filter((s) => s.budgetPct! >= 100);
    const named = over.length ? over : tight;
    out.push({
      id: 'budget', tone: over.length ? 'bad' : 'wait',
      title: `${named.length === 1 ? `${named[0].site} has` : `${named.length} sites have`} used ${over.length ? 'all of' : 'most of'} ${named.length === 1 ? 'its' : 'their'} budget`,
      text: `${named.slice(0, 3).map((s) => `${s.site} ${s.budgetPct}%`).join(', ')}${named.length > 3 ? ` and ${named.length - 3} more` : ''} used so far.`,
      list: { id: 'orders', ...(named.length === 1 ? { picks: { site: named[0].siteId } } : {}) },
    });
  }
  const { total, late, ages, bridge } = o.owed;
  if (late > 0) {
    const oldest = ages.find((a) => a.age === 'Over 90 days late')?.amount ?? 0;
    out.push({ id: 'late', tone: 'bad', title: `${formatINR(late)} owed to parties is late`, text: `${share(late, total)} of the ${formatINR(total)} owed.${oldest > 0 ? ` ${formatINR(oldest)} is over 90 days late.` : ''}`, list: { id: 'owed' } });
  }
  const rise = rateMove(o.rates, true);
  if (rise) out.push(rise);
  const slow = [...o.parties].sort((a, b) => b.late - a.late || b.amount - a.amount)[0];
  if (slow?.late) out.push({ id: 'late-party', tone: 'wait', title: `${slow.party} had the most late deliveries`, text: `${slow.late} of ${plural(slow.onTime + slow.late, 'delivery', 'deliveries')} on this month's orders came late.`, list: { id: 'orders', picks: { party: slow.key } } });
  const ordered = o.heads.find((h) => h.id === 'orders')!;
  if (ordered.amount > 0) {
    const [site, party] = [o.sites[0], [...o.parties].sort((a, b) => b.amount - a.amount)[0]];
    const most = [o.sites.length > 1 ? `${site.site} ordered the most (${share(site.amount, ordered.amount)})` : '', o.parties.length > 1 ? `${party.party} got the most (${share(party.amount, ordered.amount)})` : ''].filter(Boolean);
    out.push({ id: 'ordered', tone: 'plain', title: `${formatINR(ordered.amount)} was ordered`, text: `${ordered.note}.${most.length ? ` ${most.join('; ')}.` : ''}`, list: { id: 'orders' } });
  }
  const moved = subtractMoney(total, bridge.opening);
  if (moved !== 0) {
    out.push({
      id: 'owed', tone: 'plain', title: `Owed to parties went ${moved > 0 ? 'up' : 'down'} by ${formatINR(Math.abs(moved))}`,
      text: `${formatINR(bridge.opening)} when ${o.name} began, ${formatINR(total)} ${o.isCurrent ? 'now' : 'when it ended'}.`, list: { id: 'owed' },
    });
  }
  const fall = rateMove(o.rates, false);
  if (fall) out.push(fall);
  return out;
}

/** The highlights as the first sheet of an Excel file; none when there is nothing to say. */
export const highlightSheets = (title: string, highlights: readonly Highlight[]): XlsxSheet[] =>
  highlights.length ? [{ name: 'Key highlights', rows: [[`Key highlights, ${title}`], ...highlights.map((h) => [h.title, h.text])], widths: [52, 110], boldRows: [0] }] : [];
