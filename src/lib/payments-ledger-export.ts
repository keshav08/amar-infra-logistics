import { billRefOf, billRefText, chainDeletedRef, outstandingAmountOf, paymentReleaseAllowed } from './finance';
import { generateListPDF, listPdfMoney, type ListPDFColumn } from './pdf-generator';
import { advanceLedgerDate, isAdvancePaid, ledgerRowAmounts, ledgerTotals, type LedgerRow } from './payment-ledger';
import { formatDate } from './utils';
import { paymentPartsOf } from './payment-parts';
import { differenceReasonLabel } from './invoice-difference';

/**
 * The Payments list as it leaves the screen (Changes.pdf 6.2 and 6.3): the CSV and the PDF hold the rows shown, in
 * the order shown, and end with the same Total row as the screen.
 */

/** The day a row shows: a bill's receipt, an advance's payment or approval. */
export const ledgerRowDate = (row: LedgerRow): string => (row.kind === 'bill' ? row.payment.created_at : advanceLedgerDate(row.advance));

/** A row's status in words, for an export. */
export function ledgerStatusText(row: LedgerRow): string {
  if (row.kind === 'advance') return isAdvancePaid(row.advance) ? 'Advance paid' : 'Advance to pay';
  const p = row.payment;
  if (p.chain_deleted) return 'Paid, vendor owes back (chain deleted)';
  if (p.status === 'Paid') return 'Paid';
  if (outstandingAmountOf(p) <= 0) return 'Nothing due';
  if (!paymentReleaseAllowed(p)) return 'Awaiting approval';
  return p.status === 'Partially Paid' ? 'Part paid' : 'Approved, to pay';
}

const recordOf = (row: LedgerRow) => (row.kind === 'bill' ? row.payment : row.advance);
const refOf = (row: LedgerRow) =>
  row.kind === 'bill' ? `${billRefText(row.payment)} / ${row.payment.po_number ?? ''}` : `Advance / ${row.advance.po_number ?? ''}`;

interface ExportLookups {
  /** The vendor's creditor owner, if it has one. */
  ownerOf: (row: LedgerRow) => string | undefined;
  /** An advance's PO value, for the CSV's PO Value column. */
  poValueOf?: (poId: string | undefined) => number | undefined;
}

/** The CSV of the list: every column the old ledger export had, with the bill amount, the date and the owner, then the Total row. */
export function paymentsLedgerCsv(rows: LedgerRow[], { ownerOf, poValueOf }: ExportLookups) {
  const headers = [
    'Date',
    'Payment ID',
    'PO Number',
    'Vendor',
    'Creditor Owner',
    'Site',
    'Bill Number',
    'Bill Amount',
    'PO Value',
    'Advance Adjusted',
    'Net Payable',
    'TDS Deducted',
    'Retention Held',
    'Amount Paid',
    'Balance O/S',
    'Status',
    'UTR Reference',
    'PO Amount Billed Against',
    'Invoice Difference',
    'Difference Reason',
  ];
  const body = rows.map((row): (string | number)[] => {
    const { bill, paid, balance } = ledgerRowAmounts(row);
    const record = recordOf(row);
    const common = [formatDate(ledgerRowDate(row)), record.id, record.po_number ?? '', record.vendor_name ?? '', ownerOf(row) ?? '', record.site_name ?? ''];
    if (row.kind === 'bill') {
      const p = row.payment;
      return [
        ...common,
        billRefOf(p) ?? chainDeletedRef(p) ?? '',
        bill ?? '',
        p.po_value,
        p.advance_adjusted,
        p.net_payable,
        p.tds_amount || 0,
        p.retention_amount || 0,
        paid,
        balance,
        ledgerStatusText(row),
        // Every part's UTR, for a bill paid in parts (QA 1112, E6)
        paymentPartsOf(p).map((part) => part.utr).filter(Boolean).join('; ') || p.utr_number || '',
        // What the invoice was compared with and why it differs (Changes.pdf 5.2)
        p.bill_po_amount ?? '',
        p.bill_po_amount !== undefined ? p.bill_difference ?? 0 : '',
        [differenceReasonLabel(p.bill_difference_reason), p.bill_difference_note].filter(Boolean).join(': '),
      ];
    }
    const a = row.advance;
    return [...common, 'Advance', '', poValueOf?.(a.po_id) ?? '', '', a.amount, 0, 0, paid, balance, ledgerStatusText(row), a.utr_reference || '', '', '', ''];
  });
  const totals = ledgerTotals(rows);
  const at = (header: string) => headers.indexOf(header);
  const totalRow: (string | number)[] = headers.map(() => '');
  totalRow[0] = 'Total';
  totalRow[at('Vendor')] = `${totals.rows} rows`;
  totalRow[at('Bill Amount')] = totals.bill;
  totalRow[at('Amount Paid')] = totals.paid;
  totalRow[at('Balance O/S')] = totals.balance;
  return { headers, rows: [...body, totalRow] };
}

const PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Date', width: 17 },
  { header: 'Party', width: 42 },
  { header: 'Site', width: 28 },
  { header: 'Creditor owner', width: 20 },
  { header: 'Invoice / PO', width: 40 },
  { header: 'Bill Amount (Rs.)', width: 24, align: 'right' },
  { header: 'Paid (Rs.)', width: 24, align: 'right' },
  { header: 'Balance O/S (Rs.)', width: 24, align: 'right' },
  { header: 'Status', width: 22 },
];

/** The PDF of the list: the letterhead, the filters in its heading, the rows and the Total row. */
export function paymentsLedgerPdf(rows: LedgerRow[], { ownerOf, filters, printedAt }: ExportLookups & { filters: string[]; printedAt?: Date }) {
  const totals = ledgerTotals(rows);
  const notes = ['Bills and advances still to pay are listed whatever their date; paid ones only when paid within the period.'];
  if (totals.advancesToPay > 0) {
    notes.unshift(`Balance O/S includes Rs. ${listPdfMoney(totals.advancesToPay)} of approved advances still to pay.`);
  }
  return generateListPDF({
    title: 'PAYMENTS LEDGER',
    subtitle: totals.rows === 1 ? '1 row' : `${totals.rows} rows`,
    filters,
    columns: PDF_COLUMNS,
    rows: rows.map((row) => {
      const { bill, paid, balance } = ledgerRowAmounts(row);
      const record = recordOf(row);
      return [
        formatDate(ledgerRowDate(row)),
        record.vendor_name ?? '',
        record.site_name ?? '',
        ownerOf(row) ?? '',
        refOf(row),
        bill === undefined ? '-' : listPdfMoney(bill),
        listPdfMoney(paid),
        listPdfMoney(balance),
        ledgerStatusText(row),
      ];
    }),
    totals: ['Total', `${totals.rows} rows`, '', '', '', listPdfMoney(totals.bill), listPdfMoney(totals.paid), listPdfMoney(totals.balance), ''],
    notes,
    printedAt,
  });
}
