import type { VendorMaster } from '@/types';
import { sumMoney } from './amounts';
import { NO_COMPANY_LABEL } from './billing-company';
import { ageingDays } from './finance';
import { poPlaceName } from './store-places';
import type { InvoiceQueueRow } from './invoice-queue';
import { generateListPDF, listPdfMoney, type ListPDFColumn, type ListPDFRow } from './pdf-generator';
import { formatDate } from './utils';

/**
 * "Invoices not uploaded", per creditor owner (Changes.pdf 7.1): the POs waiting for a vendor's invoice, grouped by
 * the Purchase Head the vendor belongs to, each owner with a subtotal, as a CSV that opens in Excel and as a PDF.
 */

/** A vendor's creditor owner, found by its id or else its name. "General" is no owner. */
export function creditorOwnerOf(
  vendors: Pick<VendorMaster, 'id' | 'name' | 'assigned_owner'>[],
  vendorId: string | undefined,
  vendorName: string | undefined
): string | undefined {
  const name = (vendorName ?? '').trim().toLowerCase();
  const owner = vendors.find((v) => (vendorId && v.id === vendorId) || (name && (v.name ?? '').trim().toLowerCase() === name))?.assigned_owner;
  return owner && owner !== 'General' ? owner : undefined;
}

/** creditorOwnerOf for a whole list: each party is looked up in the register once. */
export function creditorOwnerLookup(vendors: Pick<VendorMaster, 'id' | 'name' | 'assigned_owner'>[]) {
  const found = new Map<string, string | undefined>();
  return (vendorId: string | undefined, vendorName: string | undefined): string | undefined => {
    const key = `${vendorId ?? ''}|${vendorName ?? ''}`;
    if (!found.has(key)) found.set(key, creditorOwnerOf(vendors, vendorId, vendorName));
    return found.get(key);
  };
}

/** The filter value for vendors with no creditor owner. */
export const NO_OWNER = '__none__';
export const NO_OWNER_LABEL = 'No creditor owner';

export interface OwnerGroup {
  owner: string;
  rows: InvoiceQueueRow[];
  count: number;
  amount: number;
}

/** The rows grouped by creditor owner, A to Z, with vendors that have none last; the rows keep their order. */
export function groupByOwner(rows: InvoiceQueueRow[], ownerOf: (row: InvoiceQueueRow) => string | undefined): OwnerGroup[] {
  const groups = new Map<string, InvoiceQueueRow[]>();
  for (const row of rows) {
    const owner = ownerOf(row) || NO_OWNER_LABEL;
    groups.set(owner, [...(groups.get(owner) ?? []), row]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === NO_OWNER_LABEL ? 1 : b === NO_OWNER_LABEL ? -1 : a.localeCompare(b, 'en', { sensitivity: 'base' })))
    .map(([owner, list]) => ({ owner, rows: list, count: list.length, amount: sumMoney(list.map((r) => r.balanceToInvoice)) }));
}

/** When the goods came: the day of the first lot, and of the last if later lots came on other days. */
function receivedText(row: InvoiceQueueRow): string {
  if (!row.firstReceivedAt) return '';
  const first = formatDate(row.firstReceivedAt);
  const last = row.lastReceivedAt ? formatDate(row.lastReceivedAt) : first;
  return last === first ? first : `${first} to ${last}`;
}

/** Days since the first lot arrived: how long the vendor's invoice has been awaited. */
const daysWaiting = (row: InvoiceQueueRow, now: Date) => (row.firstReceivedAt ? ageingDays(row.firstReceivedAt, now) : 0);
const posText = (n: number) => (n === 1 ? '1 PO' : `${n} POs`);

/** The CSV: a row per PO under its owner, a subtotal row after each owner, and the total; the company billed last, when used. */
export function invoiceQueueCsv(rows: InvoiceQueueRow[], ownerOf: (row: InvoiceQueueRow) => string | undefined, now = new Date(), companyOf?: (row: InvoiceQueueRow) => string | undefined) {
  const headers = ['Creditor Owner', 'Vendor', 'PO Number', 'Site', 'Material Received', 'Amount To Invoice', 'Received On', 'Days Waiting', ...(companyOf ? ['Billed To'] : [])];
  const blank = companyOf ? [''] : [];
  const groups = groupByOwner(rows, ownerOf);
  const lines: (string | number)[][] = groups.flatMap((g) => [
    ...g.rows.map((r) => [g.owner, r.po.vendor_name, r.po.po_number, poPlaceName(r.po), r.material, r.balanceToInvoice, receivedText(r), daysWaiting(r, now), ...(companyOf ? [companyOf(r) ?? NO_COMPANY_LABEL] : [])]),
    [`Subtotal: ${g.owner}`, posText(g.count), '', '', '', g.amount, '', '', ...blank],
  ]);
  lines.push(['Total', posText(rows.length), '', '', '', sumMoney(groups.map((g) => g.amount)), '', '', ...blank]);
  return { headers, rows: lines };
}

const PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Vendor', width: 44 },
  { header: 'PO', width: 30 },
  { header: 'Site', width: 32 },
  { header: 'Material received', width: 50 },
  { header: 'To invoice (Rs.)', width: 24, align: 'right' },
  { header: 'Received on', width: 28 },
  { header: 'Days waiting', width: 16, align: 'right' },
];

/** The PDF: the letterhead, the filters, a group per creditor owner with its subtotal, and the total. */
export function invoiceQueuePdf(
  rows: InvoiceQueueRow[],
  { ownerOf, filters, now = new Date() }: { ownerOf: (row: InvoiceQueueRow) => string | undefined; filters: string[]; now?: Date }
) {
  const groups = groupByOwner(rows, ownerOf);
  const body: ListPDFRow[] = groups.flatMap((g): ListPDFRow[] => [
    { kind: 'group', label: `${g.owner}: ${posText(g.count)} waiting for an invoice` },
    ...g.rows.map((r) => [r.po.vendor_name, r.po.po_number, poPlaceName(r.po), r.material, listPdfMoney(r.balanceToInvoice), receivedText(r), String(daysWaiting(r, now))]),
    { kind: 'subtotal', cells: [`Subtotal: ${g.owner}`, posText(g.count), '', '', listPdfMoney(g.amount), '', ''] },
  ]);
  return generateListPDF({
    title: 'INVOICES NOT UPLOADED',
    subtitle: `${posText(rows.length)} waiting for the vendor's invoice`,
    filters,
    columns: PDF_COLUMNS,
    rows: body,
    totals: ['Total', posText(rows.length), '', '', listPdfMoney(sumMoney(groups.map((g) => g.amount))), '', ''],
    notes: ['To invoice: the value of the goods received and kept, less what the vendor has invoiced so far. Days waiting count from the first lot received.'],
    printedAt: now,
  });
}
