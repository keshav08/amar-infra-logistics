import type { Invoice, PaymentRecord } from '@/types';
import { roundMoney, subtractMoney, sumMoney } from './amounts';
import { outstandingAmountOf } from './finance';

/**
 * One vendor invoice for several POs (client 15 Dec, item 2). Each PO keeps its own invoice record, sharing
 * bill_group_id, the number, date and file; the amount is split across the POs by what each received.
 */

export interface BillGroupPart {
  po_id: string;
  vendor_id?: string;
  vendor_name?: string;
  /** What the deliveries the invoice covers on this PO were worth as received. */
  received: number;
}

/** Why these POs cannot share one invoice, or null. */
export function billGroupProblem(parts: readonly BillGroupPart[]): string | null {
  if (parts.length < 2) return 'Pick at least two POs for one invoice. For one PO, log the invoice on that PO.';
  if (new Set(parts.map((p) => p.po_id)).size !== parts.length) return 'A PO can be on the invoice only once.';
  const vendors = new Set(parts.map((p) => p.vendor_id || (p.vendor_name ?? '').trim().toLowerCase()));
  if (vendors.size > 1) return 'One invoice is one vendor’s bill: these POs are from different vendors.';
  if (parts.some((p) => !(p.received > 0))) return 'Tick at least one delivery on every PO the invoice covers.';
  return null;
}

/**
 * The invoice amount split across the POs by what each received, to the paisa: the last PO takes what rounding
 * leaves, so the shares always add up to the invoice.
 */
export function splitByReceivedValue(amount: number, received: readonly number[]): number[] {
  const total = sumMoney([...received]);
  if (received.length === 0) return [];
  if (!(total > 0)) return received.map((_, i) => (i === received.length - 1 ? roundMoney(amount) : 0));
  const shares = received.slice(0, -1).map((r) => roundMoney((amount * r) / total));
  return [...shares, subtractMoney(amount, sumMoney(shares))];
}

/** The next id of a bill group: BILL-<ms>, unique against those already used. */
export function newBillGroupId(existing: readonly Pick<Invoice, 'bill_group_id'>[], now = Date.now()): string {
  const used = new Set(existing.map((i) => i.bill_group_id).filter(Boolean));
  let id = `BILL-${now}`;
  for (let n = 1; used.has(id); n++) id = `BILL-${now}-${n}`;
  return id;
}

/** The rows of one bill group, oldest PO first (the order the POs are on the invoice). */
export function billGroupRows(groupId: string, payments: readonly PaymentRecord[], poOrder: readonly string[] = []): PaymentRecord[] {
  const rank = (p: PaymentRecord) => {
    const i = poOrder.indexOf(p.po_number ?? '');
    return i < 0 ? poOrder.length : i;
  };
  return payments
    .filter((p) => p.bill_group_id === groupId && !p.chain_deleted)
    .sort((a, b) => rank(a) - rank(b) || String(a.created_at).localeCompare(String(b.created_at)));
}

/**
 * A payment on the whole bill split across its rows: oldest PO first, each row up to what it still owes. Rows that
 * owe nothing get nothing. Whatever is left after every row is paid is refused by the caller.
 */
export function allocateBillPayment(amount: number, rows: readonly PaymentRecord[]): { row: PaymentRecord; amount: number }[] {
  let left = roundMoney(amount);
  const out: { row: PaymentRecord; amount: number }[] = [];
  for (const row of rows) {
    if (left <= 0) break;
    const owed = outstandingAmountOf(row);
    if (owed <= 0) continue;
    const take = Math.min(owed, left);
    out.push({ row, amount: take });
    left = subtractMoney(left, take);
  }
  return out;
}

/** What the whole bill still owes, across its rows. */
export function billGroupOutstanding(rows: readonly PaymentRecord[]): number {
  return sumMoney(rows.map(outstandingAmountOf));
}

/** One line per bill group, read off the invoices: the number, the POs and the whole amount. */
export function billGroups<I extends Pick<Invoice, 'bill_group_id' | 'invoice_number' | 'vendor_name' | 'group_po_numbers' | 'group_amount' | 'amount' | 'po_number'>>(
  invoices: readonly I[]
): { id: string; invoice_number: string; vendor_name: string; po_numbers: string[]; amount: number; members: I[] }[] {
  const groups = new Map<string, I[]>();
  for (const inv of invoices) {
    if (!inv.bill_group_id) continue;
    groups.set(inv.bill_group_id, [...(groups.get(inv.bill_group_id) ?? []), inv]);
  }
  return [...groups.entries()].map(([id, members]) => ({
    id,
    invoice_number: members[0].invoice_number,
    vendor_name: members[0].vendor_name,
    po_numbers: members[0].group_po_numbers ?? members.map((m) => m.po_number),
    amount: members[0].group_amount ?? sumMoney(members.map((m) => m.amount)),
    members,
  }));
}
