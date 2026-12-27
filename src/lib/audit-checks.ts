import type { RecordRef } from './explorer-records';
import { MARKED_SETS, type Explorer, type ExploreRow, type SetId } from './explorer-sets';
import { invoiceNumberKey } from './invoice-numbers';
import { isDirectBillPO } from './diesel-po';
import { formatDate, formatINR } from './utils';

/**
 * What an Auditor should look at first (Sunny, 27 Dec): records that break a rule of thumb, found from the lists of the
 * Explore screen. Each is something to check, not a fault: the Auditor marks it checked, or asks about it.
 */
export type CheckId = 'no-delivery' | 'above-po' | 'same-amount' | 'back-dated' | 'same-person' | 'bank-changed' | 'deleted';
export const CHECKS: { id: CheckId; label: string; note: string }[] = [
  { id: 'no-delivery', label: 'Bill with no delivery', note: 'A bill was entered but nothing was received on its PO. Diesel and other POs billed without a delivery are left out.' },
  { id: 'above-po', label: 'Bill above the PO', note: 'The bill is a rupee or more above what was received at the PO’s prices.' },
  { id: 'same-amount', label: 'Same amount billed twice', note: 'The same party billed the same amount under another number within 30 days.' },
  { id: 'back-dated', label: 'Back-dated entry', note: 'It was entered more than 3 days after the date written on it.' },
  { id: 'bank-changed', label: 'Bank details changed', note: 'A party’s account number or IFSC was changed or removed.' },
  { id: 'deleted', label: 'Deleted entry', note: 'An entry was deleted in the app.' },
  { id: 'same-person', label: 'One person, two steps', note: 'The same person raised and approved it, made the PO and received the goods, or approved and paid the bill.' },
];
export const SAME_AMOUNT_DAYS = 30;
export const BACK_DATED_DAYS = 3;

export interface Finding extends RecordRef {
  check: CheckId;
  row: ExploreRow;
  /** The day it counts under for the dates at the top. */
  day: string;
  /** Why it is here: the English for say(), with its blanks. */
  why: string;
  fill?: Record<string, string | number>;
  /** The money it is about. */
  amount?: number;
  /** The other record it is about: the bill of the same amount. */
  other?: RecordRef;
}

/** Every sentence a finding can say, for the Hindi list to have. */
export const WHY = {
  noDelivery: 'Nothing was received on {po}',
  abovePO: '{more} above what was received',
  sameAmount: 'Same amount as bill {number} of {day}',
  backDated: 'Dated {day}, entered {n} days later',
  raisedApproved: '{name} raised and approved it',
  madeReceived: '{name} made the PO and received the goods',
  approvedPaid: '{name} approved and paid it',
} as const;

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const key = (v: unknown) => text(v).replace(/\s+/g, ' ').trim().toLowerCase();
const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const found = new WeakMap<Explorer, Finding[]>();

/** Everything to check, whatever its date, the latest first. One person on two steps comes last: on a small team it is the most common, and hides the rest. */
export function allFindings(explorer: Explorer): Finding[] {
  const known = found.get(explorer);
  if (known) return known;
  const out: Finding[] = [];
  const add = (check: CheckId, set: SetId, row: ExploreRow, why: string, fill?: Finding['fill'], more: Partial<Finding> = {}) =>
    out.push({ check, set, id: row.id, row, day: text(row.cells.date), why, fill, amount: typeof row.cells.amount === 'number' ? row.cells.amount : undefined, ...more });

  const { data } = explorer;
  const receivedPOs = new Set(data.grns.map((g) => g.po_id));
  const noDeliveryNeeded = new Set(data.pos.filter((p) => isDirectBillPO(p, data.challans)).map((p) => p.id));
  const bills = explorer.rows('bills');
  for (const bill of bills) {
    const pos = bill.po ?? [];
    if (pos.length && pos.every((id) => !receivedPOs.has(id) && !noDeliveryNeeded.has(id))) add('no-delivery', 'bills', bill, WHY.noDelivery, { po: text(bill.cells.po) || 'its PO' });
    const difference = Number(bill.cells.difference ?? 0);
    if (difference >= 1) add('above-po', 'bills', bill, WHY.abovePO, { more: formatINR(difference) }, { amount: difference });
  }

  const alike = new Map<string, ExploreRow[]>();
  for (const bill of bills) {
    if (!text(bill.cells.date) || !(Number(bill.cells.amount) > 0) || !key(bill.cells.party)) continue;
    const k = `${key(bill.cells.party)}|${bill.cells.amount}`;
    alike.set(k, [...(alike.get(k) ?? []), bill]);
  }
  for (const group of alike.values()) {
    const inOrder = [...group].sort((a, b) => text(a.cells.date).localeCompare(text(b.cells.date)) || a.id.localeCompare(b.id));
    inOrder.forEach((bill, i) => {
      // The nearest one before it; the shares of one bill for several sites have one number and are not two bills
      const earlier = inOrder.slice(0, i).reverse().find((b) => invoiceNumberKey(text(b.cells.number)) !== invoiceNumberKey(text(bill.cells.number)));
      if (!earlier || daysFrom(text(earlier.cells.date), text(bill.cells.date)) > SAME_AMOUNT_DAYS) return;
      add('same-amount', 'bills', bill, WHY.sameAmount, { number: text(earlier.cells.number), day: formatDate(text(earlier.cells.date)) }, { other: { set: 'bills', id: earlier.id } });
    });
  }

  // A bill carries the vendor's own date and always comes later, so it is not one of these
  for (const set of ['requirements', 'orders', 'challans', 'deliveries', 'payments'] as const) {
    for (const row of explorer.rows(set)) {
      const [dated, entered] = [text(row.cells.date), text(row.cells.entered)];
      const late = dated && entered ? daysFrom(dated, entered) : 0;
      if (late > BACK_DATED_DAYS) add('back-dated', set, row, WHY.backDated, { day: formatDate(dated), n: late }, { day: entered });
    }
  }

  for (const row of explorer.rows('requirements')) if (key(row.cells.raisedBy) && key(row.cells.raisedBy) === key(row.cells.approvedBy) && row.cells.approved) add('same-person', 'requirements', row, WHY.raisedApproved, { name: text(row.cells.approvedBy) });
  const madeBy = new Map(explorer.rows('orders').map((o) => [o.id, key(o.cells.raisedBy)]));
  for (const row of explorer.rows('deliveries')) if (key(row.cells.receivedBy) && madeBy.get(row.po?.[0] ?? '') === key(row.cells.receivedBy)) add('same-person', 'deliveries', row, WHY.madeReceived, { name: text(row.cells.receivedBy) });
  for (const row of explorer.rows('payments')) if (key(row.cells.paidBy) && key(row.cells.paidBy) === key(row.cells.approvedBy)) add('same-person', 'payments', row, WHY.approvedPaid, { name: text(row.cells.paidBy) });

  // Details added for the first time are not a change. The note begins with the party and what was done, which the list says already
  for (const row of explorer.rows('bank-changes')) if (!/added/i.test(text(row.cells.action))) add('bank-changed', 'bank-changes', row, text(row.cells.comment).replace(/^.*?: bank details \w+(, )?/i, ''));
  for (const row of explorer.rows('deleted')) add('deleted', 'deleted', row, text(row.cells.comment));

  const last = (f: Finding) => Number(f.check === 'same-person');
  out.sort((a, b) => last(a) - last(b) || b.day.localeCompare(a.day) || (b.amount ?? 0) - (a.amount ?? 0));
  found.set(explorer, out);
  return out;
}

export interface Where {
  site?: string;
  party?: string;
}
/** Whether a record is of this site and this party; a requirement is of the parties of its POs. */
export function isOf(explorer: Explorer, row: ExploreRow, { site, party }: Where): boolean {
  const { cells } = row;
  if (site && key(cells.site) !== key(site)) return false;
  if (!party || key(cells.party) === key(party)) return true;
  return cells.party === undefined && (row.po ?? []).some((id) => key(explorer.data.pos.find((p) => p.id === id)?.vendor_name) === key(party));
}

/** What to check for the dates at the top, at one site or with one party. */
export function findingsFor(explorer: Explorer, where: Where = {}): Finding[] {
  const { from, to } = explorer.range;
  return allFindings(explorer).filter((f) => f.day >= from && f.day <= to && isOf(explorer, f.row, where));
}

export interface MarkedRecord extends RecordRef {
  row: ExploreRow;
}
/** The records marked this way, whatever their dates: a question stays open until it is answered. The latest mark first. */
export function markedRecords(explorer: Explorer, state: 'checked' | 'question', where: Where = {}): MarkedRecord[] {
  const marks = [...(explorer.data.marks?.values() ?? [])].filter((m) => m.state === state && MARKED_SETS.has(m.set as SetId)).sort((a, b) => b.at.localeCompare(a.at));
  return marks.flatMap((m) => {
    const set = m.set as SetId;
    const row = explorer.rows(set).find((r) => r.id === m.id);
    return row && isOf(explorer, row, where) ? [{ set, id: m.id, row }] : [];
  });
}
