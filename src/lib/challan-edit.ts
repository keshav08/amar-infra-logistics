import type { Challan, ChallanEditChanges, ChallanEditRequest } from '@/types';
import { isHeadOfficeChallan } from './head-office-stock';
import { subtractQty, sumQty } from './amounts';
import { formatDate } from './utils';

/**
 * Changing a challan after it is saved (Sunny, 20 Dec): the vehicle, the date, the e-way bill, the remarks and what
 * each line sends, and on a merged challan which POs it carries. Only the Director changes one straight away; anyone
 * else asks, and the change waits on the challan until the Director approves or refuses it. Only a challan still on
 * its way can change: once the site has received or refused it, the receipt stands.
 */

/** Where a challan's goods come from: a vendor's delivery against a PO, or an issue from Head Office / the store. */
export type ChallanSource = 'vendor' | 'store';

export function challanSource(challan: Pick<Challan, 'stock_issue' | 'site_from_id' | 'site_from_name' | 'vendor_id'>, hoIds: Set<string>): ChallanSource {
  return challan.stock_issue || isHeadOfficeChallan(challan, hoIds) ? 'store' : 'vendor';
}

/** The record of a merged challan that holds its edit request and history: the first PO's. */
export const editHolder = (members: readonly Challan[]): Challan | undefined => members[0];

/** Why this challan (all its records, when merged) cannot be changed now, or null. */
export function challanEditProblem(members: readonly Challan[]): string | null {
  if (members.length === 0) return 'Challan not found.';
  if (members.some((c) => c.status && c.status !== 'Dispatched')) {
    return members.some((c) => c.status === 'Rejected')
      ? 'The site has refused this challan: it cannot be changed.'
      : 'The site has received this challan: it cannot be changed. Return the goods or delete the receipt instead.';
  }
  return null;
}

/** Lines whose quantity cannot change: a balance kept at Head Office, or extra goods put into the store's stock, has a receipt behind it. */
export function quantityLocked(line: Challan['lines'][number]): boolean {
  return ((line.stock_qty ?? 0) > 0 && line.qty_site_needs !== undefined) || (line.qty_kept_store ?? 0) > 0;
}

/** Whether a change asks for anything at all. */
/** Whether the change cancels the whole challan: every PO taken off it. */
export const cancelsChallan = (members: readonly Challan[], changes: ChallanEditChanges) =>
  members.length > 0 && members.every((m) => changes.remove_challan_ids?.includes(m.id));

export function isEmptyEdit(members: readonly Challan[], changes: ChallanEditChanges): boolean {
  const lead = members[0];
  if (!lead) return true;
  const differs = (a: string | undefined, b: string | undefined) => a !== undefined && (a ?? '') !== (b ?? '');
  if (differs(changes.vehicle_number, lead.vehicle_number)) return false;
  if (differs(changes.taken_by_name, lead.taken_by_name)) return false;
  if (differs(changes.date, lead.challan_date || lead.date)) return false;
  if (differs(changes.eway_bill_number, lead.eway_bill_number)) return false;
  if (differs(changes.remarks, lead.remarks)) return false;
  if ((changes.remove_challan_ids ?? []).length > 0) return false;
  const lines = new Map(members.flatMap((c) => c.lines).map((l) => [l.id, l]));
  return !(changes.lines ?? []).some((l) => lines.has(l.line_id) && Math.abs((lines.get(l.line_id)?.qty_sent_site ?? 0) - l.qty_sent_site) > 1e-9);
}

/** Why the change itself is wrong, before any stock or PO check, or null. */
export function changesProblem(members: readonly Challan[], changes: ChallanEditChanges): string | null {
  if (isEmptyEdit(members, changes)) return 'Nothing was changed.';
  const removing = new Set(changes.remove_challan_ids ?? []);
  if ([...removing].some((id) => !members.some((c) => c.id === id))) return 'That PO is not on this challan.';
  const lines = new Map(members.flatMap((c) => c.lines).map((l) => [l.id, l]));
  for (const l of changes.lines ?? []) {
    const line = lines.get(l.line_id);
    if (!line) return 'That line is not on this challan.';
    if (!Number.isFinite(l.qty_sent_site) || l.qty_sent_site < 0) return `${line.item_name}: enter the quantity sent (0 or more).`;
    if (Math.round(l.qty_sent_site * 1000) / 1000 !== l.qty_sent_site) return `${line.item_name}: quantities can have up to 3 decimals.`;
    if (quantityLocked(line) && Math.abs(line.qty_sent_site - l.qty_sent_site) > 1e-9) {
      return `${line.item_name}: part of this line was kept at Head Office, so its quantity cannot change. Delete and re-enter the challan instead.`;
    }
  }
  // Every PO that stays still sends something
  for (const c of members.filter((m) => !removing.has(m.id))) {
    const sent = c.lines.map((line) => changes.lines?.find((l) => l.line_id === line.id)?.qty_sent_site ?? line.qty_sent_site);
    const shop = c.lines.map((line) => line.qty_received_shop);
    if (c.lines.length > 0 && sent.every((q) => !(q > 0)) && shop.every((q) => !(q > 0))) {
      return members.length > 1 ? `${c.po_number}: every line would send 0. Take this PO off the challan instead.` : 'Every line would send 0. Cancel the challan instead.';
    }
  }
  if (changes.vehicle_number !== undefined && !changes.vehicle_number.trim()) return 'Enter the vehicle number.';
  if (changes.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(changes.date)) return 'Enter the challan date.';
  return null;
}

/**
 * The challan's records after the change: what stays (changed) and what goes (POs taken off a merged challan). A line's
 * outstanding moves by what its sent quantity moved; "received from the shop" follows the sent quantity where it was
 * the same before (an ordinary challan, where the two are one figure).
 */
export function applyChallanEdit(members: readonly Challan[], changes: ChallanEditChanges): { kept: Challan[]; removed: Challan[] } {
  const removing = new Set(changes.remove_challan_ids ?? []);
  const removed = members.filter((c) => removing.has(c.id));
  const staying = members.filter((c) => !removing.has(c.id));
  const poNumbers = staying.map((c) => c.po_number);
  const kept = staying.map((c) => {
    const lines = c.lines.map((line) => {
      const typed = changes.lines?.find((l) => l.line_id === line.id);
      if (!typed || Math.abs(typed.qty_sent_site - line.qty_sent_site) < 1e-9) return line;
      const moved = subtractQty(typed.qty_sent_site, line.qty_sent_site);
      const shopFollows = Math.abs(line.qty_received_shop - line.qty_sent_site) < 1e-9;
      return {
        ...line,
        qty_sent_site: typed.qty_sent_site,
        ...(shopFollows ? { qty_received_shop: typed.qty_sent_site } : {}),
        outstanding_qty: Math.max(0, subtractQty(line.outstanding_qty, moved)),
      };
    });
    const next: Challan = {
      ...c,
      lines,
      actual_qty: sumQty(lines.map((l) => l.qty_sent_site)),
      ...(changes.vehicle_number !== undefined ? { vehicle_number: changes.vehicle_number } : {}),
      ...(changes.taken_by_name !== undefined ? { taken_by_name: changes.taken_by_name } : {}),
      ...(changes.date !== undefined ? { date: changes.date, ...(c.challan_date ? { challan_date: changes.date } : {}) } : {}),
      ...(changes.eway_bill_number !== undefined ? { eway_bill_number: changes.eway_bill_number } : {}),
      ...(changes.remarks !== undefined ? { remarks: changes.remarks } : {}),
    };
    // A merged challan left with one PO is a challan of its own; the rest still name each other
    if (c.challan_group_id) {
      if (staying.length > 1) next.group_po_numbers = poNumbers;
      else {
        delete next.challan_group_id;
        delete next.group_po_numbers;
      }
    }
    return next;
  });
  return { kept, removed };
}

/** What a change asks for, in words: "Vehicle CG04AB1234 → CG04AB9999; TMT 12mm 10 → 8; take PO-12 off". */
export function changeSummary(members: readonly Challan[], changes: ChallanEditChanges, fmt: (n: number) => string = String): string {
  const lead = members[0];
  if (!lead) return '';
  const parts: string[] = [];
  if (changes.vehicle_number !== undefined && changes.vehicle_number !== lead.vehicle_number) parts.push(`Vehicle ${lead.vehicle_number} → ${changes.vehicle_number}`);
  if (changes.taken_by_name !== undefined && changes.taken_by_name !== (lead.taken_by_name ?? '')) parts.push(`Taken by ${lead.taken_by_name || 'nobody named'} → ${changes.taken_by_name || 'nobody named'}`);
  const oldDate = lead.challan_date || lead.date;
  if (changes.date !== undefined && changes.date !== oldDate) parts.push(`Date ${formatDate(oldDate)} → ${formatDate(changes.date)}`);
  if (changes.eway_bill_number !== undefined && changes.eway_bill_number !== (lead.eway_bill_number ?? '')) {
    parts.push(`E-way bill ${lead.eway_bill_number || 'none'} → ${changes.eway_bill_number || 'none'}`);
  }
  if (changes.remarks !== undefined && changes.remarks !== (lead.remarks ?? '')) parts.push('Remarks changed');
  for (const c of members) {
    for (const line of c.lines) {
      const typed = changes.lines?.find((l) => l.line_id === line.id);
      if (typed && Math.abs(typed.qty_sent_site - line.qty_sent_site) > 1e-9) {
        parts.push(`${members.length > 1 ? `${c.po_number} ` : ''}${line.item_name} ${fmt(line.qty_sent_site)} → ${fmt(typed.qty_sent_site)}`);
      }
    }
  }
  const removing = members.filter((m) => changes.remove_challan_ids?.includes(m.id));
  if (removing.length === members.length) return 'Cancel the challan (nothing was sent on it)';
  for (const c of removing) parts.push(`Take ${c.po_number} off`);
  return parts.join('; ');
}

/** The fields of a challan that change only with the Director's approval (checked by the server too). */
const LOCKED_FIELDS = ['vehicle_number', 'taken_by_name', 'date', 'challan_date', 'eway_bill_number', 'remarks', 'po_id', 'site_to_id', 'challan_group_id', 'group_po_numbers', 'edit_history'] as const;
const LOCKED_LINE_FIELDS = ['po_line_id', 'item_name', 'qty_sent_site', 'qty_received_shop', 'qty_required_po', 'qty_kept_store'] as const;

type Rec = Record<string, unknown>;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Whether an update to a saved challan changes what only the Director may change: the dispatch details, its lines'
 * quantities, or the edit history. Receiving it, refusing it, or asking for (or withdrawing) a change does not.
 */
export function changesLockedChallanFields(existing: Rec, record: Rec): boolean {
  if (LOCKED_FIELDS.some((f) => !same(existing[f], record[f]))) return true;
  const before = Array.isArray(existing.lines) ? (existing.lines as Rec[]) : [];
  const after = Array.isArray(record.lines) ? (record.lines as Rec[]) : [];
  if (before.length !== after.length) return true;
  return before.some((line, i) => line.id !== after[i]?.id || LOCKED_LINE_FIELDS.some((f) => !same(line[f], after[i]?.[f])));
}

/** A new request, with its id and who asked. */
export function newEditRequest(changes: ChallanEditChanges, reason: string, by: { id: string; name: string }): ChallanEditRequest {
  return {
    id: `CHE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    requested_by_id: by.id,
    requested_by_name: by.name,
    requested_at: new Date().toISOString(),
    reason: reason.trim(),
    changes,
  };
}
