import type { PaymentRecord } from '@/types';
import { formatDate } from './utils';

/**
 * A vendor's invoice number may be logged once. Vendors restart their numbering each April, so the same number in
 * another financial year is a new bill. Numbers are compared ignoring case and spaces: "INV / 12" is "inv/12".
 */

/** An invoice number as it is compared: without spaces, in lower case. */
export function invoiceNumberKey(invoiceNumber: string): string {
  return invoiceNumber.replace(/\s+/g, '').toLowerCase();
}

/** The financial year (April to March) a day falls in, named by its first year: 10 Dec 2026 and 15 Mar 2027 are 2026. */
export function financialYearOf(dateKey: string): number {
  const [year, month] = dateKey.slice(0, 10).split('-').map(Number);
  return month >= 4 ? year : year - 1;
}

/** A bill already logged: an invoice, or a payment row billed before invoices were kept. */
export interface LoggedBill {
  po_id: string;
  po_number?: string;
  vendor_id?: string;
  vendor_name?: string;
  invoice_number: string;
  /** The vendor's invoice date (a day), else when it was logged. */
  date: string;
}

type NewBill = Pick<LoggedBill, 'vendor_id' | 'vendor_name' | 'invoice_number' | 'date'>;

const nameKey = (name?: string) => (name ?? '').replace(/\s+/g, '').toLowerCase();

export function sameVendor(a: Pick<LoggedBill, 'vendor_id' | 'vendor_name'>, b: Pick<LoggedBill, 'vendor_id' | 'vendor_name'>): boolean {
  if (a.vendor_id && b.vendor_id) return a.vendor_id === b.vendor_id;
  return Boolean(nameKey(a.vendor_name)) && nameKey(a.vendor_name) === nameKey(b.vendor_name);
}

/** Every bill logged so far: the invoices, and payment rows that carry a bill no invoice record matches. */
export function loggedBills(
  invoices: (Omit<LoggedBill, 'date'> & { date?: string; created_at?: string })[],
  payments: Pick<PaymentRecord, 'po_id' | 'po_number' | 'vendor_id' | 'vendor_name' | 'bill_amount' | 'bill_number' | 'invoice_number' | 'bill_date' | 'created_at'>[] = []
): LoggedBill[] {
  const fromInvoices = invoices.map((inv) => ({ ...inv, date: inv.date || inv.created_at || '' }));
  const recorded = new Set(fromInvoices.map((inv) => `${inv.po_id}|${invoiceNumberKey(inv.invoice_number)}`));
  const fromPayments = payments.flatMap((p) => {
    const number = p.invoice_number || p.bill_number || '';
    if (!(p.bill_amount > 0) || !number || recorded.has(`${p.po_id}|${invoiceNumberKey(number)}`)) return [];
    return [{ po_id: p.po_id, po_number: p.po_number, vendor_id: p.vendor_id, vendor_name: p.vendor_name, invoice_number: number, date: p.bill_date || p.created_at || '' }];
  });
  return [...fromInvoices, ...fromPayments];
}

/** The bill already logged with this vendor's invoice number in the same financial year, if there is one. */
export function findDuplicateInvoice(bill: NewBill, logged: LoggedBill[]): LoggedBill | undefined {
  const key = invoiceNumberKey(bill.invoice_number);
  if (!key) return undefined;
  const year = bill.date ? financialYearOf(bill.date) : undefined;
  return logged.find(
    (earlier) =>
      invoiceNumberKey(earlier.invoice_number) === key &&
      sameVendor(earlier, bill) &&
      (year === undefined || !earlier.date || financialYearOf(earlier.date) === year)
  );
}

/** Why the invoice is refused: the number, the vendor, and where and when it was logged before. */
export function duplicateInvoiceMessage(bill: NewBill, earlier: LoggedBill): string {
  const dated = earlier.date ? `, dated ${formatDate(earlier.date)}` : '';
  return `Invoice "${bill.invoice_number.trim()}" from ${bill.vendor_name || earlier.vendor_name || 'this vendor'} is already logged on ${
    earlier.po_number || earlier.po_id
  }${dated}. A vendor's invoice number can be logged only once in a financial year.`;
}
