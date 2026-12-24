import type { AdvancePaymentRecord, PaymentRecord } from '@/types';
import { subtractMoney, sumMoney } from './amounts';
import { advanceOverBill, billCreditNotes, chainDeletedCredit, isAwaitingInvoice, outstandingAmountOf, vendorOwesBackOnPO } from './finance';

/**
 * What the Payments tab lists (client 11 Dec, item 1): one row per bill, with its advance and credit note in their
 * own columns. A receipt's payment task waits on the Invoice tab until the vendor's invoice is logged, so only billed
 * tasks show. An advance has a row of its own only while it is not set against a bill: approved and still to pay
 * (owed), or paid with no bill yet to take it ("Advance, not yet billed", nothing owed).
 */
export type LedgerRow =
  | {
      kind: 'bill';
      id: string;
      payment: PaymentRecord;
      /** Goods returned after the PO's bills were paid: what the vendor owes back, on the PO's newest bill only. */
      returnOwedBack?: number;
    }
  | {
      kind: 'advance';
      id: string;
      advance: AdvancePaymentRecord;
      /** To pay: approved, not paid. Unbilled: paid, and this much of it is not set against any bill yet. */
      stage: 'to_pay' | 'unbilled';
      amount: number;
    };

/** A payment task belongs on the Payments tab once its invoice is logged. */
export function billInPaymentsLedger(payment: Partial<Pick<PaymentRecord, 'bill_amount' | 'chain_deleted'>>): boolean {
  return !isAwaitingInvoice(payment);
}

/** An advance belongs on the Payments tab once the Director has approved it. */
export function advanceInPaymentsLedger(advance: Pick<AdvancePaymentRecord, 'status'>): boolean {
  return advance.status === 'Approved' || advance.status === 'Paid';
}

/** The day an advance shows against: the day the money went, else the day it was approved. */
export function advanceLedgerDate(
  advance: Pick<AdvancePaymentRecord, 'created_at'> & Partial<Pick<AdvancePaymentRecord, 'paid_on' | 'paid_at' | 'approved_at'>>
): string {
  return advance.paid_on || advance.paid_at || advance.approved_at || advance.created_at;
}

/** Like a bill, an advance still to pay shows whatever the period; a paid one shows in the period it was paid. */
export function advanceShownInPeriod(
  advance: Pick<AdvancePaymentRecord, 'status' | 'created_at'> & Partial<Pick<AdvancePaymentRecord, 'paid_on' | 'paid_at' | 'approved_at'>>,
  isDateInRange: (date: string) => boolean
): boolean {
  return advance.status !== 'Paid' || isDateInRange(advanceLedgerDate(advance));
}

/**
 * How much of each paid advance no bill has taken yet: the advance the PO's bills carry is set against its paid
 * advances, oldest first, and what is left of each waits for the next bill.
 */
export function unbilledAdvances(payments: PaymentRecord[], advances: AdvancePaymentRecord[]): Map<string, number> {
  const billedByPO = new Map<string, number>();
  for (const p of payments) {
    if (!billInPaymentsLedger(p) || p.chain_deleted) continue;
    billedByPO.set(p.po_id, sumMoney([billedByPO.get(p.po_id), p.advance_adjusted]));
  }
  const left = new Map<string, number>();
  const paid = advances.filter(isAdvancePaid).sort((a, b) => advanceLedgerDate(a).localeCompare(advanceLedgerDate(b)) || a.id.localeCompare(b.id));
  for (const advance of paid) {
    const key = advance.po_id ?? '';
    const taken = Math.min(advance.amount, billedByPO.get(key) ?? 0);
    billedByPO.set(key, subtractMoney(billedByPO.get(key) ?? 0, taken));
    left.set(advance.id, subtractMoney(advance.amount, taken));
  }
  return left;
}

/** The bills, and the advances not set against a bill, of the Payments tab, as one list. */
export function paymentsLedgerRows(payments: PaymentRecord[], advances: AdvancePaymentRecord[]): LedgerRow[] {
  const unbilled = unbilledAdvances(payments, advances);
  return [
    ...payments.filter(billInPaymentsLedger).map((payment): LedgerRow => ({ kind: 'bill', id: payment.id, payment })),
    ...advances.filter(advanceInPaymentsLedger).flatMap((advance): LedgerRow[] => {
      if (!isAdvancePaid(advance)) return [{ kind: 'advance', id: advance.id, advance, stage: 'to_pay', amount: advance.amount }];
      const left = unbilled.get(advance.id) ?? 0;
      return left > 0 ? [{ kind: 'advance', id: advance.id, advance, stage: 'unbilled', amount: left }] : [];
    }),
  ];
}

/**
 * Puts what the vendor owes back for goods returned after payment on each PO's newest bill (QA 1313), so a party's
 * row, the Total, the CSV and the PDF count it, as the bill's own line already said. `payments` is every bill, for
 * the debit notes already taken off one.
 */
export function withReturnsOwedBack(
  rows: LedgerRow[],
  returns: Parameters<typeof vendorOwesBackOnPO>[1],
  payments: Parameters<typeof vendorOwesBackOnPO>[2]
): LedgerRow[] {
  const newest = new Map<string, PaymentRecord>();
  for (const row of rows) {
    if (row.kind !== 'bill') continue;
    const held = newest.get(row.payment.po_id);
    if (!held || String(row.payment.created_at).localeCompare(String(held.created_at)) > 0) newest.set(row.payment.po_id, row.payment);
  }
  return rows.map((row) => {
    if (row.kind !== 'bill' || newest.get(row.payment.po_id)?.id !== row.payment.id) return row;
    const owed = vendorOwesBackOnPO(row.payment.po_id, returns, payments).amount;
    return owed > 0 ? { ...row, returnOwedBack: owed } : row;
  });
}

/** The status filter of the Payments list, and of the Creditors tab, which behaves the same way. */
export const PAYMENT_STATUS_FILTERS = [
  { value: 'Pending', label: 'Pending approval' },
  { value: 'Approved', label: 'Approved (ready to pay)' },
  { value: 'Paid', label: 'Paid' },
] as const;
export type PaymentStatusFilter = (typeof PAYMENT_STATUS_FILTERS)[number]['value'];
export const paymentStatusFilterLabel = (value: string): string => PAYMENT_STATUS_FILTERS.find((f) => f.value === value)?.label ?? value;

/** An advance is paid once its slip is logged. */
export const isAdvancePaid = (advance: Pick<AdvancePaymentRecord, 'status'>): boolean => advance.status === 'Paid';

/** A row's columns. On a bill, Balance O/S = Bill − Advance − Credit note − Paid, never below nothing. */
export interface LedgerAmounts {
  bill?: number;
  advance: number;
  /** Our debit notes for goods sent back that come off the bill, and the vendor's credit notes (item 11, A5). */
  creditNote: number;
  /** Paid in money, with TDS and retention held. */
  paid: number;
  balance: number;
  /** An advance or a vendor's credit note bigger than its bill: the rest the vendor owes back. */
  owesBack: number;
  /** Goods returned after payment (withReturnsOwedBack): the vendor owes this back too. */
  returnOwedBack: number;
}

/**
 * What a row shows under Bill, Advance, Credit note, Paid and Balance O/S. An advance to pay is owed in full; an
 * advance not yet billed owes nothing (the vendor holds the money until the bill takes it).
 */
export function ledgerRowAmounts(row: LedgerRow): LedgerAmounts {
  if (row.kind === 'bill') {
    const p = row.payment;
    return {
      bill: p.bill_amount,
      advance: p.advance_adjusted || 0,
      creditNote: billCreditNotes(p),
      paid: sumMoney([p.amount_paid, p.tds_amount, p.retention_amount]),
      balance: outstandingAmountOf(p),
      owesBack: sumMoney([advanceOverBill(p), p.chain_deleted ? 0 : p.credit_note_owes_back]),
      returnOwedBack: row.returnOwedBack ?? 0,
    };
  }
  return { advance: row.amount, creditNote: 0, paid: 0, balance: row.stage === 'to_pay' ? row.amount : 0, owesBack: 0, returnOwedBack: 0 };
}

export interface LedgerTotals {
  rows: number;
  bills: number;
  bill: number;
  advance: number;
  creditNote: number;
  paid: number;
  balance: number;
  /** What vendors owe back: an advance or a credit note bigger than its bill, goods returned after payment, and money paid on an entry
   *  deleted since. The Creditors tab's credit counts the same (24 Dec: the Total row was short by the deleted ones). */
  owesBack: number;
  /** The part of the balance that is approved advances still to pay, not bills. */
  advancesToPay: number;
  /** Paid advances no bill has taken yet: in the Advance column, owing nothing. */
  advancesUnbilled: number;
}

/**
 * The Total row under the Payments list: the sums of its columns, to the paisa. The tile's "matches your filters",
 * the CSV and the PDF use this too, so all four agree with the rows (Changes.pdf 6.3).
 */
export function ledgerTotals(rows: LedgerRow[]): LedgerTotals {
  const amounts = rows.map(ledgerRowAmounts);
  const stage = (want: 'to_pay' | 'unbilled') => sumMoney(rows.map((r) => (r.kind === 'advance' && r.stage === want ? r.amount : 0)));
  return {
    rows: rows.length,
    bills: rows.filter((r) => r.kind === 'bill').length,
    bill: sumMoney(amounts.map((a) => a.bill)),
    advance: sumMoney(amounts.map((a) => a.advance)),
    creditNote: sumMoney(amounts.map((a) => a.creditNote)),
    paid: sumMoney(amounts.map((a) => a.paid)),
    balance: sumMoney(amounts.map((a) => a.balance)),
    owesBack: sumMoney([...amounts.flatMap((a) => [a.owesBack, a.returnOwedBack]), ...rows.map((r) => (r.kind === 'bill' ? chainDeletedCredit(r.payment) : 0))]),
    advancesToPay: stage('to_pay'),
    advancesUnbilled: stage('unbilled'),
  };
}

/** One party in the party-wise ledger (client 11 Dec, item 3): its rows and their sums. */
export interface PartyLedger {
  key: string;
  name: string;
  /** The party's rows, in the list's order. */
  rows: LedgerRow[];
  totals: LedgerTotals;
}

/** The party a bill or advance belongs to: the vendor's id, else its name. */
export function partyKeyOf(record: { vendor_id?: string; vendor_name?: string }): string {
  return record.vendor_id || (record.vendor_name ?? '').trim().toLowerCase() || 'no-vendor';
}

/** The party a row belongs to. */
export function ledgerPartyKey(row: LedgerRow): string {
  return partyKeyOf(row.kind === 'bill' ? row.payment : row.advance);
}

/**
 * The party-wise ledger (client 11 Dec, item 3): one entry per party, A to Z, with the sums of its rows. A party's
 * totals are the sums of its bills (and advances), and the parties together are the whole list, so the grand total is
 * the list's Total row and the tile.
 */
export function partyLedgers(rows: LedgerRow[]): PartyLedger[] {
  const groups = new Map<string, { name: string; rows: LedgerRow[] }>();
  for (const row of rows) {
    const key = ledgerPartyKey(row);
    const record = row.kind === 'bill' ? row.payment : row.advance;
    const group = groups.get(key) ?? { name: (record.vendor_name ?? '').trim() || 'Vendor not named', rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, name: group.name, rows: group.rows, totals: ledgerTotals(group.rows) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key));
}

/** The Payments list's sort columns that have a party total to sort the parties by. */
const PARTY_SORT_FIELDS: Record<string, 'bill' | 'advance' | 'creditNote' | 'paid' | 'balance'> = {
  bill: 'bill',
  advance: 'advance',
  credit: 'creditNote',
  paid: 'paid',
  balance: 'balance',
};

/**
 * The parties in the order of the list's sort: by the party total of an amount column, by name for the party column
 * (either way), and A to Z for any other column, which orders the bills within each party instead.
 */
export function sortPartyLedgers(parties: PartyLedger[], key: string, direction: 'asc' | 'desc'): PartyLedger[] {
  const byName = (a: PartyLedger, b: PartyLedger) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key);
  const sign = direction === 'asc' ? 1 : -1;
  const field = PARTY_SORT_FIELDS[key];
  if (field) return [...parties].sort((a, b) => sign * (a.totals[field] - b.totals[field]) || byName(a, b));
  if (key === 'party') return [...parties].sort((a, b) => sign * byName(a, b));
  return [...parties].sort(byName);
}
