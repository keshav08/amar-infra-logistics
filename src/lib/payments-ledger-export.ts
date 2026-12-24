import { billRefOf, billRefText, chainDeletedRef, outstandingAmountOf, paymentReleaseAllowed } from './finance';
import { generateListPDF, listPdfMoney, type ListPDFColumn, type ListPDFRow } from './pdf-generator';
import { advanceLedgerDate, ledgerRowAmounts, ledgerTotals, type LedgerRow, type LedgerTotals, type PartyLedger } from './payment-ledger';
import { sumMoney } from './amounts';
import { formatDate } from './utils';
import { paymentPartsOf } from './payment-parts';
import { differenceReasonLabel } from './invoice-difference';

/**
 * The Payments list as it leaves the screen (Changes.pdf 6.2 and 6.3): the CSV and the PDF hold the rows shown, in
 * the order shown, and end with the same Total row as the screen.
 */

/** The day a row shows: a bill's receipt, an advance's payment or approval. */
export const ledgerRowDate = (row: LedgerRow): string => (row.kind === 'bill' ? row.payment.created_at : advanceLedgerDate(row.advance));

/** What an advance row is (client 11 Dec, item 1). */
export const advanceRowLabel = (row: Extract<LedgerRow, { kind: 'advance' }>): string =>
  row.stage === 'to_pay' ? 'Advance to pay' : 'Advance, not yet billed';

/** A row's status in words, for an export. */
export function ledgerStatusText(row: LedgerRow): string {
  if (row.kind === 'advance') return row.stage === 'to_pay' ? 'Pay advance' : 'Comes off the bill';
  const p = row.payment;
  if (p.chain_deleted) return 'Paid, vendor owes back (chain deleted)';
  if (p.status === 'Paid') return 'Paid';
  if (outstandingAmountOf(p) <= 0) return 'Nothing due';
  if (!paymentReleaseAllowed(p)) return 'Awaiting approval';
  return p.status === 'Partially Paid' ? 'Part paid' : 'Approved, to pay';
}

const recordOf = (row: LedgerRow) => (row.kind === 'bill' ? row.payment : row.advance);
const refOf = (row: LedgerRow) =>
  row.kind === 'bill' ? `${billRefText(row.payment)} / ${row.payment.po_number ?? ''}` : `${advanceRowLabel(row)} / ${row.advance.po_number ?? ''}`;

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
    'Credit Note',
    'Net Payable',
    'TDS Deducted',
    'Retention Held',
    'Paid (incl. TDS, retention)',
    'Balance O/S',
    'Status',
    'UTR Reference',
    'PO Amount Billed Against',
    'Invoice Difference',
    'Difference Reason',
  ];
  const body = rows.map((row): (string | number)[] => {
    const { bill, advance, creditNote, paid, balance } = ledgerRowAmounts(row);
    const record = recordOf(row);
    const common = [formatDate(ledgerRowDate(row)), record.id, record.po_number ?? '', record.vendor_name ?? '', ownerOf(row) ?? '', record.site_name ?? ''];
    if (row.kind === 'bill') {
      const p = row.payment;
      return [
        ...common,
        billRefOf(p) ?? chainDeletedRef(p) ?? '',
        bill ?? '',
        p.po_value,
        advance,
        creditNote,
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
    return [
      ...common,
      `${advanceRowLabel(row)} (${a.id})`,
      '',
      poValueOf?.(a.po_id) ?? '',
      advance,
      '',
      balance,
      0,
      0,
      paid,
      balance,
      ledgerStatusText(row),
      a.utr_reference || '',
      '',
      '',
      '',
    ];
  });
  const totals = ledgerTotals(rows);
  const at = (header: string) => headers.indexOf(header);
  const totalRow: (string | number)[] = headers.map(() => '');
  totalRow[0] = 'Total';
  totalRow[at('Vendor')] = `${totals.rows} rows`;
  totalRow[at('Bill Amount')] = totals.bill;
  totalRow[at('Advance Adjusted')] = totals.advance;
  totalRow[at('Credit Note')] = totals.creditNote;
  totalRow[at('Paid (incl. TDS, retention)')] = totals.paid;
  totalRow[at('Balance O/S')] = totals.balance;
  return { headers, rows: [...body, totalRow] };
}

const PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Date', width: 16 },
  { header: 'Party', width: 36 },
  { header: 'Site', width: 22 },
  { header: 'Creditor owner', width: 18 },
  { header: 'Invoice / PO', width: 36 },
  { header: 'Bill (Rs.)', width: 22, align: 'right' },
  { header: 'Advance (Rs.)', width: 22, align: 'right' },
  { header: 'Credit note (Rs.)', width: 22, align: 'right' },
  { header: 'Paid (Rs.)', width: 22, align: 'right' },
  { header: 'Balance O/S (Rs.)', width: 22, align: 'right' },
  { header: 'Status', width: 22 },
];

/** The PDF of the list: the letterhead, the filters in its heading, the rows and the Total row. */
export function paymentsLedgerPdf(rows: LedgerRow[], { ownerOf, filters, printedAt }: ExportLookups & { filters: string[]; printedAt?: Date }) {
  const totals = ledgerTotals(rows);
  const notes = [
    'On a bill, Balance O/S = Bill - Advance - Credit note - Paid. Paid includes TDS and retention held.',
    'Bills and advances still to pay are listed whatever their date; paid ones only when paid within the period.',
  ];
  if (totals.advancesToPay > 0) {
    notes.unshift(`Balance O/S includes Rs. ${listPdfMoney(totals.advancesToPay)} of approved advances still to pay.`);
  }
  if (totals.advancesUnbilled > 0) {
    notes.unshift(`Rs. ${listPdfMoney(totals.advancesUnbilled)} of advances paid is not yet billed: it comes off the vendor's next bill.`);
  }
  if (totals.owesBack > 0) {
    notes.unshift(`Vendors owe back Rs. ${listPdfMoney(totals.owesBack)} where an advance or a credit note was more than its bill, goods were returned after payment, or a paid entry was deleted; it is not taken off the balance.`);
  }
  return generateListPDF({
    title: 'PAYMENTS LEDGER',
    subtitle: totals.rows === 1 ? '1 row' : `${totals.rows} rows`,
    filters,
    columns: PDF_COLUMNS,
    rows: rows.map((row) => {
      const { bill, advance, creditNote, paid, balance } = ledgerRowAmounts(row);
      const record = recordOf(row);
      return [
        formatDate(ledgerRowDate(row)),
        record.vendor_name ?? '',
        record.site_name ?? '',
        ownerOf(row) ?? '',
        refOf(row),
        bill === undefined ? '-' : listPdfMoney(bill),
        listPdfMoney(advance),
        row.kind === 'advance' ? '-' : listPdfMoney(creditNote),
        row.kind === 'advance' && row.stage === 'unbilled' ? '-' : listPdfMoney(paid),
        listPdfMoney(balance),
        ledgerStatusText(row),
      ];
    }),
    totals: [
      'Total',
      `${totals.rows} rows`,
      '',
      '',
      '',
      listPdfMoney(totals.bill),
      listPdfMoney(totals.advance),
      listPdfMoney(totals.creditNote),
      listPdfMoney(totals.paid),
      listPdfMoney(totals.balance),
      '',
    ],
    notes,
    printedAt,
  });
}

/** A party's totals in the party-wise ledger's columns: Purchase | Advance | Credit note | Paid | Balance O/S. */
const partyMoney = (t: Pick<LedgerTotals, 'bill' | 'advance' | 'creditNote' | 'paid' | 'balance'>) =>
  [t.bill, t.advance, t.creditNote, t.paid, t.balance].map(listPdfMoney);

/** The grand total of the parties shown: the sums of their totals, which are the sums of their rows. */
export function partyGrandTotals(parties: PartyLedger[]): LedgerTotals {
  return ledgerTotals(parties.flatMap((p) => p.rows));
}

/**
 * The party-wise ledger as CSV (client 11 Dec, item 3): one row per party with its totals, then the Total row, the
 * same figures as the screen.
 */
export function paymentsPartyCsv(parties: PartyLedger[], { ownerOfParty }: { ownerOfParty: (party: PartyLedger) => string | undefined }) {
  const headers = ['Party', 'Creditor Owner', 'Bills', 'Purchase', 'Advance', 'Credit Note', 'Paid (incl. TDS, retention)', 'Balance O/S', 'Vendor Owes Back'];
  const total = partyGrandTotals(parties);
  return {
    headers,
    rows: [
      ...parties.map((p): (string | number)[] => [
        p.name,
        ownerOfParty(p) ?? '',
        p.totals.bills,
        p.totals.bill,
        p.totals.advance,
        p.totals.creditNote,
        p.totals.paid,
        p.totals.balance,
        p.totals.owesBack || '',
      ]),
      ['Total', parties.length === 1 ? '1 party' : `${parties.length} parties`, total.bills, total.bill, total.advance, total.creditNote, total.paid, total.balance, total.owesBack || ''],
    ],
  };
}

const PARTY_PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Party / bill', width: 60 },
  { header: 'Creditor owner / date', width: 24 },
  { header: 'Purchase (Rs.)', width: 24, align: 'right' },
  { header: 'Advance (Rs.)', width: 22, align: 'right' },
  { header: 'Credit note (Rs.)', width: 22, align: 'right' },
  { header: 'Paid (Rs.)', width: 22, align: 'right' },
  { header: 'Balance O/S (Rs.)', width: 24, align: 'right' },
];

/**
 * The party-wise ledger as a PDF (client 11 Dec, item 3): one row per party with its totals, or "with bills": each
 * party as a heading with its bills under it and its totals as a subtotal. The heading states the filters, and the
 * Total row equals the screen's and the tile.
 */
export function paymentsPartyPdf(
  parties: PartyLedger[],
  {
    ownerOfParty,
    withBills,
    filters,
    owner,
    printedAt,
  }: {
    ownerOfParty: (party: PartyLedger) => string | undefined;
    withBills: boolean;
    filters: string[];
    /** The creditor owner the list is filtered to: printed large in the heading (Karan's PDF of 24 Dec, point 2). */
    owner?: string;
    printedAt?: Date;
  }
) {
  const total = partyGrandTotals(parties);
  const billLine = (row: LedgerRow): string[] => {
    const { bill, advance, creditNote, paid, balance } = ledgerRowAmounts(row);
    return [
      `   ${refOf(row)}`,
      formatDate(ledgerRowDate(row)),
      bill === undefined ? '-' : listPdfMoney(bill),
      listPdfMoney(advance),
      row.kind === 'advance' ? '-' : listPdfMoney(creditNote),
      row.kind === 'advance' && row.stage === 'unbilled' ? '-' : listPdfMoney(paid),
      listPdfMoney(balance),
    ];
  };
  const rows: ListPDFRow[] = withBills
    ? parties.flatMap((p): ListPDFRow[] => [
        { kind: 'group', label: `${p.name}${ownerOfParty(p) ? ` (${ownerOfParty(p)})` : ''}` },
        ...p.rows.map(billLine),
        { kind: 'subtotal', cells: [`${p.name}: ${p.totals.bills === 1 ? '1 bill' : `${p.totals.bills} bills`}`, '', ...partyMoney(p.totals)] },
      ])
    : parties.map((p) => [`${p.name} (${p.totals.bills === 1 ? '1 bill' : `${p.totals.bills} bills`})`, ownerOfParty(p) ?? '', ...partyMoney(p.totals)]);
  const notes = ['On a bill, Balance O/S = Purchase - Advance - Credit note - Paid. Paid includes TDS and retention held.'];
  if (total.advancesToPay > 0) notes.unshift(`Balance O/S includes Rs. ${listPdfMoney(total.advancesToPay)} of approved advances still to pay.`);
  if (total.advancesUnbilled > 0) notes.unshift(`Rs. ${listPdfMoney(total.advancesUnbilled)} of advances paid is not yet billed: it comes off the vendor's next bill.`);
  const owesBack = sumMoney(parties.map((p) => p.totals.owesBack));
  if (owesBack > 0) notes.unshift(`Vendors owe back Rs. ${listPdfMoney(owesBack)} where an advance or a credit note was more than its bill, goods were returned after payment, or a paid entry was deleted; it is not taken off the balance.`);
  return generateListPDF({
    plain: { heading: owner ? `Creditor owner: ${owner}` : 'All creditor owners' },
    title: withBills ? 'PAYMENTS LEDGER BY PARTY, WITH BILLS' : 'PAYMENTS LEDGER BY PARTY',
    subtitle: parties.length === 1 ? '1 party' : `${parties.length} parties`,
    filters,
    columns: PARTY_PDF_COLUMNS,
    rows,
    totals: [`Total, ${parties.length === 1 ? '1 party' : `${parties.length} parties`}`, '', ...partyMoney(total)],
    notes,
    printedAt,
  });
}
