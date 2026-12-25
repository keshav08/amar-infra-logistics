import type {
  AdvancePaymentRecord,
  GoodsReceiptNote,
  Invoice,
  POLineItem,
  PaymentRecord,
  PurchaseOrder,
  PurchaseReturn,
  PurchaseReturnLine,
  ShortReceiptChoice,
  ThreeWayMatchResult,
  VendorCreditNote,
} from '@/types';
import { chargesShareByLine, lineAmount, lineTax, lineValueAt, roundMoney, subtractMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { formatINR, toLocalDateKey } from './utils';

import { THREE_WAY_MATCH_TOLERANCE_PCT } from './match-tolerance';
import { closedForInvoicing, invoiceCovers } from './invoice-difference';

export { THREE_WAY_MATCH_TOLERANCE_PCT };

type PriceablePO = Pick<PurchaseOrder, 'items' | 'grand_total'> & Partial<Pick<PurchaseOrder, 'charges'>>;

/**
 * A PO's lines as deliveries are valued (Changes.pdf 2.6): each line carries its share of the PO's freight and other
 * charges, with their GST (see chargesShareByLine), on top of any freight an old PO typed on it. A delivery is then
 * worth its goods, their GST and the charges in proportion to the value received, and the deliveries of a whole PO
 * add up to its grand total.
 */
export function pricedLinesOf(po: Pick<PurchaseOrder, 'items'> & Partial<Pick<PurchaseOrder, 'charges'>>): POLineItem[] {
  const charges = po.charges ?? [];
  if (charges.length === 0) return po.items;
  const shares = chargesShareByLine(po.items, charges);
  return po.items.map((line, i) => (shares[i] ? { ...line, freight_amount: sumMoney([line.freight_amount, shares[i]]) } : line));
}

/** The PO with its lines priced for valuing deliveries (see pricedLinesOf). */
function withChargesShared<P extends Pick<PurchaseOrder, 'items'> & Partial<Pick<PurchaseOrder, 'charges'>>>(po: P): P {
  return po.charges?.length ? { ...po, items: pricedLinesOf(po) } : po;
}

function normalise(name: string): string {
  return name.trim().toLowerCase();
}

/** Finds the PO line a received item belongs to: exact name, then the only line, then a partial name match. */
export function findPOLine(items: POLineItem[], itemName: string): POLineItem | undefined {
  const wanted = normalise(itemName);
  const exact = items.find((it) => normalise(it.item_name) === wanted);
  if (exact) return exact;
  if (items.length === 1) return items[0];
  return items.find((it) => {
    const candidate = normalise(it.item_name);
    return candidate.includes(wanted) || wanted.includes(candidate);
  });
}

/** The PO line a receipt was recorded against, else the one its item's name matches. */
export function poLineOf(po: PriceablePO, itemName: string, poLineId?: string): POLineItem | undefined {
  return (poLineId ? po.items.find((it) => it.id === poLineId) : undefined) ?? findPOLine(po.items, itemName);
}

/**
 * Values a goods receipt against its own PO line, to the paisa: quantity × rate, its GST, and the share of the line's
 * freight and of the PO's charges that the quantity represents (see pricedLinesOf). Given what the line had already received, the lot is valued as the step
 * from that quantity to the new one, so the lots of a line always add up to exactly the line's value on the PO.
 *
 * Returns `matched: false` (value 0) when the item cannot be tied to a PO line, so callers can flag it
 * instead of silently pricing it against an unrelated line.
 */
export function computeGrnValue(
  po: PriceablePO,
  itemName: string,
  qtyReceived: number,
  /** The line received, where the receipt recorded it; else the line is found by the item's name. */
  poLineId?: string,
  /** What this line had received before this lot. */
  receivedBefore = 0
): { value: number; matched: boolean } {
  const poLine = poLineOf(withChargesShared(po), itemName, poLineId);
  if (!poLine) return { value: 0, matched: false };
  const before = Math.max(0, receivedBefore);
  return { value: subtractMoney(lineValueAt(poLine, sumQty([before, qtyReceived])), lineValueAt(poLine, before)), matched: true };
}

/**
 * What a PO line had received before a given receipt: the receipts on the same line recorded earlier (by time, then
 * number). The device that records a receipt and the server that rebuilds its payment both use this, so they agree.
 */
export function receivedBeforeOnLine(
  po: PriceablePO,
  grn: Pick<GoodsReceiptNote, 'id' | 'item_name'> & Partial<Pick<GoodsReceiptNote, 'po_line_id' | 'created_at'>>,
  grnsOfPO: (Pick<GoodsReceiptNote, 'id' | 'item_name' | 'qty_received'> & Partial<Pick<GoodsReceiptNote, 'po_line_id' | 'created_at'>>)[]
): number {
  const line = poLineOf(po, grn.item_name, grn.po_line_id);
  if (!line) return 0;
  const key = (g: { id: string; created_at?: string }) => `${g.created_at ?? ''}|${g.id}`;
  return sumQty(
    grnsOfPO
      .filter((g) => g.id !== grn.id && key(g) < key(grn) && poLineOf(po, g.item_name, g.po_line_id)?.id === line.id)
      .map((g) => g.qty_received)
  );
}

interface ThreeWayMatchInput {
  poAmount: number;
  grnValue: number;
  /** Vendor invoice amount; omit (or 0) while the invoice has not been received. */
  billAmount?: number;
  tolerancePct?: number;
}

/** Compares delivered value with the vendor bill and reports the variance against the tolerance. */
export function computeThreeWayMatch({
  poAmount,
  grnValue,
  billAmount,
  tolerancePct = THREE_WAY_MATCH_TOLERANCE_PCT,
}: ThreeWayMatchInput): ThreeWayMatchResult {
  if (!billAmount || billAmount <= 0) {
    return {
      po_amount: poAmount,
      grn_calculated_value: grnValue,
      bill_amount: 0,
      is_matched: false,
      variance_percentage: 0,
      warnings: ['Vendor invoice not received yet'],
    };
  }

  const rawVariance = grnValue > 0 ? ((billAmount - grnValue) / grnValue) * 100 : 100;
  const variancePct = Math.round(rawVariance * 100) / 100;
  const warnings: string[] = [];
  if (variancePct > tolerancePct) {
    warnings.push(`Vendor bill exceeds delivered value by ${variancePct}%`);
  } else if (variancePct < -tolerancePct) {
    warnings.push(`Vendor bill is ${Math.abs(variancePct)}% below delivered value`);
  }

  return {
    po_amount: poAmount,
    grn_calculated_value: grnValue,
    bill_amount: billAmount,
    is_matched: Math.abs(variancePct) <= tolerancePct,
    variance_percentage: variancePct,
    warnings,
  };
}

/** How much of the PO advance can be deducted from this lot: what is left, capped at the lot value. */
export function allocateAdvance({
  advanceTotal,
  alreadyApplied,
  lotValue,
}: {
  advanceTotal: number | undefined;
  alreadyApplied: number;
  lotValue: number;
}): number {
  const remaining = Math.max(0, (advanceTotal ?? 0) - alreadyApplied);
  return Math.max(0, Math.min(remaining, lotValue));
}

type PaymentAmounts = Pick<PaymentRecord, 'status' | 'amount_to_pay' | 'amount_paid'> &
  Partial<Pick<PaymentRecord, 'paid_amount' | 'balance_outstanding'>>;

/** Cash already disbursed against a payment task (full or partial). */
export function paidAmountOf(payment: PaymentAmounts): number {
  if (payment.status === 'Paid') return payment.paid_amount || payment.amount_paid || payment.amount_to_pay;
  if (payment.status === 'Partially Paid') return payment.paid_amount ?? payment.amount_paid ?? 0;
  return 0;
}

/**
 * The vendor's invoice number on a payment task, or null while no invoice is in. Tasks made at receipt before the
 * bill arrived once carried a made-up "INV-<vehicle>" number; this hides it until the real invoice is attached.
 */
export function billRefOf(payment: Partial<Pick<PaymentRecord, 'bill_number' | 'bill_amount'>>): string | null {
  return (payment.bill_amount || 0) > 0 && payment.bill_number ? payment.bill_number : null;
}

/**
 * Amount still owed on a payment task; Pending, Approved and Partially Paid bills are all open.
 *
 * This is the one definition of "owed": the billed amount less the advance adjusted (`amount_to_pay`), less cash
 * paid, TDS deducted and retention held (`balance_outstanding` once anything is paid). Never `net_payable`, which
 * on older records is the whole PO value less the advance, including goods not yet billed.
 */
export function outstandingAmountOf(payment: PaymentAmounts): number {
  const isOpen =
    payment.status === 'Pending' || payment.status === 'Approved' || payment.status === 'Partially Paid';
  if (!isOpen) return 0;
  const balance = payment.balance_outstanding ?? subtractMoney(payment.amount_to_pay, payment.amount_paid || 0);
  return Math.max(0, roundMoney(balance));
}

/** Anything not yet paid in full (awaiting the bill, pending, approved or part paid) is still open. */
export function isPaymentOpen(payment: Pick<PaymentRecord, 'status'>): boolean {
  return payment.status !== 'Paid';
}

/**
 * A task raised when goods were received, with no vendor invoice yet. The payment stage starts with the invoice: until
 * then nobody is asked to approve or release it, and it raises no badge or notice.
 */
export function isAwaitingInvoice(payment: Partial<Pick<PaymentRecord, 'bill_amount' | 'chain_deleted'>>): boolean {
  // A row kept from a deleted chain waits for nothing: its bill went with the chain
  if (payment.chain_deleted) return false;
  return !((payment.bill_amount || 0) > 0);
}

/** The po_id of a paid row kept when the Director deleted its chain (see PaymentRecord.chain_deleted). */
export const CHAIN_DELETED_PO_ID = 'CHAIN-DELETED';

/** A kept row's reference, in place of the bill that went with its chain: "Chain deleted (was invoice X)". */
export function chainDeletedRef(payment: Partial<Pick<PaymentRecord, 'chain_deleted'>>): string | null {
  const c = payment.chain_deleted;
  if (!c) return null;
  return c.bill_number ? `Chain deleted (was invoice ${c.bill_number})` : 'Chain deleted';
}

/** A payment row's reference as a list shows it: the invoice, "Chain deleted …", or "No invoice yet". */
export function billRefText(payment: Partial<Pick<PaymentRecord, 'bill_number' | 'bill_amount' | 'chain_deleted'>>): string {
  return billRefOf(payment) ?? chainDeletedRef(payment) ?? 'No invoice yet';
}

/** What the vendor owes back on a paid row kept from a deleted chain; 0 on any other row. */
export function chainDeletedCredit(payment: Partial<Pick<PaymentRecord, 'chain_deleted'>>): number {
  return payment.chain_deleted?.owed_back ?? 0;
}

/** Billed and waiting for the Director's approval. */
export function awaitsPaymentApproval(payment: Pick<PaymentRecord, 'status'> & Partial<Pick<PaymentRecord, 'bill_amount'>>): boolean {
  return payment.status === 'Pending' && !isAwaitingInvoice(payment);
}

/** The Director has settled it already (approved, part paid or paid): there is nothing left to ask, billed yet or not. */
export function paymentApprovalSettled(payment: Pick<PaymentRecord, 'status'>): boolean {
  return payment.status === 'Approved' || payment.status === 'Partially Paid' || payment.status === 'Paid';
}

/**
 * Whether money can be released against a bill: only once the Director has approved it. A bill already part paid
 * was approved before its first payment (or paid before approval was asked for), so the rest can follow.
 */
export function paymentReleaseAllowed(payment: Pick<PaymentRecord, 'status'>): boolean {
  return payment.status === 'Approved' || payment.status === 'Partially Paid';
}

/** Billed and approved (or part paid) with money still to release: the purchase team's next step. */
export function awaitsPaymentRelease(payment: PaymentAmounts & Partial<Pick<PaymentRecord, 'bill_amount'>>): boolean {
  return (
    paymentReleaseAllowed(payment) &&
    !isAwaitingInvoice(payment) &&
    outstandingAmountOf(payment) > 0
  );
}

/** The day a payment task belongs to for the period filter: the day it was paid, once it is. */
export function paymentPeriodDate(payment: Pick<PaymentRecord, 'created_at'> & Partial<Pick<PaymentRecord, 'payment_date'>>): string {
  return payment.payment_date || payment.created_at;
}

/**
 * Whether the Payments list shows a task for the chosen period. Money owed does not stop being owed when the period
 * changes, so open tasks always show; the period picks only which paid ones (the history) appear.
 */
export function paymentShownInPeriod(
  payment: Pick<PaymentRecord, 'status' | 'created_at'> & Partial<Pick<PaymentRecord, 'payment_date'>>,
  isDateInRange: (date: string) => boolean
): boolean {
  return isPaymentOpen(payment) || isDateInRange(paymentPeriodDate(payment));
}

/** How long an open task has waited: from the vendor's bill date once billed, else from the receipt. */
export function paymentAgeDays(
  payment: Pick<PaymentRecord, 'created_at'> & Partial<Pick<PaymentRecord, 'bill_date' | 'bill_amount'>>,
  now: Date = new Date()
): number {
  const billed = (payment.bill_amount || 0) > 0 && payment.bill_date;
  return ageingDays(billed ? payment.bill_date! : payment.created_at, now);
}

/** Total owed to creditors across payment tasks: the Owner dashboard and the Payments screen both use this. */
export function totalOutstanding(payments: PaymentAmounts[]): number {
  return sumMoney(payments.map(outstandingAmountOf));
}

type CreditorPayment = PaymentAmounts & Partial<Pick<PaymentRecord, 'bill_date' | 'created_at'>>;

/**
 * What the company owes its creditors, in total and by the age of each bill. The Owner dashboard and the Payments
 * screen both show this, from the same payment tasks, so their figures agree after every step: a receipt at site
 * adds its value, an invoice re-prices nothing, and every payment takes off what it settled.
 */
export function creditorsPosition(
  payments: CreditorPayment[],
  now: Date = new Date()
): { total: number; buckets: Record<AgeingBucket, number>; oldestDays: number } {
  const items = payments.map((p) => ({ date: p.bill_date || p.created_at || '', balance: outstandingAmountOf(p) }));
  return {
    total: sumMoney(items.map((item) => item.balance)),
    buckets: bucketOutstanding(items, now),
    oldestDays: oldestOpenAgeingDays(items, now),
  };
}

/** A PO as the creditors ledger needs it: who the vendor is, and any advance already paid to them. */
type CreditorPO = Pick<PurchaseOrder, 'id' | 'vendor_name' | 'advance_amount_paid'> &
  Partial<Pick<PurchaseOrder, 'vendor_id' | 'po_number' | 'site_name'>>;

/** A vendor invoice as the creditors ledger needs it. */
type CreditorInvoice = Pick<Invoice, 'po_id' | 'invoice_number' | 'amount'> &
  Partial<Pick<Invoice, 'date' | 'created_at' | 'vendor_id' | 'vendor_name' | 'po_number' | 'site_name'>>;

/** A payment task as the creditors ledger needs it: what it settled, and any bill it carries. */
/** A return as the creditors ledger needs it. */
type CreditorReturn = Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'> &
  Partial<Pick<PurchaseReturn, 'vendor_id' | 'vendor_name' | 'debit_note_number'>>;

type LedgerPayment = PaymentAmounts &
  Pick<PaymentRecord, 'po_id' | 'vendor_name'> &
  Partial<
    Pick<
      PaymentRecord,
      | 'vendor_id'
      | 'po_number'
      | 'site_name'
      | 'tds_amount'
      | 'retention_amount'
      | 'debit_note_adjusted'
      | 'debit_note_in_bill'
      | 'credit_note_adjusted'
      | 'credit_note_owes_back'
      | 'credit_note_ids'
      | 'advance_adjusted'
      | 'bill_amount'
      | 'bill_number'
      | 'invoice_number'
      | 'bill_date'
      | 'created_at'
      | 'id'
      | 'chain_deleted'
    >
  >;

/** One vendor invoice and what is still owed on it. */
export interface CreditorBill {
  poId: string;
  poNumber: string;
  vendorKey: string;
  vendorName: string;
  siteName: string;
  invoiceNumber: string;
  date: string;
  amount: number;
  balance: number;
}

/** An advance approved and still to pay: owed to the vendor until it is paid (client 11 Dec, item 1). */
export interface CreditorAdvanceDue {
  advanceId: string;
  poId: string;
  poNumber: string;
  vendorKey: string;
  vendorName: string;
  siteName: string;
  date: string;
  amount: number;
}

/** An advance as the creditors ledger needs it. */
type CreditorAdvance = Pick<AdvancePaymentRecord, 'id' | 'amount' | 'status' | 'created_at'> &
  Partial<Pick<AdvancePaymentRecord, 'po_id' | 'po_number' | 'vendor_id' | 'vendor_name' | 'site_name' | 'approved_at'>>;

/** A vendor's credit note as the creditors ledger needs it: only the part beyond its bill is owed back. */
type CreditorCreditNote = Pick<VendorCreditNote, 'id' | 'credit_note_number' | 'owes_back' | 'status'>;

/** One vendor's position: everything they have invoiced, what is settled, and what is still owed. */
export interface CreditorVendor {
  vendorKey: string;
  vendorName: string;
  invoiced: number;
  settled: number;
  /** What is owed on the vendor's bills, and any advance approved and still to pay. */
  balance: number;
  bills: CreditorBill[];
  /** Advances approved and still to pay: part of the balance, not of what was invoiced. */
  advanceToPay: number;
  advancesDue: CreditorAdvanceDue[];
  /**
   * What the vendor owes back: debit notes for goods returned after their bills were paid, which no bill has taken
   * off yet. Shown against the vendor, not taken off what is owed (it comes off the PO's next delivery).
   */
  credit: number;
  /** The debit notes that credit comes from. */
  creditNotes: string[];
}

export interface CreditorsLedger {
  /** Owed on bills, and advances approved and still to pay. */
  total: number;
  /** The part of the total that is advances still to pay. */
  advancesToPay: number;
  /** What vendors owe back in all (see CreditorVendor.credit). */
  credit: number;
  buckets: Record<AgeingBucket, number>;
  oldestDays: number;
  bills: CreditorBill[];
  vendors: CreditorVendor[];
  /** What is owed on one PO's invoices. */
  balanceOfPO: (poId: string) => number;
}

const vendorKeyOf = (vendorId: string | undefined, vendorName: string) => vendorId || vendorName.trim().toLowerCase();

/**
 * What the company owes its creditors. A vendor becomes a creditor only when their invoice is uploaded, for the
 * invoice amount: a PO or a receipt at site alone owes nothing yet. On each PO, the vendor is owed everything they
 * have invoiced less everything settled on it: the advance paid, cash paid, TDS, retention held and debit notes
 * for goods sent back. A second invoice adds to the first; a payment takes off what it settled. Settlement is set
 * against the oldest invoice first, so each open invoice ages from its own date.
 *
 * The owner dashboard, the Payments screen and the Creditors tab all show this, so their figures always agree.
 * A payment task that carries a bill but has no invoice record (from before invoices were kept) counts as an
 * invoice for its bill amount.
 */
export function creditorsLedger({
  pos,
  invoices,
  payments,
  returns = [],
  advances = [],
  creditNotes = [],
  now = new Date(),
}: {
  pos: CreditorPO[];
  invoices: CreditorInvoice[];
  payments: LedgerPayment[];
  /** Goods sent back: credit no bill could take off is what the vendor owes back. */
  returns?: CreditorReturn[];
  /** Advances on the POs: one approved and still to pay is owed (client 11 Dec, item 1). */
  advances?: CreditorAdvance[];
  /** The vendors' credit notes, to name the ones a vendor owes back on (client 11 Dec, item 11). */
  creditNotes?: CreditorCreditNote[];
  now?: Date;
}): CreditorsLedger {
  const poById = new Map(pos.map((po) => [po.id, po]));
  const recorded = new Set(invoices.map((inv) => `${inv.po_id}|${inv.invoice_number}`));
  type Raw = Omit<CreditorBill, 'balance'>;
  const billsByPO = new Map<string, Raw[]>();
  const addBill = (bill: Raw) => billsByPO.set(bill.poId, [...(billsByPO.get(bill.poId) ?? []), bill]);

  for (const inv of invoices) {
    if (!(inv.amount > 0)) continue;
    const po = poById.get(inv.po_id);
    const vendorName = inv.vendor_name || po?.vendor_name || 'Vendor';
    addBill({
      poId: inv.po_id,
      poNumber: inv.po_number || po?.po_number || inv.po_id,
      vendorKey: vendorKeyOf(inv.vendor_id || po?.vendor_id, vendorName),
      vendorName,
      siteName: inv.site_name || po?.site_name || '',
      invoiceNumber: inv.invoice_number,
      date: inv.date || inv.created_at || '',
      amount: inv.amount,
    });
  }
  for (const pay of payments) {
    const number = pay.invoice_number || pay.bill_number || '';
    if (pay.chain_deleted || !(pay.bill_amount && pay.bill_amount > 0) || recorded.has(`${pay.po_id}|${number}`)) continue;
    const po = poById.get(pay.po_id);
    addBill({
      poId: pay.po_id,
      poNumber: pay.po_number || po?.po_number || pay.po_id,
      vendorKey: vendorKeyOf(pay.vendor_id || po?.vendor_id, pay.vendor_name),
      vendorName: pay.vendor_name,
      siteName: pay.site_name || po?.site_name || '',
      invoiceNumber: number,
      date: pay.bill_date || pay.created_at || '',
      amount: pay.bill_amount,
    });
  }

  const bills: CreditorBill[] = [];
  const poBalances = new Map<string, number>();
  for (const [poId, raw] of billsByPO) {
    const poPayments = payments.filter((p) => p.po_id === poId);
    // The advance set against the PO's bills (client 11 Dec, item 1): an advance no bill has taken yet waits for one,
    // and the part of an advance bigger than its bill is owed back, not set against the PO's other bills
    const advance = sumMoney(
      poPayments.filter((p) => !p.chain_deleted && (p.bill_amount ?? 0) > 0).map((p) => subtractMoney(p.advance_adjusted || 0, advanceOverBill(p)))
    );
    let pool = sumMoney([
      advance,
      ...poPayments.flatMap((p) => [paidAmountOf(p), p.tds_amount, p.retention_amount, billCreditNotes(p)]),
    ]);
    let poBalance = 0;
    for (const bill of [...raw].sort((a, b) => a.date.localeCompare(b.date))) {
      const applied = Math.min(pool, bill.amount);
      pool = subtractMoney(pool, applied);
      const balance = subtractMoney(bill.amount, applied);
      poBalance = sumMoney([poBalance, balance]);
      bills.push({ ...bill, balance });
    }
    poBalances.set(poId, poBalance);
  }

  const vendorMap = new Map<string, CreditorVendor>();
  const vendorRow = (vendorKey: string, vendorName: string) => {
    const row =
      vendorMap.get(vendorKey) ??
      { vendorKey, vendorName, invoiced: 0, settled: 0, balance: 0, bills: [], advanceToPay: 0, advancesDue: [], credit: 0, creditNotes: [] };
    vendorMap.set(vendorKey, row);
    return row;
  };
  for (const bill of bills) {
    const row = vendorRow(bill.vendorKey, bill.vendorName);
    row.invoiced = sumMoney([row.invoiced, bill.amount]);
    row.settled = sumMoney([row.settled, subtractMoney(bill.amount, bill.balance)]);
    row.balance = sumMoney([row.balance, bill.balance]);
    row.bills.push(bill);
  }
  // Goods returned after the bills were paid: the vendor owes that back until a later delivery takes it off
  for (const poId of new Set(returns.map((r) => r.po_id))) {
    const returnsOfPO = returns.filter((r) => r.po_id === poId);
    const credit = availableReturnCredit(returnsOfPO, payments.filter((p) => p.po_id === poId));
    if (credit <= 0) continue;
    const po = poById.get(poId);
    const vendorName = returnsOfPO[0].vendor_name || po?.vendor_name || 'Vendor';
    const row = vendorRow(vendorKeyOf(returnsOfPO[0].vendor_id || po?.vendor_id, vendorName), vendorName);
    row.credit = sumMoney([row.credit, credit]);
    row.creditNotes.push(...returnsOfPO.map((r) => r.debit_note_number).filter((n): n is string => Boolean(n)));
  }
  // An advance bigger than its bill: the vendor owes the rest back (client 11 Dec, item 1)
  for (const pay of payments) {
    const over = advanceOverBill(pay);
    if (!(over > 0)) continue;
    const po = poById.get(pay.po_id);
    const vendorName = pay.vendor_name || po?.vendor_name || 'Vendor';
    const row = vendorRow(vendorKeyOf(pay.vendor_id || po?.vendor_id, vendorName), vendorName);
    row.credit = sumMoney([row.credit, over]);
    row.creditNotes.push(`${pay.bill_number || pay.invoice_number || pay.po_number || 'bill'} (advance more than the bill)`);
  }
  // A vendor's credit note bigger than what was left on its bill: the vendor owes the rest back (item 11). The bill
  // carries it, as the Payments row and its totals do; the notes name it.
  for (const pay of payments) {
    const owed = pay.chain_deleted ? 0 : pay.credit_note_owes_back ?? 0;
    if (!(owed > 0)) continue;
    const po = poById.get(pay.po_id);
    const vendorName = pay.vendor_name || po?.vendor_name || 'Vendor';
    const row = vendorRow(vendorKeyOf(pay.vendor_id || po?.vendor_id, vendorName), vendorName);
    row.credit = sumMoney([row.credit, owed]);
    const numbers = creditNotes.filter((n) => n.status !== 'Deleted' && n.owes_back > 0 && pay.credit_note_ids?.includes(n.id)).map((n) => n.credit_note_number);
    row.creditNotes.push(`${numbers.join(', ') || pay.bill_number || pay.invoice_number || 'bill'} (credit note more than the bill)`);
  }
  // Advances approved and still to pay: owed until paid (item 1). One unpaid when its bill came is closed (A2).
  const advancesDue: CreditorAdvanceDue[] = [];
  for (const a of advances) {
    if (a.status !== 'Approved' || !(a.amount > 0)) continue;
    const po = a.po_id ? poById.get(a.po_id) : undefined;
    const vendorName = a.vendor_name || po?.vendor_name || 'Vendor';
    const due: CreditorAdvanceDue = {
      advanceId: a.id,
      poId: a.po_id ?? '',
      poNumber: a.po_number || po?.po_number || a.po_id || '',
      vendorKey: vendorKeyOf(a.vendor_id || po?.vendor_id, vendorName),
      vendorName,
      siteName: a.site_name || po?.site_name || '',
      date: a.approved_at || a.created_at,
      amount: a.amount,
    };
    advancesDue.push(due);
    const row = vendorRow(due.vendorKey, vendorName);
    row.advanceToPay = sumMoney([row.advanceToPay, due.amount]);
    row.balance = sumMoney([row.balance, due.amount]);
    row.advancesDue.push(due);
  }
  // Money paid on a chain the Director deleted: the vendor owes it back (QA 1112, J5)
  for (const pay of payments) {
    const owed = chainDeletedCredit(pay);
    if (!(owed > 0)) continue;
    const row = vendorRow(vendorKeyOf(pay.vendor_id, pay.vendor_name), pay.vendor_name);
    row.credit = sumMoney([row.credit, owed]);
    row.creditNotes.push(`${pay.id ?? pay.po_number ?? 'payment'} (chain deleted)`);
  }

  const aged = [...bills.map((b) => ({ date: b.date, balance: b.balance })), ...advancesDue.map((a) => ({ date: a.date, balance: a.amount }))];
  const vendors = [...vendorMap.values()];
  const advancesToPay = sumMoney(advancesDue.map((a) => a.amount));
  return {
    total: sumMoney([...bills.map((b) => b.balance), advancesToPay]),
    advancesToPay,
    credit: sumMoney(vendors.map((v) => v.credit)),
    buckets: bucketOutstanding(aged, now),
    oldestDays: oldestOpenAgeingDays(aged, now),
    bills,
    vendors: vendors.sort((a, b) => b.balance - a.balance),
    balanceOfPO: (poId) => poBalances.get(poId) ?? 0,
  };
}

/**
 * The debit-note credit that still comes off a payment task's bill. A return before the invoice is taken off the
 * task at once; when the vendor's bill then leaves those goods out, that part is already outside the bill.
 */
export function debitNoteAgainstBill(payment: Partial<Pick<PaymentRecord, 'debit_note_adjusted' | 'debit_note_in_bill'>>): number {
  return Math.max(0, (payment.debit_note_adjusted || 0) - (payment.debit_note_in_bill || 0));
}

/**
 * How much of the debit notes already on an unbilled task the vendor's bill leaves out: the task was worth its
 * amount to pay plus those debit notes before the goods went back, and a bill below that left the difference out.
 */
export function debitNoteLeftOutOfBill(
  payment: Pick<PaymentRecord, 'amount_to_pay'> & Partial<Pick<PaymentRecord, 'debit_note_adjusted' | 'advance_adjusted'>>,
  billAmount: number
): number {
  const debit = payment.debit_note_adjusted || 0;
  if (debit <= 0) return 0;
  // What the goods were worth before any went back: the advance taken off the task counts, as the vendor bills it
  const valueBeforeReturns = sumMoney([payment.amount_to_pay, debit, payment.advance_adjusted]);
  return Math.min(debit, Math.max(0, subtractMoney(valueBeforeReturns, billAmount)));
}

/**
 * What a billed Payments row owes in all: the vendor's invoice, less the advance taken off these deliveries and the
 * debit notes for goods sent back that the invoice still includes. The same figure is the row's amount to pay, the
 * pay form's balance and (bill by bill) the Creditors ledger, so they cannot disagree.
 */
export function owedOnBill(
  payment: Pick<PaymentRecord, 'bill_amount'> &
    Partial<Pick<PaymentRecord, 'advance_adjusted' | 'debit_note_adjusted' | 'debit_note_in_bill' | 'credit_note_adjusted'>>
): number {
  return Math.max(0, subtractMoney(payment.bill_amount, sumMoney([payment.advance_adjusted, billCreditNotes(payment)])));
}

/**
 * A bill's Credit note column (client 11 Dec, item 11, A5): our debit notes for goods sent back that still come off
 * it, and the vendor's credit notes against it.
 */
export function billCreditNotes(
  payment: Partial<Pick<PaymentRecord, 'debit_note_adjusted' | 'debit_note_in_bill' | 'credit_note_adjusted'>>
): number {
  return sumMoney([debitNoteAgainstBill(payment), payment.credit_note_adjusted]);
}

/**
 * An advance bigger than the bill it was set against (client 11 Dec, item 1): the bill owes nothing, and the vendor
 * owes the rest back. Only the advance counts here; goods returned after payment have their own credit.
 */
export function advanceOverBill(
  payment: Partial<
    Pick<PaymentRecord, 'bill_amount' | 'advance_adjusted' | 'debit_note_adjusted' | 'debit_note_in_bill' | 'credit_note_adjusted' | 'chain_deleted'>
  >
): number {
  const advance = payment.advance_adjusted || 0;
  if (!(advance > 0) || !(payment.bill_amount && payment.bill_amount > 0) || payment.chain_deleted) return 0;
  const room = Math.max(0, subtractMoney(payment.bill_amount, billCreditNotes(payment)));
  return Math.max(0, subtractMoney(advance, room));
}

/** What a row's deliveries were worth at their PO prices, before any goods went back. */
export function deliveredValueOfRow(payment: Partial<Pick<PaymentRecord, 'three_way_match'>>): number {
  return sumMoney([payment.three_way_match?.grn_calculated_value, payment.three_way_match?.debit_note_amount]);
}

type SettlingPayment = PaymentAmounts &
  Pick<PaymentRecord, 'po_id'> &
  Partial<
    Pick<PaymentRecord, 'tds_amount' | 'retention_amount' | 'debit_note_adjusted' | 'debit_note_in_bill' | 'credit_note_adjusted' | 'bill_amount' | 'three_way_match'>
  >;

/**
 * What is still to be paid on a PO: its value, less the advance, less everything its payments have settled (cash,
 * TDS, retention held and debit notes for goods sent back). Billed deliveries count at their invoice, and the rest
 * of a part bill closed for invoicing no longer counts. The PO's stored balance_payable is only the figure at the
 * time it was raised, so screens use this instead.
 */
export function poBalancePayable(
  po: Pick<PurchaseOrder, 'id' | 'grand_total' | 'advance_amount_paid'> & Partial<Pick<PurchaseOrder, 'invoicing_closures' | 'short_closures'>>,
  payments: SettlingPayment[]
): number {
  const ofPO = payments.filter((p) => p.po_id === po.id);
  const settled = sumMoney(ofPO.flatMap((p) => [paidAmountOf(p), p.tds_amount, p.retention_amount, billCreditNotes(p)]));
  // Deliveries the vendor has billed are owed at the invoice, not at their PO prices
  const invoiceDifference = sumMoney(
    ofPO.filter((p) => (p.bill_amount ?? 0) > 0 && p.three_way_match).map((p) => subtractMoney(p.bill_amount ?? 0, deliveredValueOfRow(p)))
  );
  const closed = sumMoney((po.invoicing_closures ?? []).map((c) => c.rows_value));
  return Math.max(
    0,
    subtractMoney(sumMoney([po.grand_total, invoiceDifference]), sumMoney([po.advance_amount_paid, settled, closed, shortClosedValue(po)]))
  );
}

/** What the shortfalls closed at receipt are worth: goods that will not come are not owed (client 11 Dec, item 10b). */
export function shortClosedValue(po: Partial<Pick<PurchaseOrder, 'short_closures'>>): number {
  return sumMoney((po.short_closures ?? []).map((c) => c.value));
}

/**
 * Resolves the single material category an item is reported under, so one line is never counted twice.
 * Both spellings of bitumen map to one category, as do "Mess Item" and the older "Mess Items"; a name hint is
 * used only when the item has no category.
 */
export function resolveMaterialCategory(item: { category?: string; item_name: string }): string {
  const category = item.category?.trim();
  if (category) {
    if (/bitumen|bitumin/i.test(category)) return 'Bitumen';
    if (/^mess items?$/i.test(category)) return 'Mess Item';
    return category;
  }
  return /\btmt\b/i.test(item.item_name) ? 'Steel' : 'Miscellaneous';
}

/**
 * Value of what has actually been received against a PO and kept, from its GRNs rather than an assumed share:
 * goods sent back to the vendor (valued at their debit notes) are taken off.
 */
export function deliveredValueOfPO(
  po: Pick<PurchaseOrder, 'id' | 'status' | 'items' | 'grand_total'> & Partial<Pick<PurchaseOrder, 'charges' | 'short_closures'>>,
  grns: (Pick<GoodsReceiptNote, 'po_id' | 'item_name' | 'qty_received'> & Partial<Pick<GoodsReceiptNote, 'po_line_id'>>)[],
  returns: Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'>[] = [],
  /** A diesel PO takes no GRN (see isDirectBillPO): once issued it counts whole, as its invoice is held against it. */
  directBill = false
): number {
  const returnedValue = sumMoney(returns.filter((r) => r.po_id === po.id).map((r) => r.debit_note_amount));
  // Received in full, less any shortfall closed at receipt: what will not come is not delivered (QA 1313)
  if (po.status === 'Received' || directBill) return Math.max(0, subtractMoney(po.grand_total, sumMoney([returnedValue, shortClosedValue(po)])));
  if (po.status !== 'Partially Received') return 0;

  // Each line valued at what it received in all, so the figure is exactly the sum of its lots
  const receivedOnLine = new Map<string, number>();
  for (const grn of grns.filter((g) => g.po_id === po.id)) {
    const line = poLineOf(po, grn.item_name, grn.po_line_id);
    if (line) receivedOnLine.set(line.id, sumQty([receivedOnLine.get(line.id), grn.qty_received]));
  }
  const receivedValue = sumMoney(pricedLinesOf(po).map((line) => lineValueAt(line, receivedOnLine.get(line.id) ?? 0)));
  return Math.max(0, subtractMoney(Math.min(receivedValue, po.grand_total), returnedValue));
}

function isSameItem(a: string, b: string): boolean {
  const left = normalise(a);
  const right = normalise(b);
  return left === right || left.includes(right) || right.includes(left);
}

/** Credit a vendor owes for returned goods: goods value plus GST (freight and other charges are not refunded). */
export function computeReturnCredit(po: PriceablePO, itemName: string, qtyReturned: number): number {
  const poLine = findPOLine(po.items, itemName);
  if (!poLine) return 0;
  return sumMoney([lineAmount(qtyReturned, poLine.rate), lineTax(qtyReturned, poLine.rate, poLine.gst_percent)]);
}

type DeliveryChallan = {
  po_id: string;
  status?: string;
  lines: { po_line_id?: string; item_name: string; qty_sent_site: number; qty_received_site?: number }[];
};

/** A challan whose goods reached site: received (with or without a discrepancy), or a legacy one with no status. */
export function isDeliveredChallan(challan: { status?: string }): boolean {
  return challan.status === undefined || challan.status === 'Received' || challan.status === 'Discrepancy';
}

/** What a challan line actually delivered: the quantity confirmed at site, else the quantity sent. */
function deliveredOnLine(line: DeliveryChallan['lines'][number]): number {
  return line.qty_received_site ?? line.qty_sent_site;
}

/**
 * Quantity of an item that can still be sent back: what was received minus earlier returns.
 * A delivery recorded as both a GRN and a challan is counted once (the larger figure wins). Challans still in
 * transit or refused at site delivered nothing, so they are not counted.
 */
export function returnableQty({
  poId,
  itemName,
  grns,
  challans,
  priorReturns,
}: {
  poId: string;
  itemName: string;
  grns: Pick<GoodsReceiptNote, 'po_id' | 'item_name' | 'qty_received'>[];
  challans: DeliveryChallan[];
  priorReturns: { po_id: string; lines: { item_name: string; qty_returned: number }[] }[];
}): number {
  const viaGrn = sumQty(grns.filter((g) => g.po_id === poId && isSameItem(g.item_name, itemName)).map((g) => g.qty_received));
  const viaChallan = sumQty(
    challans
      .filter((c) => c.po_id === poId && isDeliveredChallan(c))
      .flatMap((c) => c.lines)
      .filter((l) => isSameItem(l.item_name, itemName))
      .map(deliveredOnLine)
  );
  const alreadyReturned = sumQty(
    priorReturns
      .filter((r) => r.po_id === poId)
      .flatMap((r) => r.lines)
      .filter((l) => isSameItem(l.item_name, itemName))
      .map((l) => l.qty_returned)
  );

  return Math.max(0, subtractQty(Math.max(viaGrn, viaChallan), alreadyReturned));
}

/**
 * Whether goods on a PO can go back to the vendor: nothing has arrived yet, everything that arrived has already gone
 * back, or some can. The return screen is offered only for the last, and says which of the first two it is
 * (client 11 Dec, item 7: "Returnable 0" on a PO opened before its receipt).
 */
export function poReturnState(
  po: { id: string; items: { item_name: string }[] },
  records: Omit<Parameters<typeof returnableQty>[0], 'poId' | 'itemName'>
): 'nothing-received' | 'all-returned' | 'returnable' {
  const left = (priorReturns: typeof records.priorReturns) =>
    po.items.some((it) => returnableQty({ ...records, priorReturns, poId: po.id, itemName: it.item_name }) > 0);
  if (!left([])) return 'nothing-received';
  return left(records.priorReturns) ? 'returnable' : 'all-returned';
}

type ReturnRecord = Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'> & {
  debit_note_number?: string;
  lines: Pick<PurchaseReturnLine, 'item_name' | 'qty_returned' | 'total_deduction'>[];
};

export interface NetPositionLine {
  lineId: string;
  itemName: string;
  unit: string;
  ordered: number;
  delivered: number;
  returned: number;
  /** Delivered less returned: what the company keeps and pays for. */
  net: number;
  orderedValue: number;
  deliveredValue: number;
  returnedValue: number;
  netValue: number;
}

export interface PONetPosition {
  lines: NetPositionLine[];
  orderedValue: number;
  deliveredValue: number;
  /** Value of the debit notes raised for goods sent back. */
  returnedValue: number;
  netValue: number;
  returnCount: number;
}

/**
 * A PO's net position, per line and in total: ordered, delivered, returned to the vendor, and the net the company
 * keeps. Delivered counts received challans and GRNs once each (the larger wins, as for returns); values carry GST
 * and the delivered share of freight and other charges, and returns are valued at their debit notes.
 */
export function poNetPosition(
  po: Pick<PurchaseOrder, 'id' | 'items' | 'grand_total'> & Partial<Pick<PurchaseOrder, 'charges'>>,
  {
    challans,
    grns,
    returns,
  }: {
    challans: DeliveryChallan[];
    grns: (Pick<GoodsReceiptNote, 'po_id' | 'item_name' | 'qty_received'> & Partial<Pick<GoodsReceiptNote, 'po_line_id'>>)[];
    returns: ReturnRecord[];
  }
): PONetPosition {
  const lineIdFor = (itemName: string, poLineId?: string) =>
    po.items.find((it) => it.id === poLineId)?.id ?? findPOLine(po.items, itemName)?.id;
  const sum = (entries: { lineId?: string; qty: number }[], lineId: string) =>
    sumQty(entries.filter((e) => e.lineId === lineId).map((e) => e.qty));

  const viaGrn = grns.filter((g) => g.po_id === po.id).map((g) => ({ lineId: lineIdFor(g.item_name, g.po_line_id), qty: g.qty_received }));
  const viaChallan = challans
    .filter((c) => c.po_id === po.id && isDeliveredChallan(c))
    .flatMap((c) => c.lines)
    .map((l) => ({ lineId: lineIdFor(l.item_name, l.po_line_id), qty: deliveredOnLine(l) }));
  const poReturns = returns.filter((r) => r.po_id === po.id);
  const returnedLines = poReturns.flatMap((r) => r.lines).map((l) => ({ lineId: lineIdFor(l.item_name), qty: l.qty_returned, value: l.total_deduction }));

  const lines = pricedLinesOf(po).map((item): NetPositionLine => {
    const delivered = Math.max(sum(viaGrn, item.id), sum(viaChallan, item.id));
    const returned = Math.min(delivered, sum(returnedLines, item.id));
    const orderedValue = lineValueAt(item, item.quantity);
    const deliveredValue = lineValueAt(item, delivered);
    const returnedValue = sumMoney(returnedLines.filter((l) => l.lineId === item.id).map((l) => l.value));
    return {
      lineId: item.id,
      itemName: item.item_name,
      unit: item.unit,
      ordered: item.quantity,
      delivered,
      returned,
      net: subtractQty(delivered, returned),
      orderedValue,
      deliveredValue,
      returnedValue,
      netValue: Math.max(0, subtractMoney(deliveredValue, returnedValue)),
    };
  });

  const total = (key: 'orderedValue' | 'deliveredValue') => sumMoney(lines.map((l) => l[key]));
  const returnedValue = sumMoney(poReturns.map((r) => r.debit_note_amount));
  const deliveredValue = total('deliveredValue');
  return {
    lines,
    orderedValue: total('orderedValue'),
    deliveredValue,
    returnedValue,
    netValue: Math.max(0, subtractMoney(deliveredValue, returnedValue)),
    returnCount: poReturns.length,
  };
}

/**
 * Debit-note credit on a PO that no bill has absorbed yet: raised on its returns, less what its bills already had
 * taken off. It comes off the PO's next bill, so goods sent back are never paid for; until then the vendor owes it.
 */
export function availableReturnCredit(
  returnsOfPO: Pick<PurchaseReturn, 'debit_note_amount'>[],
  paymentsOfPO: Pick<PaymentRecord, 'debit_note_adjusted'>[]
): number {
  const raised = sumMoney(returnsOfPO.map((r) => r.debit_note_amount));
  const absorbed = sumMoney(paymentsOfPO.map((p) => p.debit_note_adjusted));
  return Math.max(0, subtractMoney(raised, absorbed));
}

/**
 * What the vendor owes back on a PO (Changes.pdf 3.2): debit-note credit from goods returned after the PO's bills were
 * paid, that no bill has taken off, with the debit notes it comes from. The Creditors tab, the Payments row, the
 * invoice list, the PO and the purchase trail all show this figure, so they agree.
 */
export function vendorOwesBackOnPO(
  poId: string,
  returns: (Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'> & Partial<Pick<PurchaseReturn, 'debit_note_number' | 'credit_unapplied'>>)[],
  payments: Pick<PaymentRecord, 'po_id' | 'debit_note_adjusted'>[]
): { amount: number; debitNotes: string[] } {
  const returnsOfPO = returns.filter((r) => r.po_id === poId);
  if (returnsOfPO.length === 0) return { amount: 0, debitNotes: [] };
  const amount = availableReturnCredit(returnsOfPO, payments.filter((p) => p.po_id === poId));
  if (amount <= 0) return { amount: 0, debitNotes: [] };
  const unapplied = returnsOfPO.filter((r) => (r.credit_unapplied ?? 0) > 0);
  const debitNotes = (unapplied.length > 0 ? unapplied : returnsOfPO).map((r) => r.debit_note_number).filter((n): n is string => Boolean(n));
  return { amount, debitNotes };
}

/**
 * Takes a debit note's credit off a bill: what is owed falls by the credit, and the 3-way match compares net
 * figures (delivered less returned, against the bill less the debit note).
 */
export function applyDebitNote<
  P extends Pick<PaymentRecord, 'amount_to_pay' | 'net_payable' | 'three_way_match'> &
    Partial<Pick<PaymentRecord, 'balance_outstanding' | 'debit_note_adjusted' | 'debit_note_numbers'>>,
>(payment: P, credit: number, debitNoteNumbers?: string | string[]): P {
  if (credit <= 0) return payment;
  const match = payment.three_way_match;
  const totalDebit = sumMoney([match?.debit_note_amount, credit]);
  const grossDelivered = sumMoney([match?.grn_calculated_value, match?.debit_note_amount]);
  const billAmount = match?.bill_amount || 0;
  const netMatch = computeThreeWayMatch({
    poAmount: match?.po_amount ?? 0,
    grnValue: Math.max(0, subtractMoney(grossDelivered, totalDebit)),
    billAmount: billAmount > 0 ? Math.max(0, subtractMoney(billAmount, totalDebit)) : 0,
  });
  const numbers = [...(payment.debit_note_numbers ?? [])];
  for (const n of [debitNoteNumbers ?? []].flat()) if (n && !numbers.includes(n)) numbers.push(n);
  return {
    ...payment,
    amount_to_pay: Math.max(0, subtractMoney(payment.amount_to_pay, credit)),
    net_payable: Math.max(0, subtractMoney(payment.net_payable, credit)),
    ...(payment.balance_outstanding !== undefined
      ? { balance_outstanding: Math.max(0, subtractMoney(payment.balance_outstanding, credit)) }
      : {}),
    debit_note_adjusted: sumMoney([payment.debit_note_adjusted, credit]),
    debit_note_numbers: numbers,
    three_way_match: {
      ...netMatch,
      bill_amount: billAmount,
      debit_note_amount: totalDebit,
      warnings: [
        ...netMatch.warnings,
        `Net of ${numbers.length ? `debit note${numbers.length > 1 ? 's' : ''} ${numbers.join(', ')}` : 'debit notes'} for returned goods (${formatINR(totalDebit)})`,
      ],
    },
  };
}

/** Spreads a credit over open balances in order; whatever they cannot absorb is returned as `unapplied`. */
export function allocateCredit(
  openBalances: number[],
  credit: number
): { allocations: number[]; unapplied: number } {
  let remaining = Math.max(0, roundMoney(credit));
  const allocations = openBalances.map((balance) => {
    const applied = Math.min(Math.max(0, roundMoney(balance)), remaining);
    remaining = subtractMoney(remaining, applied);
    return applied;
  });
  return { allocations, unapplied: remaining };
}

export type AgeingBucket = '0-30' | '31-60' | '61+';

function dayNumber(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}

/** Whole calendar days between a bill date and today (local days); 0 for future or unreadable dates. */
export function ageingDays(fromDate: string, now: Date = new Date()): number {
  const fromKey = toLocalDateKey(fromDate);
  if (!fromKey) return 0;
  const todayKey = toLocalDateKey(now.toISOString());
  return Math.max(0, dayNumber(todayKey) - dayNumber(fromKey));
}

export function ageingBucket(days: number): AgeingBucket {
  if (days > 60) return '61+';
  if (days > 30) return '31-60';
  return '0-30';
}

/** Open balances grouped by the age of the bill they belong to. */
export function bucketOutstanding(
  items: { date: string; balance: number }[],
  now: Date = new Date()
): Record<AgeingBucket, number> {
  const totals: Record<AgeingBucket, number> = { '0-30': 0, '31-60': 0, '61+': 0 };
  items.forEach((item) => {
    if (item.balance > 0) totals[ageingBucket(ageingDays(item.date, now))] += item.balance;
  });
  return totals;
}

/** Age in days of the oldest bill that still has a balance; 0 when everything is settled. */
export function oldestOpenAgeingDays(items: { date: string; balance: number }[], now: Date = new Date()): number {
  return items
    .filter((item) => item.balance > 0)
    .reduce((oldest, item) => Math.max(oldest, ageingDays(item.date, now)), 0);
}

/**
 * Fuel efficiency as shown on the diesel log: kilometres per litre for tippers (odometer based),
 * litres per hour for hour-metered machines. Returns 0 when it cannot be computed.
 */
export function fuelEfficiency(vehicleType: string, hoursOrKm: number, litres: number): number {
  if (hoursOrKm <= 0 || litres <= 0) return 0;
  const raw = vehicleType === 'Tipper' ? hoursOrKm / litres : litres / hoursOrKm;
  return Number(raw.toFixed(2));
}

/** A PO counts towards committed spend once it is approved and issued, and until it is cancelled. */
export function isCommittedPO(po: Pick<PurchaseOrder, 'status'>): boolean {
  return po.status !== 'Pending Approval' && po.status !== 'Cancelled';
}

/**
 * A PO takes challans when it is approved, still open, and was not marked "Challan not required"
 * (service, transport and direct-invoice POs, and in-house store purchases, skip the challan and GRN).
 */
export function isChallanPO(po: Pick<PurchaseOrder, 'status' | 'challan_required'>): boolean {
  return (
    po.challan_required !== false &&
    po.status !== 'Pending Approval' &&
    po.status !== 'Cancelled' &&
    po.status !== 'Received'
  );
}

/** Rate assumed for diesel that only exists as consumption logs (no PO price); shown as an estimate. */
export const DIESEL_FALLBACK_RATE_PER_LITRE = 92.5;

type SiteRef = { id: string; code: string; name: string };

/**
 * Name and code to display for a site. The site list is the source of truth, so renames show up
 * everywhere; the name saved on a record is only a fallback for sites that are no longer listed.
 */
export function labelSite(
  siteId: string,
  sites: SiteRef[],
  fallbackName?: string
): { siteName: string; siteCode: string } {
  const site = sites.find((s) => s.id === siteId);
  const siteName = site?.name || fallbackName || 'Site';
  return { siteName, siteCode: site?.code || siteName.substring(0, 3).toUpperCase() };
}

/** Diesel consumption logs grouped by site, priced at the fallback rate. */
export function dieselSiteSplit(
  logs: { site_id: string; site_name: string; litres_filled: number }[],
  sites: SiteRef[],
  ratePerLitre: number = DIESEL_FALLBACK_RATE_PER_LITRE
): { siteId: string; siteName: string; siteCode: string; qty: number; spend: number }[] {
  const litresBySite = new Map<string, { litres: number; savedName: string }>();
  logs.forEach((log) => {
    const entry = litresBySite.get(log.site_id) ?? { litres: 0, savedName: log.site_name };
    entry.litres += log.litres_filled;
    litresBySite.set(log.site_id, entry);
  });

  return Array.from(litresBySite, ([siteId, { litres, savedName }]) => ({
    siteId,
    ...labelSite(siteId, sites, savedName),
    qty: litres,
    spend: roundMoney(litres * ratePerLitre),
  }));
}

export interface DeliveryMatrixLine {
  lineId: string;
  itemName: string;
  unit: string;
  ordered: number;
  /** Everything dispatched on challans, whether or not it has arrived yet. */
  sent: number;
  /**
   * Everything that left the shop's stock: like `sent`, but a challan that arrived short still counts in full. The
   * shortfall was loaded on the vehicle, so it is not in stock (Karan, 23 Dec: a stock of 0.007 with nothing kept).
   */
  leftShop: number;
  /** What the Site Engineer has received (from GRNs). */
  received: number;
  /** Dispatched but not yet received at site. */
  inTransit: number;
  /** Ordered quantity not yet dispatched on any challan. */
  outstandingToSend: number;
  /** Short at receipt and closed: the site said it will not come (client 11 Dec, item 10b). */
  closedShort: number;
  /** Received into our own store's stock from a challan, not sent to the site: counted in `sent` and `leftShop` too. */
  keptInStore: number;
}

/**
 * The sent / received / outstanding matrix of a PO, one row per PO line. A PO is fulfilled by several
 * challans, so every figure is a running total across all of them.
 */
export function poDeliveryMatrix(
  po: Pick<PurchaseOrder, 'id' | 'items'> & Partial<Pick<PurchaseOrder, 'short_closures'>>,
  challans: {
    po_id: string;
    po_ids?: string[];
    status?: string;
    lines: { po_id?: string; po_line_id?: string; item_name: string; qty_sent_site: number; qty_received_site?: number; short_choice?: ShortReceiptChoice }[];
  }[],
  grns: (Pick<GoodsReceiptNote, 'po_id' | 'item_name' | 'qty_received'> & Partial<Pick<GoodsReceiptNote, 'po_line_id' | 'kept_from_challan_id'>>)[]
): DeliveryMatrixLine[] {
  const rows = po.items.map((item) => ({
    lineId: item.id,
    itemName: item.item_name,
    unit: item.unit,
    ordered: item.quantity,
    sent: 0,
    leftShop: 0,
    received: 0,
    inTransit: 0,
    outstandingToSend: 0,
    closedShort: 0,
    keptInStore: 0,
  }));
  const rowFor = (lineId: string | undefined, itemName: string) => {
    const byId = rows.find((row) => row.lineId === lineId);
    if (byId) return byId;
    const poLine = findPOLine(po.items, itemName);
    return rows.find((row) => row.lineId === poLine?.id);
  };

  challans
    // A rejected challan was refused at site, so its quantity is outstanding again
    .filter((challan) => (challan.po_id === po.id || challan.po_ids?.includes(po.id)) && challan.status !== 'Rejected')
    .forEach((challan) =>
      challan.lines
        .filter((line) => !line.po_id || line.po_id === po.id)
        .forEach((line) => {
        const row = rowFor(line.po_line_id, line.item_name);
        if (!row) return;
        // Received short, with the site's word on the rest (item 10b): only what arrived counts as sent. The rest is
        // to send again, or closed below; a receipt from before the choice keeps counting all of it as sent
        const arrivedShort = challan.status !== 'Dispatched' && line.short_choice !== undefined && line.qty_received_site !== undefined;
        row.sent = sumQty([row.sent, arrivedShort ? Math.min(line.qty_sent_site, line.qty_received_site!) : line.qty_sent_site]);
        row.leftShop = sumQty([row.leftShop, line.qty_sent_site]);
        if (challan.status === 'Dispatched') row.inTransit = sumQty([row.inTransit, line.qty_sent_site]);
      })
    );

  grns
    .filter((grn) => grn.po_id === po.id)
    .forEach((grn) => {
      const row = rowFor(grn.po_line_id, grn.item_name);
      if (!row) return;
      row.received = sumQty([row.received, grn.qty_received]);
      // What a challan kept in Head Office stock came from the vendor too: it is delivered, not still to send
      if (grn.kept_from_challan_id) {
        row.sent = sumQty([row.sent, grn.qty_received]);
        row.keptInStore = sumQty([row.keptInStore, grn.qty_received]);
        row.leftShop = sumQty([row.leftShop, grn.qty_received]);
      }
    });

  // What the site said will not come is closed on its line
  for (const closure of po.short_closures ?? []) {
    const row = rowFor(closure.po_line_id, closure.item_name);
    if (row) row.closedShort = sumQty([row.closedShort, closure.qty]);
  }

  return rows.map((row) => ({ ...row, outstandingToSend: Math.max(0, subtractQty(row.ordered, sumQty([row.sent, row.closedShort]))) }));
}

/** PO status implied by what has been received: every line in full (or closed short), some of it, or nothing yet. */
export function poReceiptStatus(matrix: DeliveryMatrixLine[]): 'Received' | 'Partially Received' | undefined {
  if (matrix.length === 0) return undefined;
  if (matrix.every((line) => sumQty([line.received, line.closedShort ?? 0]) >= line.ordered)) return 'Received';
  if (matrix.some((line) => line.received > 0)) return 'Partially Received';
  return undefined;
}

/**
 * How much of a vendor invoice has been settled. Cash paid, TDS, retention held, any advance already adjusted
 * and debit notes for goods sent back all count towards the bill; payments are matched to the invoice by number.
 */
export function invoiceSettlement(
  invoice: { invoice_number: string; amount: number },
  payments: (Pick<
    PaymentRecord,
    'invoice_number' | 'bill_number' | 'amount_paid' | 'tds_amount' | 'retention_amount' | 'advance_adjusted'
  > &
    Partial<Pick<PaymentRecord, 'debit_note_adjusted' | 'debit_note_in_bill' | 'credit_note_adjusted'>>)[]
): { settled: number; balance: number; status: 'Payment Ready' | 'Partially Paid' | 'Paid' } {
  const ofBill = payments.filter((p) => (p.invoice_number ?? p.bill_number) === invoice.invoice_number);
  // Money that has gone to the vendor (or been held from them), as against goods sent back and the vendor's credit notes
  const moneyPaid = sumMoney(ofBill.flatMap((p) => [p.amount_paid, p.tds_amount, p.retention_amount, p.advance_adjusted]));
  const settled = sumMoney([moneyPaid, ...ofBill.map(billCreditNotes)]);
  const balance = Math.max(0, subtractMoney(invoice.amount, settled));
  // A bill with only a return taken off is still to pay, not part paid
  const status = balance <= 0 && settled > 0 ? 'Paid' : moneyPaid > 0 ? 'Partially Paid' : 'Payment Ready';
  return { settled, balance, status };
}

/**
 * What is still to be taken from the shop to send what is left: goods an earlier challan took and did not send are in
 * stock already (Karan, 24 Dec evening: 30 taken and 9 sent, then "Rest of PO" took 21 again and showed 21 in stock).
 */
export function leftToTake(leftToSend: number, receivedBefore: number, leftShop: number): number {
  return Math.max(0, subtractQty(leftToSend, Math.max(0, subtractQty(receivedBefore, leftShop))));
}

/** The quantities a new challan proposes for each PO line: whatever earlier challans have not sent, less what the site said will not come. */
export function defaultChallanLines(
  po: Pick<PurchaseOrder, 'items'>,
  matrix: DeliveryMatrixLine[],
  /** What earlier challans took from the shop for a line. What of it was not sent yet is not taken again. */
  receivedBefore?: (line: { po_line_id: string; item_name: string }) => number
): {
  po_line_id: string;
  item_name: string;
  qty_required_po: number;
  qty_received_shop: number;
  qty_sent_site: number;
}[] {
  return po.items.map((item) => {
    const row = matrix.find((r) => r.lineId === item.id);
    const remaining = row?.outstandingToSend ?? item.quantity;
    return {
      po_line_id: item.id,
      item_name: item.item_name,
      qty_required_po: item.quantity,
      qty_received_shop: receivedBefore ? leftToTake(remaining, receivedBefore({ po_line_id: item.id, item_name: item.item_name }), row?.leftShop ?? 0) : remaining,
      qty_sent_site: remaining,
    };
  });
}

/**
 * A PO's invoicing position: its value, what vendors have billed, what is settled and what is still owed. What is yet
 * to invoice counts an invoice that closed its deliveries (a difference with a reason other than a part bill) as
 * covering them, and leaves out the rest of a part bill closed by hand.
 */
export function poSettlementSummary(
  po: Pick<PurchaseOrder, 'id' | 'grand_total'> & Partial<Pick<PurchaseOrder, 'invoicing_closures' | 'short_closures'>>,
  invoices: ({ po_id: string; invoice_number: string; amount: number } & Partial<Pick<Invoice, 'po_ids' | 'po_amount' | 'difference' | 'difference_reason'>>)[],
  payments: Parameters<typeof invoiceSettlement>[1]
): { poValue: number; invoiced: number; settled: number; invoiceBalance: number; yetToInvoice: number } {
  const poInvoices = invoices.filter((inv) => inv.po_id === po.id || inv.po_ids?.includes(po.id));
  const settlements = poInvoices.map((inv) => invoiceSettlement(inv, payments));
  const invoiced = sumMoney(poInvoices.map((inv) => inv.amount));
  return {
    poValue: po.grand_total,
    invoiced,
    settled: sumMoney(settlements.map((s) => s.settled)),
    invoiceBalance: sumMoney(settlements.map((s) => s.balance)),
    yetToInvoice: Math.max(0, subtractMoney(po.grand_total, sumMoney([...poInvoices.map(invoiceCovers), closedForInvoicing(po), shortClosedValue(po)]))),
  };
}

// --- Advances on a PO ---

type AdvanceLike = Pick<AdvancePaymentRecord, 'id' | 'amount' | 'status'> & Partial<Pick<AdvancePaymentRecord, 'po_id'>>;

/** Asked for or approved, and not yet paid or turned down. */
export function isAdvanceOpen(advance: Pick<AdvancePaymentRecord, 'status'>): boolean {
  return advance.status === 'Requested' || advance.status === 'Approved';
}

/** A PO takes an advance before its goods have all arrived, and not once it is cancelled. */
const ADVANCE_PO_STAGES: PurchaseOrder['status'][] = ['Pending Approval', 'Issued', 'Partially Received'];

/**
 * Whether money can be recorded on the PO before its bill: until all its goods have come, and after that until they are
 * billed (Karan, 25 Dec). A diesel PO has no receipt, so its bills alone say.
 */
export function poTakesAdvance(po: Pick<PurchaseOrder, 'status'>, { directBill, awaitsBill }: { directBill: boolean; awaitsBill: boolean }): boolean {
  if (po.status === 'Received' || directBill) return awaitsBill;
  return ADVANCE_PO_STAGES.includes(po.status);
}

type AdvanceTask = PaymentAmounts & Pick<PaymentRecord, 'id' | 'created_at'> & Partial<Pick<PaymentRecord, 'chain_deleted'>>;

/** The payment tasks a paid advance comes off: those nothing has been paid from yet, oldest first. */
function advanceTasks<T extends AdvanceTask>(tasks: T[]): T[] {
  return tasks
    .filter((t) => !t.chain_deleted && (t.status === 'Pending' || t.status === 'Approved') && !(t.amount_paid > 0) && t.balance_outstanding === undefined)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * What a billed PO still owes on bills nothing has been paid from: money already given to the vendor can be recorded up
 * to this after the bill has come (Karan, 25 Dec, 1:21 PM). A bill part paid already is finished with Release Pay.
 */
export function owedOnUntouchedBills(tasks: AdvanceTask[]): number {
  return sumMoney(advanceTasks(tasks).map((t) => Math.max(0, t.amount_to_pay)));
}

/** The advance asked for: the amount given, or that percentage of the PO value, to the rupee. */
export function advanceAmountFor(po: Pick<PurchaseOrder, 'grand_total'>, ask: { amount?: number; percent?: number }): number {
  if (ask.percent !== undefined) return roundMoney((po.grand_total * ask.percent) / 100);
  return roundMoney(ask.amount ?? 0);
}

/** What stops this advance being asked for on this PO, or null. */
export function advanceRequestProblem(
  po: Pick<PurchaseOrder, 'id' | 'po_number' | 'status' | 'grand_total'>,
  amount: number,
  advancesOfPO: AdvanceLike[],
  percent?: number,
  /** Whether the PO still takes one, when its bills are known (dbStore.takesAdvance); else its status alone says. */
  takesAdvance = ADVANCE_PO_STAGES.includes(po.status)
): string | null {
  if (!takesAdvance) {
    return `An advance is paid before the goods arrive: ${po.po_number} is ${po.status === 'Received' ? 'fully received' : po.status === 'Issued' ? 'fully billed' : po.status}.`;
  }
  if (percent !== undefined && !(percent > 0 && percent <= 100)) return 'Enter a percentage between 1 and 100.';
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter the advance amount, or a percentage of the PO value.';
  const open = advancesOfPO.find(isAdvanceOpen);
  if (open) return `${po.po_number} already has an advance waiting (${open.id}): pay or reject it first.`;
  const already = sumMoney(advancesOfPO.filter((a) => a.status !== 'Rejected' && a.status !== 'Closed').map((a) => a.amount));
  if (sumMoney([already, amount]) > po.grand_total) {
    return `Advances on ${po.po_number} would come to more than its value of ${formatINR(po.grand_total)} (${formatINR(already)} already).`;
  }
  return null;
}

/**
 * A newly paid advance comes off the PO's payment tasks that nothing has been paid from yet, oldest first: they were
 * raised for their whole value because the advance was not paid when their goods arrived. Returns what to take off
 * each; what is left over comes off lots still to arrive.
 */
export function advanceToTakeOffTasks(
  tasks: AdvanceTask[],
  amount: number
): { id: string; take: number }[] {
  let left = amount;
  const takes: { id: string; take: number }[] = [];
  for (const task of advanceTasks(tasks)) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, task.amount_to_pay));
    if (take > 0) takes.push({ id: task.id, take });
    left -= take;
  }
  return takes;
}
