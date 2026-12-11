import { formatQty } from './amounts';
import { MOVEMENT_LABEL, addsToStock, withBalance, type HeadOfficeItem, type StockMovement } from './head-office-stock';
import { generateListPDF, type ListPDFColumn, type ListPDFRow } from './pdf-generator';
import { formatDate } from './utils';

/**
 * The Head Office stock card as a CSV that opens in Excel and as a PDF (T.D note 2): each item with every movement,
 * what came in or went out, and the quantity in hand after it.
 */

const itemsText = (n: number) => (n === 1 ? '1 item' : `${n} items`);

/** The PDF's font has no ₹ sign, so its money reads "Rs. 723.00". */
const rupeesText = (n: number) => `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What an issue from stock charged its site, in words: "charged to the site ₹723.00", or "not charged to the site". */
export function chargeText(charged: number, money: (n: number) => string = rupeesText): string {
  return charged > 0 ? `charged to the site ${money(charged)}` : 'not charged to the site';
}

/** A movement's detail with what an issue from stock charged (T.D note 2, decision E). */
const detailWithCharge = (m: Pick<StockMovement, 'detail' | 'charged'>) =>
  m.charged === undefined ? m.detail : [m.detail, chargeText(m.charged)].filter(Boolean).join(', ');

/**
 * The CSV: a row per movement under its item, then the item's quantity in hand. An issue from stock says what it
 * charged its site: the amount, or 0 when it was not charged.
 */
export function stockCardCsv(items: readonly HeadOfficeItem[]) {
  const headers = ['Item', 'Unit', 'Date', 'Movement', 'Reference', 'Detail', 'In', 'Out', 'Balance', 'Charged to site (Rs.)'];
  const rows: (string | number)[][] = items.flatMap((item) => [
    ...withBalance(item.movements).map((m) => [
      item.item,
      item.unit,
      formatDate(m.date),
      MOVEMENT_LABEL[m.kind],
      m.ref,
      m.detail,
      addsToStock(m.kind) ? m.qty : '',
      addsToStock(m.kind) ? '' : m.qty,
      m.balance,
      m.charged ?? '',
    ]),
    [item.item, item.unit, '', 'In hand', '', '', '', '', item.inHand, ''],
  ]);
  return { headers, rows };
}

const PDF_COLUMNS: ListPDFColumn[] = [
  { header: 'Date', width: 18 },
  { header: 'Movement', width: 22 },
  { header: 'Reference', width: 34 },
  { header: 'Detail', width: 70 },
  { header: 'In', width: 14, align: 'right' },
  { header: 'Out', width: 14, align: 'right' },
  { header: 'Balance', width: 16, align: 'right' },
];

/** The PDF: each item a group with its movements, and its quantity in hand. */
export function stockCardPdf(items: readonly HeadOfficeItem[], { filters = [] as string[], printedAt = new Date() } = {}) {
  const rows: ListPDFRow[] = items.flatMap((item): ListPDFRow[] => [
    { kind: 'group', label: `${item.item}${item.unit ? ` (${item.unit})` : ''}` },
    ...withBalance(item.movements).map((m) => [
      formatDate(m.date),
      MOVEMENT_LABEL[m.kind],
      m.ref,
      detailWithCharge(m),
      addsToStock(m.kind) ? formatQty(m.qty) : '',
      addsToStock(m.kind) ? '' : formatQty(m.qty),
      formatQty(m.balance),
    ]),
    { kind: 'subtotal', cells: ['', 'In hand', '', '', '', '', `${formatQty(item.inHand)}${item.unit ? ` ${item.unit}` : ''}`] },
  ]);
  return generateListPDF({
    title: 'HEAD OFFICE STOCK',
    subtitle: itemsText(items.length),
    filters,
    columns: PDF_COLUMNS,
    rows,
    printedAt,
    notes: [
      'Worked out from the records: opening stock, receipts at Head Office and Transport Dept, balances kept from challans, challans sent out, and what sites refused or did not get.',
      'An issue from stock says whether it was charged to the site it went to, and for how much: the quantity the site accepted at the rate on the challan.',
    ],
  });
}
