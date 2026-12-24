import type { Challan } from '@/types';
import { plainRecordNumber } from './record-numbers';

/**
 * A merged challan (client 15 Dec, item 1): several POs for one site, on one vehicle, as one challan. The
 * POs can be of different parties (Sunny, 22 Dec): each keeps its own party, so its receipt, bill and payment stay its own.
 * Each PO keeps its own challan record; the records share challan_group_id, the number, vehicle and date.
 */

/** What a challan from our own store carries in place of a PO number. */
export const FROM_STOCK = 'From stock';

type GroupEntry = Pick<Challan, 'po_id' | 'po_number' | 'site_to_id' | 'site_from_id' | 'site_from_name'> &
  Partial<Pick<Challan, 'vehicle_number' | 'date' | 'stock_issue'>>;

/** Why these challans cannot be one merged challan, or null. */
export function challanGroupProblem(entries: readonly GroupEntry[], headOfficeIds: ReadonlySet<string> = new Set()): string | null {
  if (entries.length < 2) return 'Pick at least two POs to merge into one challan.';
  // One of its records can be what our own store sends on the same vehicle (Karan, 24 Dec evening)
  const fromStore = entries.filter((e) => e.stock_issue);
  if (fromStore.length > 1 || fromStore.some((e) => e.po_id)) return 'What the store sends goes on a challan once, beside the POs.';
  if (entries.some((e) => !e.po_id && !e.stock_issue)) return 'A merged challan is made of POs only.';
  if (new Set(entries.map((e) => e.po_id)).size !== entries.length) return 'A PO can be in a merged challan only once.';
  if (entries.some((e) => !e.stock_issue && headOfficeIds.has(e.site_from_id))) return 'A merged challan is what vendors deliver, not an issue from Head Office stock.';
  if (new Set(entries.map((e) => e.site_to_id)).size > 1) return 'One challan goes to one site: these POs are for different sites.';
  if (new Set(entries.map((e) => e.vehicle_number ?? '')).size > 1 || new Set(entries.map((e) => e.date ?? '')).size > 1) {
    return 'The POs of a merged challan share one vehicle and one date.';
  }
  return null;
}

/**
 * A new challan's number under its PO or requirement: CHAL/2026-0102/1, then /2. Digits only, without the device tag an
 * older PO or a requirement carries (Karan, 22 Dec: CHAL/2026-0102-8N/1). It counts on from every challan that reads the
 * same without its tag, so no number is given twice.
 */
export function nextChallanNumber(existing: readonly string[], ref: string, series = 'CHAL'): string {
  const plain = plainRecordNumber(ref).replace(/^(PO|REQ)-/, '');
  const stem = `${series}/${plain}/`;
  let last = 0;
  for (const number of existing) {
    const match = /^(.*)\/(\d+)$/.exec(number);
    if (!match || !match[1].startsWith(`${series}/`)) continue;
    const of = match[1].slice(series.length + 1);
    // PO-2026-0102-8N and 2026-0102 are the same reference; "REQ-" only lets the tag be read off
    if (`${series}/${plainRecordNumber(`REQ-${of}`).replace(/^REQ-/, '')}/` === stem) last = Math.max(last, parseInt(match[2], 10));
  }
  return `${stem}${last + 1}`;
}

/** The next merged challan number of the year: CHAL/M/2026-0001, a series of its own. */
export function nextMergedChallanNumber(existing: readonly string[], year: string): string {
  const prefix = `CHAL/M/${year}-`;
  const highest = existing.reduce((max, n) => {
    if (!n.startsWith(prefix)) return max;
    const seq = Number(n.slice(prefix.length));
    return Number.isFinite(seq) ? Math.max(max, seq) : max;
  }, 0);
  return `${prefix}${String(highest + 1).padStart(4, '0')}`;
}

/** A merged challan's records, read off a list: one row per group, the first PO's record standing for it. */
export function groupChallans<C extends Pick<Challan, 'id' | 'challan_group_id' | 'po_number' | 'group_po_numbers'>>(challans: readonly C[]): { lead: C; members: C[] }[] {
  const groups = new Map<string, C[]>();
  for (const c of challans) {
    const key = c.challan_group_id ?? `one:${c.id}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].map((members) => {
    const order = members[0].group_po_numbers ?? [];
    const sorted = order.length ? [...members].sort((a, b) => order.indexOf(a.po_number) - order.indexOf(b.po_number)) : members;
    return { lead: sorted[0], members: sorted };
  });
}

/**
 * A challan is saved whole: when the server refuses one record of a merged challan (the store no longer holds that
 * much), the others sent with it are refused too, with the same reason, so no half of it is recorded.
 */
export function refusalsForGroup(records: readonly Pick<Challan, 'id' | 'challan_group_id'>[], refused: ReadonlyMap<string, string>): Map<string, string> {
  const why = new Map<string, string>();
  for (const r of records) {
    const reason = refused.get(r.id);
    if (r.challan_group_id && reason) why.set(r.challan_group_id, reason);
  }
  return new Map(records.flatMap((r) => (r.challan_group_id && why.has(r.challan_group_id) ? [[r.id, why.get(r.challan_group_id)!] as const] : [])));
}

/** The PO numbers a challan row shows: all of a merged challan's, or its own. */
export const challanPOText = (c: Pick<Challan, 'po_number' | 'group_po_numbers'>) => (c.group_po_numbers?.length ? c.group_po_numbers.join(', ') : c.po_number);

/** The parties a challan's goods come from, each once, in PO order. */
export const challanParties = (members: readonly Pick<Challan, 'vendor_name'>[]): string[] => [...new Set(members.map((c) => c.vendor_name).filter(Boolean))];

/**
 * The server's check of new merged-challan records sent together: each group's records must agree on site,
 * number, vehicle and date, and be for different POs. Refused records by id, with why.
 */
export function mergedChallanRefusals(
  records: readonly Pick<Challan, 'id' | 'challan_group_id' | 'po_id' | 'site_to_id' | 'challan_number' | 'vehicle_number' | 'date'>[]
): Map<string, string> {
  const refused = new Map<string, string>();
  const groups = new Map<string, typeof records[number][]>();
  for (const r of records) if (r.challan_group_id) groups.set(r.challan_group_id, [...(groups.get(r.challan_group_id) ?? []), r]);
  for (const members of groups.values()) {
    const same = (pick: (r: (typeof members)[number]) => string) => new Set(members.map(pick)).size === 1;
    const agree = same((r) => r.site_to_id) && same((r) => r.challan_number) && same((r) => r.vehicle_number) && same((r) => r.date);
    const distinct = new Set(members.map((r) => r.po_id)).size === members.length;
    if (!agree || !distinct) members.forEach((r) => refused.set(r.id, 'A merged challan carries different POs to one site, with one number, vehicle and date.'));
  }
  return refused;
}
