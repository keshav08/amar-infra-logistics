import type { PaymentRecord } from '@/types';
import { sumMoney } from './amounts';
import { paymentReleaseAllowed, type CreditorBill } from './finance';
import { invoiceNumberKey } from './invoice-numbers';
import { type PaymentStatusFilter } from './payment-ledger';
import { generateListPDF, listPdfMoney, type ListPDFColumn } from './pdf-generator';

/**
 * The Creditors tab with the filters, Total row and exports of the Payments list (Changes.pdf 7.2). A vendor's row
 * adds up the bills that match the filters, so the Total row, the tile's "matches your filters" and the exports
 * all equal the rows shown.
 */

type TaskFields = Pick<PaymentRecord, 'po_id' | 'status' | 'invoice_number' | 'bill_number' | 'bill_amount'>;

/**
 * Where a creditor's bill stands, in the Payments list's terms: paid off, approved and ready to pay, or waiting for
 * the Director's approval. The approval is on the bill's payment task (the one carrying its invoice number).
 */
export function creditorBillStatus(bill: Pick<CreditorBill, 'poId' | 'invoiceNumber' | 'balance'>, payments: TaskFields[]): PaymentStatusFilter {
  if (bill.balance <= 0) return 'Paid';
  const key = invoiceNumberKey(bill.invoiceNumber);
  const task = payments.find((p) => p.po_id === bill.poId && invoiceNumberKey(p.invoice_number ?? p.bill_number ?? '') === key);
  return task && paymentReleaseAllowed(task) ? 'Approved' : 'Pending';
}

/** A vendor's row on the Creditors tab, as the exports need it. */
export interface CreditorListRow {
  partyName: string;
  gstin: string;
  owner?: string;
  material: string;
  destinationSites: string[];
  billedAmount: number;
  paidAmount: number;
  balanceOS: number;
  /** What the vendor owes back for goods returned, or a credit note, after payment. */
  credit: number;
  /** Advances approved and still to pay, part of the balance (client 11 Dec, item 1). */
  advanceToPay?: number;
  ageingCategory: string;
}

export interface CreditorTotals {
  rows: number;
  billed: number;
  paid: number;
  balance: number;
  credit: number;
}

/** The Total row: the sums of the vendor rows shown, to the paisa. */
export function creditorTotals(rows: CreditorListRow[]): CreditorTotals {
  return {
    rows: rows.length,
    billed: sumMoney(rows.map((r) => r.billedAmount)),
    paid: sumMoney(rows.map((r) => r.paidAmount)),
    balance: sumMoney(rows.map((r) => r.balanceOS)),
    credit: sumMoney(rows.map((r) => r.credit)),
  };
}

/** The CSV of the list as shown, ending with the Total row. */
export function creditorsCsv(rows: CreditorListRow[]) {
  const headers = ['Vendor', 'GSTIN', 'Creditor Owner', 'Material', 'Destination Sites', 'Billed', 'Paid', 'Balance O/S', 'Vendor Owes Back', 'Ageing (days)'];
  const totals = creditorTotals(rows);
  return {
    headers,
    rows: [
      ...rows.map((r) => [r.partyName, r.gstin, r.owner ?? '', r.material, r.destinationSites.join('; '), r.billedAmount, r.paidAmount, r.balanceOS, r.credit || '', r.ageingCategory]),
      ['Total', `${totals.rows} vendors`, '', '', '', totals.billed, totals.paid, totals.balance, totals.credit || '', ''],
    ],
  };
}

const PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Vendor', width: 48 },
  { header: 'Creditor owner', width: 20 },
  { header: 'Material', width: 24 },
  { header: 'Destination sites', width: 40 },
  { header: 'Billed (Rs.)', width: 24, align: 'right' },
  { header: 'Paid (Rs.)', width: 24, align: 'right' },
  { header: 'Balance O/S (Rs.)', width: 24, align: 'right' },
  { header: 'Ageing (days)', width: 16 },
];

/** The PDF of the list: the letterhead, the filters in its heading, a row per vendor and the Total row. */
export function creditorsPdf(rows: CreditorListRow[], { filters, printedAt }: { filters: string[]; printedAt?: Date }) {
  const totals = creditorTotals(rows);
  const notes = ['Balances as on the day printed: what each vendor has invoiced less what is settled (paid, advance, TDS, retention and debit notes).'];
  if (totals.credit > 0) notes.unshift(`Vendors owe back Rs. ${listPdfMoney(totals.credit)} for goods returned or credit notes after payment; it is not taken off the balance.`);
  const advancesToPay = sumMoney(rows.map((r) => r.advanceToPay));
  if (advancesToPay > 0) notes.unshift(`Balance O/S includes Rs. ${listPdfMoney(advancesToPay)} of advances approved and still to pay.`);
  return generateListPDF({
    title: 'CREDITORS',
    subtitle: totals.rows === 1 ? '1 vendor' : `${totals.rows} vendors`,
    filters,
    columns: PDF_COLUMNS,
    rows: rows.map((r) => [
      r.gstin ? `${r.partyName} (${r.gstin})` : r.partyName,
      r.owner ?? '',
      r.material,
      r.destinationSites.join(', '),
      listPdfMoney(r.billedAmount),
      listPdfMoney(r.paidAmount),
      listPdfMoney(r.balanceOS),
      r.ageingCategory,
    ]),
    totals: ['Total', '', '', `${totals.rows} vendors`, listPdfMoney(totals.billed), listPdfMoney(totals.paid), listPdfMoney(totals.balance), ''],
    notes,
    printedAt,
  });
}
