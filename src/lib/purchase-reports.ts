import type { AdvancePaymentRecord, PaymentRecord, PurchaseOrder, PurchaseReturn, VendorMaster } from '@/types';
import { formatQty, sumMoney } from './amounts';
import { billRefText, paidAmountOf, poBalancePayable } from './finance';
import { indexBy } from './index-by';
import { NO_OWNER_LABEL, creditorOwnerLookup } from './invoice-queue-export';
import {
  advanceInPaymentsLedger,
  billInPaymentsLedger,
  ledgerRowAmounts,
  partyLedgers,
  paymentsLedgerRows,
  withReturnsOwedBack,
  type LedgerRow,
  type PartyLedger,
} from './payment-ledger';
import { advanceRowLabel, ledgerRowDate, ledgerStatusText } from './payments-ledger-export';
import { generateListPDF, listPdfMoney, type ListPDFRow } from './pdf-generator';
import { compareAZ } from './sort-az';
import { poDateOf } from './step-dates';
import { formatDate, toLocalDateKey } from './utils';
import type { XlsxSheet } from './xlsx-writer';

/**
 * Karan's two reports (his PDF of 24 Dec, points 1 and 2):
 * - the day's purchases, from the approved POs dated that day, under each creditor owner;
 * - the month's bills by party, under each creditor owner: purchase, advance, O/S balance and status.
 * They count different things (POs against bills), so each says which.
 */

type Vendors = Pick<VendorMaster, 'id' | 'name' | 'assigned_owner'>[];

/** Groups under their creditor owner, A to Z, with "No creditor owner" last. */
function byOwner<T>(rows: readonly T[], ownerOf: (row: T) => string | undefined): { owner: string; rows: T[] }[] {
  return [...indexBy(rows, (r) => ownerOf(r) ?? NO_OWNER_LABEL)]
    .map(([owner, list]) => ({ owner, rows: list }))
    .sort((a, b) => Number(a.owner === NO_OWNER_LABEL) - Number(b.owner === NO_OWNER_LABEL) || compareAZ(a.owner, b.owner));
}

// --- The day's purchases ---

export type PaidRemark = '' | 'Paid' | 'Part paid' | 'Advance paid';

export interface DailyPurchaseRow {
  poId: string;
  poNumber: string;
  party: string;
  site: string;
  description: string;
  /** The PO's grand total, with GST and charges. */
  amount: number;
  remark: PaidRemark;
}

export interface DailyPurchases {
  day: string;
  owners: { owner: string; rows: DailyPurchaseRow[]; total: number }[];
  count: number;
  total: number;
}

/** What has been paid on a PO: its bills, or only an advance before any bill was paid. */
export function paidRemark(po: PurchaseOrder, payments: readonly PaymentRecord[]): PaidRemark {
  const ofPO = payments.filter((p) => p.po_id === po.id);
  const onBills = sumMoney(ofPO.flatMap((p) => [paidAmountOf(p), p.tds_amount, p.retention_amount]));
  const advance = po.advance_amount_paid ?? 0;
  if (onBills <= 0 && advance <= 0) return '';
  if (poBalancePayable(po, ofPO) <= 0) return 'Paid';
  return onBills > 0 ? 'Part paid' : 'Advance paid';
}

export function dailyPurchases(data: { pos: readonly PurchaseOrder[]; payments: readonly PaymentRecord[]; vendors: Vendors }, day: string): DailyPurchases {
  const ownerOf = creditorOwnerLookup(data.vendors);
  const paymentsOf = indexBy(data.payments, (p) => p.po_id);
  const pos = data.pos
    .filter((po) => po.status !== 'Cancelled' && po.status !== 'Pending Approval' && toLocalDateKey(poDateOf(po)) === day)
    .sort((a, b) => compareAZ(a.po_number, b.po_number));
  const owners = byOwner(pos, (po) => ownerOf(po.vendor_id, po.vendor_name)).map(({ owner, rows }) => ({
    owner,
    rows: rows.map((po) => ({
      poId: po.id,
      poNumber: po.po_number,
      party: po.vendor_name,
      site: po.site_name,
      description: po.items.map((i) => `${i.item_name} ${formatQty(i.quantity)} ${i.unit}`.trim()).join(', '),
      amount: po.grand_total || 0,
      remark: paidRemark(po, paymentsOf.get(po.id) ?? []),
    })),
    total: sumMoney(rows.map((po) => po.grand_total || 0)),
  }));
  return { day, owners, count: pos.length, total: sumMoney(owners.map((o) => o.total)) };
}

const poCount = (n: number) => `${n} ${n === 1 ? 'PO' : 'POs'}`;

export function dailyPurchasesPdf(report: DailyPurchases, printedAt?: Date) {
  return generateListPDF({
    title: 'DAILY PURCHASE SUMMARY',
    subtitle: poCount(report.count),
    filters: [],
    plain: { heading: formatDate(report.day), intro: 'Approved POs dated this day, with GST. Cancelled POs are left out.', portrait: true },
    columns: [
      { header: 'PO number', width: 26 },
      { header: 'Party', width: 38 },
      { header: 'Site', width: 30 },
      { header: 'Description', width: 50 },
      { header: 'Amount (Rs.)', width: 24, align: 'right' },
      { header: 'Remark', width: 23 },
    ],
    rows: report.owners.flatMap((o): ListPDFRow[] => [
      { kind: 'group', label: `Creditor owner: ${o.owner}` },
      ...o.rows.map((r) => [r.poNumber, r.party, r.site, r.description, listPdfMoney(r.amount), r.remark]),
      { kind: 'subtotal', cells: [`Total ${o.owner}`, '', '', poCount(o.rows.length), listPdfMoney(o.total), ''] },
    ]),
    totals: ['Grand total', '', '', poCount(report.count), listPdfMoney(report.total), ''],
    printedAt,
  });
}

export function dailyPurchasesSheets(report: DailyPurchases): XlsxSheet[] {
  const rows: XlsxSheet['rows'] = [
    [`Daily purchase summary, ${formatDate(report.day)} (approved POs dated this day, with GST)`],
    ['Creditor owner', 'PO number', 'Party', 'Site', 'Description', 'Amount (Rs.)', 'Remark'],
  ];
  const boldRows = [0, 1];
  for (const o of report.owners) {
    for (const r of o.rows) rows.push([o.owner, r.poNumber, r.party, r.site, r.description, r.amount, r.remark]);
    boldRows.push(rows.length);
    rows.push([`Total ${o.owner}`, '', '', '', '', o.total, '']);
  }
  boldRows.push(rows.length);
  rows.push(['Grand total', '', '', '', '', report.total, '']);
  return [{ name: 'Daily purchases', rows, widths: [20, 18, 32, 28, 48, 16, 14], boldRows }];
}

// --- The month by creditor owner ---

export interface MonthlyPartyRow {
  key: string;
  party: string;
  bills: number;
  purchase: number;
  advance: number;
  balance: number;
  status: string;
  /** What else came off the purchase, in words: money paid, and credit notes. */
  settled: string;
  /** The month's bills and advances of the party, by date. */
  rows: LedgerRow[];
}

export interface OlderDueRow {
  key: string;
  party: string;
  bills: number;
  balance: number;
}

export interface MonthlyOwner {
  owner: string;
  parties: MonthlyPartyRow[];
  purchase: number;
  advance: number;
  balance: number;
  /** Still owed on bills and advances dated before the month: not in the figures above. */
  older: OlderDueRow[];
  olderBalance: number;
}

export interface MonthlyByOwner {
  /** "2026-12". */
  month: string;
  owners: MonthlyOwner[];
  purchase: number;
  advance: number;
  balance: number;
  olderBalance: number;
}

interface MonthlyData {
  payments: PaymentRecord[];
  advances: AdvancePaymentRecord[];
  returns: PurchaseReturn[];
  vendors: Vendors;
}

const record = (row: LedgerRow) => (row.kind === 'bill' ? row.payment : row.advance);

/** The day a row belongs to: a bill's own date, an advance's payment or approval. */
const rowDay = (row: LedgerRow): string => toLocalDateKey(row.kind === 'bill' ? row.payment.bill_date || row.payment.created_at : ledgerRowDate(row));

function partyStatus(p: PartyLedger): string {
  const t = p.totals;
  if (t.balance <= 0) return t.bills > 0 ? 'Paid' : 'Advance, not yet billed';
  return t.paid > 0 || t.advance > t.advancesToPay || t.creditNote > 0 ? 'Part paid' : 'To pay';
}

/** The month's bills by party. `owner` narrows it to one creditor owner, as its name or "No creditor owner". */
export function monthlyByOwner(data: MonthlyData, month: string, owner?: string): MonthlyByOwner {
  const ownerOf = creditorOwnerLookup(data.vendors);
  const all = withReturnsOwedBack(
    paymentsLedgerRows(data.payments.filter(billInPaymentsLedger), data.advances.filter(advanceInPaymentsLedger)),
    data.returns,
    data.payments
  );
  const owners = byOwner(all, (row) => ownerOf(record(row).vendor_id, record(row).vendor_name))
    .filter((o) => !owner || o.owner === owner)
    .map(({ owner: name, rows }): MonthlyOwner => {
      const inMonth = rows.filter((r) => rowDay(r).slice(0, 7) === month).sort((a, b) => rowDay(a).localeCompare(rowDay(b)));
      const before = rows.filter((r) => rowDay(r).slice(0, 7) < month && ledgerRowAmounts(r).balance > 0);
      const parties = partyLedgers(inMonth).map((p): MonthlyPartyRow => ({
        key: p.key,
        party: p.name,
        bills: p.totals.bills,
        purchase: p.totals.bill,
        advance: p.totals.advance,
        balance: p.totals.balance,
        status: partyStatus(p),
        settled: [p.totals.paid > 0 && `paid ${listPdfMoney(p.totals.paid)}`, p.totals.creditNote > 0 && `credit note ${listPdfMoney(p.totals.creditNote)}`].filter(Boolean).join(', '),
        rows: p.rows,
      }));
      const older = partyLedgers(before).map((p) => ({ key: p.key, party: p.name, bills: p.rows.length, balance: p.totals.balance }));
      return {
        owner: name,
        parties,
        purchase: sumMoney(parties.map((p) => p.purchase)),
        advance: sumMoney(parties.map((p) => p.advance)),
        balance: sumMoney(parties.map((p) => p.balance)),
        older,
        olderBalance: sumMoney(older.map((o) => o.balance)),
      };
    })
    .filter((o) => o.parties.length > 0 || o.older.length > 0);
  const total = (field: 'purchase' | 'advance' | 'balance' | 'olderBalance') => sumMoney(owners.map((o) => o[field]));
  return { month, owners, purchase: total('purchase'), advance: total('advance'), balance: total('balance'), olderBalance: total('olderBalance') };
}

/** "2026-12" → "Dec 2026". */
export function shortMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** A bill or advance as the detailed list names it. */
export function monthlyBillLine(row: LedgerRow) {
  const { bill, advance, balance } = ledgerRowAmounts(row);
  const r = record(row);
  return {
    id: row.id,
    ref: row.kind === 'bill' ? billRefText(row.payment) : advanceRowLabel(row),
    poNumber: r.po_number ?? '',
    site: r.site_name ?? '',
    day: rowDay(row),
    purchase: bill,
    advance,
    balance,
    status: ledgerStatusText(row),
  };
}

/** A party with only an advance has no bill yet. */
const billCount = (n: number) => (n === 0 ? 'No bill yet' : `${n} ${n === 1 ? 'bill' : 'bills'}`);

/** What the monthly report counts, said on the screen and on the PDF. */
export const monthlyCounts = (month: string) =>
  `Vendor bills dated in ${shortMonth(month)}, with GST. POs not billed yet are not in it. Dues from earlier months are listed on their own.`;

/** The report as a PDF: one line per party, or with every bill under its party. */
export function monthlyByOwnerPdf(report: MonthlyByOwner, { withBills, owner, printedAt }: { withBills: boolean; owner?: string; printedAt?: Date }) {
  const label = shortMonth(report.month);
  const statusOf = (p: MonthlyPartyRow) => (p.settled ? `${p.status} (${p.settled})` : p.status);
  const rows = report.owners.flatMap((o): ListPDFRow[] => {
    const parties = o.parties.flatMap((p): ListPDFRow[] =>
      withBills
        ? [
            { kind: 'group', label: p.party },
            ...p.rows.map(monthlyBillLine).map((b) => [
              `${b.ref} / ${b.poNumber}`,
              [formatDate(b.day), b.site].filter(Boolean).join(', '),
              b.purchase === undefined ? '-' : listPdfMoney(b.purchase),
              listPdfMoney(b.advance),
              listPdfMoney(b.balance),
              b.status,
            ]),
            { kind: 'subtotal', cells: [`Total ${p.party}`, billCount(p.bills), listPdfMoney(p.purchase), listPdfMoney(p.advance), listPdfMoney(p.balance), statusOf(p)] },
          ]
        : [[p.party, billCount(p.bills), listPdfMoney(p.purchase), listPdfMoney(p.advance), listPdfMoney(p.balance), statusOf(p)]]
    );
    return [
      { kind: 'group', label: `Creditor owner: ${o.owner}` },
      ...parties,
      { kind: 'subtotal', cells: [`Total ${o.owner}, ${label}`, '', listPdfMoney(o.purchase), listPdfMoney(o.advance), listPdfMoney(o.balance), ''] },
      ...(o.older.length > 0
        ? ([
            { kind: 'group', label: `Older dues of ${o.owner}, from before ${label}` },
            ...o.older.map((d) => [d.party, billCount(d.bills), '', '', listPdfMoney(d.balance), 'To pay']),
            { kind: 'subtotal', cells: ['Total older dues', '', '', '', listPdfMoney(o.olderBalance), ''] },
          ] as ListPDFRow[])
        : []),
    ];
  });
  return generateListPDF({
    title: withBills ? 'MONTHLY REPORT, WITH BILLS' : 'MONTHLY REPORT',
    subtitle: `Creditor owner: ${owner ?? 'All'}`,
    filters: [],
    plain: { heading: label, intro: monthlyCounts(report.month), portrait: true },
    columns: [
      { header: withBills ? 'Party / invoice, PO' : 'Party', width: 50 },
      { header: withBills ? 'Date, site' : 'Bills', width: withBills ? 34 : 16 },
      { header: 'Purchase (Rs.)', width: 25, align: 'right' },
      { header: 'Advance (Rs.)', width: 23, align: 'right' },
      { header: 'O/S balance (Rs.)', width: 27, align: 'right' },
      { header: 'Status', width: 30 },
    ],
    rows,
    totals: [`Grand total, ${label}`, '', listPdfMoney(report.purchase), listPdfMoney(report.advance), listPdfMoney(report.balance), ''],
    notes: [
      'O/S balance = purchase less advance, money paid (with TDS and retention) and credit notes; an approved advance not paid yet is owed too.',
      ...(report.olderBalance > 0 ? [`Older dues Rs. ${listPdfMoney(report.olderBalance)}. All dues, older and ${label}: Rs. ${listPdfMoney(sumMoney([report.balance, report.olderBalance]))}.`] : []),
    ],
    printedAt,
  });
}

/** Excel: a sheet with a line per party, and one with every bill. */
export function monthlyByOwnerSheets(report: MonthlyByOwner): XlsxSheet[] {
  const label = shortMonth(report.month);
  const brief: XlsxSheet['rows'] = [[`Monthly report by creditor owner, ${label}. ${monthlyCounts(report.month)}`], ['Creditor owner', 'Party', 'Bills', 'Purchase (Rs.)', 'Advance (Rs.)', 'O/S balance (Rs.)', 'Status', `Older dues, before ${label} (Rs.)`]];
  const boldRows = [0, 1];
  for (const o of report.owners) {
    const olderOf = new Map(o.older.map((d) => [d.key, d]));
    for (const p of o.parties) {
      brief.push([o.owner, p.party, p.bills, p.purchase, p.advance, p.balance, p.settled ? `${p.status} (${p.settled})` : p.status, olderOf.get(p.key)?.balance ?? '']);
      olderOf.delete(p.key);
    }
    for (const d of olderOf.values()) brief.push([o.owner, d.party, '', '', '', '', 'Older dues only', d.balance]);
    boldRows.push(brief.length);
    brief.push([`Total ${o.owner}`, '', '', o.purchase, o.advance, o.balance, '', o.olderBalance]);
  }
  boldRows.push(brief.length);
  brief.push(['Grand total', '', '', report.purchase, report.advance, report.balance, '', report.olderBalance]);
  const bills = report.owners.flatMap((o) =>
    o.parties.flatMap((p) => p.rows.map(monthlyBillLine).map((b) => [o.owner, p.party, b.ref, b.poNumber, b.site, formatDate(b.day), b.purchase ?? '', b.advance, b.balance, b.status]))
  );
  return [
    { name: 'By party', rows: brief, widths: [20, 36, 8, 16, 16, 18, 30, 22], boldRows },
    { name: 'Bills', rows: [['Creditor owner', 'Party', 'Invoice', 'PO number', 'Site', 'Date', 'Purchase (Rs.)', 'Advance (Rs.)', 'O/S balance (Rs.)', 'Status'], ...bills], widths: [20, 36, 20, 18, 28, 14, 16, 16, 18, 22], boldRows: [0] },
  ];
}
