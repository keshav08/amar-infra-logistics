import type { GoodsReceiptNote, PurchaseOrder } from '@/types';
import { sumMoney, sumQty } from './amounts';
import { owedAt, totalAmount, type OwedRow } from './dashboard-rows';
import { isDirectBillPO } from './diesel-po';
import type { Explorer, ExploreRow } from './explorer-sets';
import { isCommittedPO } from './finance';
import { rateItemKey } from './monthly-report';
import { lifeDays, type LifeRow } from './requirement-lifecycle';
import { siteSpendLines, spendBySite } from './site-spend';
import { poDateOf, receivedDateOf } from './step-dates';

/** One site, or one party, on one screen (Sunny, 25 Dec). It adds nothing up its own way: each figure is another screen's. */

export type PlaceKind = 'sites' | 'parties';
export interface PlaceRef {
  kind: PlaceKind;
  id: string;
}

const key = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const words = (row: ExploreRow, f: string) => String(row.cells[f] ?? '');

export interface Owes {
  total: number;
  overdue: number;
  rows: OwedRow[];
}
const owes = (rows: OwedRow[]): Owes => ({ total: totalAmount(rows), overdue: totalAmount(rows.filter((r) => (r.daysLate ?? 0) > 0)), rows });

export interface SitePage {
  name: string;
  row: ExploreRow;
  budget?: number;
  /** All that its approved POs come to, whatever the date, less what Head Office kept: Home's own figure. */
  spend: number;
  owes: Owes;
  /** Not finished, the ones over their limit first. */
  waiting: LifeRow[];
  parties: { name: string; amount: number; orders: number }[];
  materials: { name: string; amount: number }[];
}

export function sitePage(explorer: Explorer, id: string): SitePage | undefined {
  const { data, today } = explorer;
  const row = explorer.rows('sites').find((r) => r.id === id);
  if (!row) return undefined;
  const name = words(row, 'site');
  const committed = data.pos.filter(isCommittedPO);
  const own = committed.filter((p) => p.site_id === id);
  const byName = <T>(items: readonly T[], nameOf: (t: T) => string, amountOf: (t: T) => number) => {
    const held = new Map<string, { name: string; amounts: number[] }>();
    for (const t of items) {
      const n = nameOf(t);
      (held.get(key(n)) ?? held.set(key(n), { name: n, amounts: [] }).get(key(n))!).amounts.push(amountOf(t));
    }
    return [...held.values()].map((h) => ({ name: h.name, amount: sumMoney(h.amounts), orders: h.amounts.length })).sort((a, b) => b.amount - a.amount);
  };
  return {
    name, row,
    budget: data.sites.find((s) => s.id === id)?.allocated_budget || undefined,
    spend: spendBySite(siteSpendLines({ pos: committed, grns: data.grns, sites: data.sites })).get(id)?.spend ?? 0,
    owes: owes(owedAt(data, today, today).rows.filter((r) => r.siteId === id)),
    waiting: waitingOf(explorer.life().filter((r) => r.siteId === id)),
    parties: byName(own, (p) => p.vendor_name.trim(), (p) => p.grand_total || 0),
    materials: byName(explorer.rows('order-items').filter((r) => key(words(r, 'site')) === key(name) && r.cells.counted === 'Yes'), (r) => words(r, 'material'), (r) => Number(r.cells.amount ?? 0)),
  };
}
const waitingOf = (rows: LifeRow[]) => rows.filter((r) => r.at !== 'finished' && r.at !== 'stopped' && r.at !== 'asked').sort((a, b) => (b.over ?? 0) - (a.over ?? 0) || (b.waited ?? 0) - (a.waited ?? 0));

export interface RateLine {
  key: string;
  item: string;
  unit: string;
  /** Each PO's rate for it, oldest first. */
  points: { day: string; rate: number; po: string; qty: number }[];
}
export interface LateDelivery {
  po: PurchaseOrder;
  due: string;
  /** Not come at all, or not all of it, when there is none. */
  came?: string;
  days: number;
}
export interface PartyPage {
  name: string;
  row: ExploreRow;
  owes: Owes;
  waiting: LifeRow[];
  rates: RateLine[];
  /** POs with a delivery date that has passed or was met, and those of them that were late. */
  due: number;
  late: LateDelivery[];
  receipts: number;
  short: { grn: GoodsReceiptNote; site: string }[];
  dearer: ExploreRow[];
}

export function partyPage(explorer: Explorer, id: string): PartyPage | undefined {
  const { data, today } = explorer;
  const row = explorer.rows('parties').find((r) => r.id === id);
  if (!row) return undefined;
  const name = words(row, 'party');
  const is = (n: string | undefined) => key(n) === key(name);
  const pos = data.pos.filter((p) => is(p.vendor_name) && isCommittedPO(p));
  const ids = new Set(pos.map((p) => p.id));

  const rates = new Map<string, RateLine>();
  for (const po of [...pos].sort((a, b) => poDateOf(a).localeCompare(poDateOf(b)))) {
    for (const l of po.items) {
      if (!(l.rate > 0)) continue;
      const k = rateItemKey(l.item_name, l.unit);
      if (!rates.has(k)) rates.set(k, { key: k, item: l.item_name.trim(), unit: l.unit, points: [] });
      rates.get(k)!.points.push({ day: poDateOf(po), rate: l.rate, po: po.po_number, qty: l.quantity });
    }
  }

  const received = data.grns.filter((g) => ids.has(g.po_id));
  const withDate = pos.flatMap((po) => {
    const due = po.delivery_date?.slice(0, 10);
    if (!due || isDirectBillPO(po, data.challans)) return [];
    const done = po.status === 'Received';
    const came = received.filter((g) => g.po_id === po.id).map(receivedDateOf).sort().at(-1);
    if (done ? !came : due >= today) return [];
    return [{ po, due, ...(done ? { came } : {}), days: lifeDays(due, done ? came : today)! }];
  });
  return {
    name, row,
    owes: owes(owedAt(data, today, today).rows.filter((r) => is(r.party))),
    waiting: waitingOf(explorer.life().filter((r) => r.parties.some(is))),
    rates: [...rates.values()].sort((a, b) => b.points.length - a.points.length || a.item.localeCompare(b.item)),
    due: withDate.length,
    late: withDate.filter((d) => d.days > 0).sort((a, b) => Number(Boolean(a.came)) - Number(Boolean(b.came)) || b.days - a.days),
    receipts: received.length,
    short: received.filter((g) => sumQty([g.short_qty]) > 0).map((grn) => ({ grn, site: grn.site_name })).sort((a, b) => receivedDateOf(b.grn).localeCompare(receivedDateOf(a.grn))),
    dearer: explorer.rows('rate-check').filter((r) => is(words(r, 'party')) && (r.cells.extra || r.cells.saving)).sort((a, b) => words(b, 'date').localeCompare(words(a, 'date'))),
  };
}
