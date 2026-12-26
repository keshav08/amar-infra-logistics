import { billRefOf, billRefText, chainDeletedRef, outstandingAmountOf, paymentReleaseAllowed } from './finance';
import { generateListPDF, listPdfMoney, type ListPDFColumn, type ListPDFRow } from './pdf-generator';
import { advanceLedgerDate, ledgerRowAmounts, ledgerTotals, type LedgerRow, type LedgerTotals, type PartyLedger } from './payment-ledger';
import { sumMoney } from './amounts';
import { formatDate } from './utils';
import { paymentPartsOf } from './payment-parts';
import { differenceNeedsReason, differenceReasonLabel } from './invoice-difference';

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

/**
 * What the goods of a bill come to at the PO's rates, and how far the bill is from it (Karan, 26 Dec evening: "PO 6,000,
 * bill 8,000, the PDF must show both"). Nothing for an advance, or a bill logged before the two were compared.
 */
export function billAgainstPO(row: LedgerRow): { poAmount?: number; difference?: number } {
  if (row.kind !== 'bill' || row.payment.chain_deleted || row.payment.bill_po_amount === undefined) return {};
  return { poAmount: row.payment.bill_po_amount, difference: row.payment.bill_difference ?? 0 };
}
/** The two in print: a dash where there is nothing to compare, a plus where the bill is more than the PO. */
const againstPOCells = ({ poAmount, difference }: { poAmount?: number; difference?: number }): [string, string] => [
  poAmount === undefined ? '-' : listPdfMoney(poAmount),
  difference === undefined ? '-' : `${difference > 0 ? '+' : ''}${listPdfMoney(difference)}`,
];
const againstPOTotal = (rows: readonly LedgerRow[]) => {
  const known = rows.map(billAgainstPO).filter((r) => r.poAmount !== undefined);
  return known.length ? { poAmount: sumMoney(known.map((r) => r.poAmount)), difference: sumMoney(known.map((r) => r.difference)) } : {};
};
const PO_AMOUNT_NOTE = "PO amount is what the bill's goods come to at the PO's rates, with GST; Difference is the bill less that. A dash: the bill was logged before the two were compared.";

const PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Date', width: 13 },
  { header: 'Party', width: 28 },
  { header: 'Site', width: 17 },
  { header: 'Owner', width: 15 },
  { header: 'Invoice / PO', width: 26 },
  { header: 'PO amount', width: 24, align: 'right' },
  { header: 'Bill', width: 24, align: 'right' },
  { header: 'Difference', width: 22, align: 'right' },
  { header: 'Advance', width: 20, align: 'right' },
  { header: 'Credit note', width: 18, align: 'right' },
  { header: 'Paid', width: 22, align: 'right' },
  { header: 'Balance O/S', width: 24, align: 'right' },
  { header: 'Status', width: 17 },
];

/** The PDF of the list: the letterhead, the filters in its heading, the rows and the Total row. */
export function paymentsLedgerPdf(rows: LedgerRow[], { ownerOf, filters, printedAt }: ExportLookups & { filters: string[]; printedAt?: Date }) {
  const totals = ledgerTotals(rows);
  const notes = [
    'All amounts are in rupees. On a bill, Balance O/S = Bill - Advance - Credit note - Paid. Paid includes TDS and retention held.',
    PO_AMOUNT_NOTE,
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
      const [poAmount, difference] = againstPOCells(billAgainstPO(row));
      return [
        formatDate(ledgerRowDate(row)),
        record.vendor_name ?? '',
        record.site_name ?? '',
        ownerOf(row) ?? '',
        refOf(row),
        poAmount,
        bill === undefined ? '-' : listPdfMoney(bill),
        difference,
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
      againstPOCells(againstPOTotal(rows))[0],
      listPdfMoney(totals.bill),
      againstPOCells(againstPOTotal(rows))[1],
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

/** A party's totals in the party-wise ledger's columns: PO amount | Purchase | Difference | Advance | Credit note | Paid | Balance O/S. */
const partyMoney = (t: Pick<LedgerTotals, 'bill' | 'advance' | 'creditNote' | 'paid' | 'balance'>, rows: readonly LedgerRow[]) => {
  const [poAmount, difference] = againstPOCells(againstPOTotal(rows));
  return [poAmount, listPdfMoney(t.bill), difference, ...[t.advance, t.creditNote, t.paid, t.balance].map(listPdfMoney)];
};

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
  { header: 'Creditor owner / date', width: 31 },
  { header: 'PO amount', width: 22, align: 'right' },
  { header: 'Purchase (bill)', width: 23, align: 'right' },
  { header: 'Difference', width: 20, align: 'right' },
  { header: 'Advance', width: 20, align: 'right' },
  { header: 'Credit note', width: 20, align: 'right' },
  { header: 'Paid', width: 21, align: 'right' },
  { header: 'Balance O/S', width: 22, align: 'right' },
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
    const [poAmount, difference] = againstPOCells(billAgainstPO(row));
    return [
      `   ${refOf(row)}`,
      formatDate(ledgerRowDate(row)),
      poAmount,
      bill === undefined ? '-' : listPdfMoney(bill),
      difference,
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
        { kind: 'subtotal', cells: [`${p.name}: ${p.totals.bills === 1 ? '1 bill' : `${p.totals.bills} bills`}`, '', ...partyMoney(p.totals, p.rows)] },
      ])
    : parties.map((p) => [`${p.name} (${p.totals.bills === 1 ? '1 bill' : `${p.totals.bills} bills`})`, ownerOfParty(p) ?? '', ...partyMoney(p.totals, p.rows)]);
  const notes = ['All amounts are in rupees. On a bill, Balance O/S = Purchase - Advance - Credit note - Paid. Paid includes TDS and retention held.', PO_AMOUNT_NOTE];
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
    totals: [`Total, ${parties.length === 1 ? '1 party' : `${parties.length} parties`}`, '', ...partyMoney(total, parties.flatMap((p) => p.rows))],
    notes,
    printedAt,
  });
}

/**
 * The bills that are more or less than their PO (Karan, 26 Dec evening: the rate difference as a list of its own). A
 * part bill is not one: the rest of its goods is still to be billed. Nor is a rounding under a rupee.
 */
export const billsOffThePO = (rows: readonly LedgerRow[]): Extract<LedgerRow, { kind: 'bill' }>[] =>
  rows.filter((row): row is Extract<LedgerRow, { kind: 'bill' }> => row.kind === 'bill' && row.payment.bill_difference_reason !== 'part_bill' && differenceNeedsReason(billAgainstPO(row).difference ?? 0));

export function rateDifferencePdf(rows: readonly LedgerRow[], { ownerOf, filters, owner, printedAt }: ExportLookups & { filters: string[]; owner?: string; printedAt?: Date }) {
  const found = billsOffThePO(rows);
  const differences = found.map((row) => row.payment.bill_difference ?? 0);
  const [poTotal, differenceTotal] = againstPOCells(againstPOTotal(found));
  const above = sumMoney(differences.filter((d) => d > 0));
  const below = sumMoney(differences.filter((d) => d < 0));
  const count = found.length === 1 ? '1 bill' : `${found.length} bills`;
  return generateListPDF({
    title: 'RATE DIFFERENCE, PO AGAINST BILL',
    subtitle: count,
    filters,
    plain: { heading: owner ? `Creditor owner: ${owner}` : 'All creditor owners' },
    columns: [
      { header: 'Date', width: 17 },
      { header: 'Party', width: 42 },
      { header: 'Site', width: 28 },
      { header: 'Creditor owner', width: 24 },
      { header: 'PO', width: 26 },
      { header: 'Bill no.', width: 28 },
      { header: 'PO amount (Rs.)', width: 26, align: 'right' },
      { header: 'Bill (Rs.)', width: 24, align: 'right' },
      { header: 'Difference (Rs.)', width: 26, align: 'right' },
      { header: 'Reason', width: 36 },
    ],
    rows: found.map((row) => {
      const p = row.payment;
      const [poAmount, difference] = againstPOCells(billAgainstPO(row));
      return [
        formatDate(ledgerRowDate(row)), p.vendor_name ?? '', p.site_name ?? '', ownerOf(row) ?? '', p.po_number ?? '', billRefOf(p) ?? '', poAmount, listPdfMoney(p.bill_amount), difference,
        [differenceReasonLabel(p.bill_difference_reason), p.bill_difference_note].filter(Boolean).join(': ') || 'Not given',
      ];
    }),
    totals: ['Total', count, '', '', '', '', poTotal, listPdfMoney(sumMoney(found.map((row) => row.payment.bill_amount))), differenceTotal, ''],
    notes: [
      `Billed above the PO: Rs. ${listPdfMoney(above)}. Billed below it: Rs. ${listPdfMoney(Math.abs(below))}.`,
      "PO amount is what the bill's goods come to at the PO's rates, with GST. Part bills are left out: the rest of their goods is still to be billed.",
    ],
    printedAt,
  });
}
