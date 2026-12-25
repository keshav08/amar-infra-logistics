import type { PurchaseOrder } from '@/types';
import { lineAmount, roundMoney, subtractMoney } from './amounts';
import { isCommittedPO } from './finance';
import { rateItemKey } from './monthly-report';
import { poDateOf } from './step-dates';

/**
 * Each item bought, held against what was paid before (Sunny, 25 Dec): dearer than the last time it was bought, or
 * than another party's last rate. Rates are before GST and freight, for the same item name and unit.
 */

/** A rate moves by paise from one bill to the next; only more than this counts. */
export const RATE_MARGIN_PERCENT = 0.5;
/** Another party's rate is worth naming only while it is recent. */
export const OTHER_RATE_DAYS = 90;

export interface RateSeen {
  rate: number;
  day: string;
  party: string;
  po: string;
}
export interface RateCheck {
  /** `${po.id}|${place of the line}`. */
  id: string;
  /** The purchase before this one, from any party. */
  last?: RateSeen;
  /** Above the last rate, in percent; below it is negative. */
  rise?: number;
  /** What the rise costs on this quantity. */
  extra?: number;
  /** The lowest last rate of the other parties, when it is lower than this one. */
  cheaper?: RateSeen;
  /** What that rate would have saved on this quantity. */
  saving?: number;
}

const percent = (now: number, before: number) => Math.round(((now - before) / before) * 1000) / 10;
const partyKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();
const daysApart = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/** Every line with a rate, on a PO that is not cancelled, against the approved POs before it. */
export function rateChecks(pos: readonly PurchaseOrder[]): Map<string, RateCheck> {
  const inOrder = [...pos].filter((p) => p.status !== 'Cancelled').sort((a, b) => poDateOf(a).localeCompare(poDateOf(b)) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  // The last rate of each party for each item, as the POs go by
  const seen = new Map<string, Map<string, RateSeen>>();
  const out = new Map<string, RateCheck>();
  for (const po of inOrder) {
    const day = poDateOf(po);
    const bought: [string, RateSeen][] = [];
    po.items.forEach((line, i) => {
      if (!(line.rate > 0) || !(line.quantity > 0)) return;
      const key = rateItemKey(line.item_name, line.unit);
      const own = partyKey(po.vendor_name);
      const before = [...(seen.get(key) ?? new Map<string, RateSeen>())];
      const last = before.map(([, s]) => s).reduce<RateSeen | undefined>((a, b) => (a && a.day > b.day ? a : b), undefined);
      const others = before.filter(([p, s]) => p !== own && daysApart(s.day, day) <= OTHER_RATE_DAYS && percent(line.rate, s.rate) > RATE_MARGIN_PERCENT).map(([, s]) => s);
      const cheaper = others.reduce<RateSeen | undefined>((a, b) => (a && a.rate <= b.rate ? a : b), undefined);
      const rise = last ? percent(line.rate, last.rate) : undefined;
      const cost = (than: number) => roundMoney(subtractMoney(lineAmount(line.quantity, line.rate), lineAmount(line.quantity, than)));
      out.set(`${po.id}|${i}`, {
        id: `${po.id}|${i}`,
        ...(last ? { last, rise, ...(rise! > RATE_MARGIN_PERCENT ? { extra: cost(last.rate) } : {}) } : {}),
        ...(cheaper ? { cheaper, saving: cost(cheaper.rate) } : {}),
      });
      bought.push([key, { rate: line.rate, day, party: po.vendor_name.trim(), po: po.po_number }]);
    });
    // A PO's own lines are not compared with one another, and one not approved sets no rate
    if (isCommittedPO(po)) for (const [key, s] of bought) (seen.get(key) ?? seen.set(key, new Map()).get(key)!).set(partyKey(s.party), s);
  }
  return out;
}

export type RateResult = 'Above the last rate' | 'Cheaper from another party' | 'Below the last rate' | 'Same as the last rate' | 'First time bought';
export function rateResults(c: RateCheck): RateResult[] {
  const out: RateResult[] = [];
  if (c.extra) out.push('Above the last rate');
  if (c.cheaper) out.push('Cheaper from another party');
  if (!out.length) out.push(!c.last ? 'First time bought' : c.rise! < -RATE_MARGIN_PERCENT ? 'Below the last rate' : 'Same as the last rate');
  return out;
}
