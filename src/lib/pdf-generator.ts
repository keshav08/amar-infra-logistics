import { FROM_STOCK } from './challan-group';
import { jsPDF } from 'jspdf';
import {
  PurchaseOrder,
  SiteRequirement,
  Challan,
  ChallanLine,
  PaymentRecord,
  PurchaseReturn,
  CompanySettings,
} from '@/types';
import { formatDate, formatDateTime } from './utils';
import { typedSpecification } from './po-lines';
import { billRefOf } from './finance';
import { requirementDateOf } from './requirement-date';
import { formatQty, poTotals, roundMoney, roundRate, sumMoney } from './amounts';
import { chargeRowsOf } from './po-charges';
import { HEAD_OFFICE_FROM, INHOUSE_STORE_NAME } from './head-office-stock';
import { AMAR_LOGO_ASPECT, AMAR_LOGO_PNG } from './amar-logo';
import { requirementSubject } from './purchase-person';
import { poDateOf } from './step-dates';
import { inchargeText, isStorePurchase, poDestination } from './store-purchase';
import { DEFAULT_TERMS, STORE_TERMS } from './po-drafts';
import { referenceLabel } from './payment-reference';

/** Money on a PDF: to the paisa, always two decimals (Rs. 1,51,200.00). */
const pdfMoney = (amount: number | undefined | null): string =>
  roundMoney(Number(amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A rate on a PDF: like money, with a third decimal when it has one (194.915). */
const pdfRate = (rate: number | undefined | null): string =>
  roundRate(Number(rate) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });

function formatPdfINR(amount: number | undefined | null): string {
  return `Rs. ${pdfMoney(amount)}`;
}

type RGB = [number, number, number];

/**
 * The letterhead every PDF but the PO shares: the Amar Infrastructure Ltd. logo on a white panel in the navy band, and the
 * document's title, number and date on the right. It prints no address, GSTIN or tagline: those are to come from
 * the client's own letterhead (Changes.pdf 3.4), and the ones printed before were not his.
 */
function drawLetterhead(
  doc: jsPDF,
  { title, number, dateLine, accent = [15, 118, 110], titleColour = [45, 212, 191], height = 28 }: {
    title: string;
    number: string;
    dateLine: string;
    accent?: RGB;
    titleColour?: RGB;
    height?: number;
  }
): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(11, 27, 51);
  doc.rect(0, 0, pageWidth, height, 'F');
  doc.setFillColor(...accent);
  doc.rect(0, height - 1, pageWidth, 2, 'F');

  const logoHeight = height - 12;
  const logoWidth = logoHeight * AMAR_LOGO_ASPECT;
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(12, 4, logoWidth + 6, logoHeight + 4, 2, 2, 'F');
  doc.addImage(AMAR_LOGO_PNG, 'PNG', 15, 6, logoWidth, logoHeight);

  doc.setTextColor(...titleColour);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(title, pageWidth - 14, 11, { align: 'right' });
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9.5);
  doc.text(number, pageWidth - 14, 17, { align: 'right' });
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184);
  doc.text(dateLine, pageWidth - 14, 23, { align: 'right' });
}

/** The thin lines of a document made to be printed. */
const PRINT_LINE: RGB = [148, 163, 184];

/** The letterhead of a document that is printed on paper: no dark band, so it takes little ink. */
export function drawPlainLetterhead(doc: jsPDF, { title, number, dateLine }: { title: string; number: string; dateLine: string }): void {
  const right = doc.internal.pageSize.getWidth() - 14;
  const logoHeight = 18;
  doc.addImage(AMAR_LOGO_PNG, 'PNG', 14, 7, logoHeight * AMAR_LOGO_ASPECT, logoHeight);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(title, right, 13, { align: 'right' });
  doc.setFontSize(14);
  doc.text(number, right, 20, { align: 'right' });
  doc.setFontSize(11);
  doc.text(dateLine, right, 26, { align: 'right' });
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(14, 30, right, 30);
}

interface InfoBox {
  heading: string;
  title: string;
  lines: { text: string; bold?: boolean }[];
}

/**
 * The two boxes under a printed document's letterhead: who it is from or to, and the site. A long party or site name
 * goes on to a second line inside its own box (Karan, 22 Dec: it ran into the site's), and both boxes grow to the
 * taller one. Returns the y under them.
 */
function drawInfoBoxes(doc: jsPDF, top: number, boxes: [InfoBox, InfoBox]): number {
  const colWidth = (doc.internal.pageSize.getWidth() - 34) / 2;
  const textWidth = colWidth - 8;
  const laidOut = boxes.map((box) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const title = doc.splitTextToSize(box.title || '', textWidth) as string[];
    doc.setFontSize(8.5);
    const lines = box.lines.flatMap(({ text, bold }) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      return (doc.splitTextToSize(text, textWidth) as string[]).map((part) => ({ text: part, bold }));
    });
    return { heading: box.heading, title, lines, height: 12 + title.length * 5 + lines.length * 5 };
  });
  const height = Math.max(38, ...laidOut.map((b) => b.height));
  laidOut.forEach((box, i) => {
    const left = 14 + i * (colWidth + 6);
    doc.setDrawColor(...PRINT_LINE);
    doc.setLineWidth(0.2);
    doc.roundedRect(left, top, colWidth, height, 2, 2, 'S');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(box.heading, left + 4, top + 6);
    doc.setFontSize(10);
    let y = top + 12;
    for (const part of box.title) {
      doc.text(part, left + 4, y);
      y += 5;
    }
    doc.setFontSize(8.5);
    for (const line of box.lines) {
      doc.setFont('helvetica', line.bold ? 'bold' : 'normal');
      doc.setTextColor(...((line.bold ? [15, 23, 42] : [30, 41, 59]) as RGB));
      doc.text(line.text, left + 4, y);
      y += 5;
    }
  });
  return top + height;
}

/** A column of a printed list. Widths are shares of the table's width. */
export interface ListPDFColumn {
  header: string;
  width: number;
  align?: 'left' | 'right';
  /** Lines a cell may take before the rest is cut; 3 when not given. */
  maxLines?: number;
}

/** A row of a printed list: plain cells, a group heading across the table, or a group's subtotal. */
export type ListPDFRow = string[] | { kind: 'group'; label: string } | { kind: 'subtotal'; cells: string[] };

/**
 * A list printed as it is filtered on screen (Changes.pdf 6.2): the letterhead, the filters it was taken with, the
 * rows, and a Total row. Landscape A4. Each page repeats the letterhead, the filters and the column headings.
 */
export function generateListPDF({
  title,
  subtitle,
  filters,
  columns,
  rows,
  totals,
  notes = [],
  printedAt = new Date(),
  plain,
  into,
  more = false,
}: {
  title: string;
  /** Another list's PDF that this one goes on after, on a page of its own. */
  into?: jsPDF;
  /** Another list goes on after this one: the pages are numbered with the last. */
  more?: boolean;
  /**
   * The white style of the PO, for a report sent on paper (Karan's PDF of 24 Dec, point 2): no filled blocks, thin
   * lines. `heading` is large under the title, `intro` stands where the filters are listed otherwise.
   */
  plain?: { heading: string; intro?: string; portrait?: boolean };
  /** Under the title: what the list holds, such as "12 rows". */
  subtitle: string;
  /** The filters, one "Label: value" each. None means the whole list. */
  filters: string[];
  columns: ListPDFColumn[];
  rows: ListPDFRow[];
  /** The Total row, one cell per column. */
  totals?: string[];
  /** Lines printed under the table. */
  notes?: string[];
  printedAt?: Date;
}): jsPDF {
  const orientation = plain?.portrait ? 'portrait' : 'landscape';
  const doc = into ?? new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  if (into) doc.addPage('a4', orientation);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const left = plain ? 14 : 12;
  const tableWidth = pageWidth - 2 * left;
  const share = columns.reduce((sum, c) => sum + c.width, 0);
  const widths = columns.map((c) => (c.width / share) * tableWidth);
  const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0));
  const lineHeight = 3.4;
  const bottom = pageHeight - 12;
  const filterText = plain?.intro ?? `Filters: ${filters.length ? filters.join('; ') : 'none, the whole list'}`;
  /** A coloured block behind a row, or on the white style a line above and under it. */
  const block = (y: number, height: number, colour: RGB) => {
    if (plain) {
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.3);
      doc.rect(left, y, tableWidth, height, 'S');
      doc.setLineWidth(0.2);
      return;
    }
    doc.setFillColor(...colour);
    doc.rect(left, y, tableWidth, height, 'F');
  };

  const cellLines = (text: string, i: number): string[] => (doc.splitTextToSize(text || '', widths[i] - 3) as string[]).slice(0, columns[i].maxLines ?? 3);
  const drawCells = (cells: string[], y: number) => {
    cells.forEach((text, i) => {
      const lines = cellLines(text, i);
      const right = columns[i].align === 'right';
      doc.text(lines, right ? xs[i] + widths[i] - 1.5 : xs[i] + 1.5, y + 4, { align: right ? 'right' : 'left' });
    });
  };
  const heightOf = (cells: string[]) => Math.max(1, ...cells.map((text, i) => cellLines(text, i).length)) * lineHeight + 2.6;

  let y = 0;
  const startPage = () => {
    const printed = `Printed ${formatDateTime(printedAt.toISOString())}`;
    if (plain) drawPlainLetterhead(doc, { title, number: plain.heading, dateLine: subtitle });
    else drawLetterhead(doc, { title, number: subtitle, dateLine: printed });
    y = plain ? 35 : 34;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    const filterLines = doc.splitTextToSize(plain ? `${filterText} ${printed}.` : filterText, tableWidth) as string[];
    doc.text(filterLines, left, y);
    y += filterLines.length * 4 + 1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    // A heading wider than its column goes on to a second line
    const headings = columns.map((c, i) => doc.splitTextToSize(c.header, widths[i] - 2) as string[]);
    const height = 7 + (Math.max(1, ...headings.map((h) => h.length)) - 1) * lineHeight;
    block(y, height, [30, 41, 59]);
    if (plain) doc.setTextColor(15, 23, 42);
    else doc.setTextColor(255, 255, 255);
    columns.forEach((c, i) => {
      const right = c.align === 'right';
      doc.text(headings[i], right ? xs[i] + widths[i] - 1.5 : xs[i] + 1.5, y + 4.8, { align: right ? 'right' : 'left' });
    });
    y += height;
  };
  const room = (height: number) => {
    if (y + height <= bottom) return;
    // The new page's heading is bold: the row that moved over keeps the font it was measured in
    const { fontName, fontStyle } = doc.getFont();
    const size = doc.getFontSize();
    const colour = doc.getTextColor();
    doc.addPage();
    startPage();
    doc.setFont(fontName, fontStyle);
    doc.setFontSize(size);
    doc.setTextColor(colour);
  };

  startPage();
  let shaded = false;
  rows.forEach((row) => {
    if (Array.isArray(row)) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const height = heightOf(row);
      room(height);
      if (shaded && !plain) {
        doc.setFillColor(248, 250, 252);
        doc.rect(left, y, tableWidth, height, 'F');
      }
      shaded = !shaded;
      doc.setTextColor(15, 23, 42);
      drawCells(row, y);
      doc.setDrawColor(226, 232, 240);
      doc.line(left, y + height, left + tableWidth, y + height);
      y += height;
    } else if (row.kind === 'group') {
      room(7 + heightOf(columns.map(() => '')));
      if (!plain) block(y, 6.5, [226, 232, 240]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(plain ? 9 : 8);
      doc.setTextColor(15, 23, 42);
      doc.text(row.label, left + 1.5, y + 4.5);
      y += 6.5;
      shaded = false;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      const height = heightOf(row.cells);
      room(height);
      block(y, height, [240, 253, 250]);
      doc.setTextColor(15, 23, 42);
      drawCells(row.cells, y);
      y += height + 2;
    }
  });

  if (totals) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    const height = heightOf(totals) + 1;
    room(height);
    block(y, height, [254, 243, 199]);
    if (!plain) {
      doc.setDrawColor(180, 83, 9);
      doc.line(left, y, left + tableWidth, y);
    }
    doc.setTextColor(15, 23, 42);
    drawCells(totals, y + 0.5);
    y += height;
  }

  if (notes.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    notes.forEach((note) => {
      const lines = doc.splitTextToSize(note, tableWidth) as string[];
      room(lines.length * 3.6 + 2);
      y += 2;
      doc.text(lines, left, y + 2.5);
      y += lines.length * 3.6;
    });
  }

  if (more) return doc;
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${page} of ${pages}`, pageWidth - left, pageHeight - 6, { align: 'right' });
  }
  return doc;
}

/** An amount in a printed list's money column: to the paisa, without "Rs." (the heading says it). */
export const listPdfMoney = (amount: number | undefined | null): string => pdfMoney(amount);

/**
 * The PO as a PDF. The Director who approved its requirement is printed under the signatory line: the PO's own
 * record of it, else `directorName` (for a PO raised before POs kept it).
 *
 * It is printed and sent on paper, so it has no filled blocks: the logo, dark text and thin lines only, with the PO
 * number and date large (Karan's video and voice note, 19 Dec).
 */
export function generatePOPDF(po: PurchaseOrder, { directorName }: { directorName?: string } = {}): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageBottom = doc.internal.pageSize.getHeight() - 14;
  let y = 14;
  // A long PO goes on to another page
  const room = (height: number) => {
    if (y + height <= pageBottom) return;
    doc.addPage();
    y = 18;
  };

  const revText = po.revision_number ? ` (Rev. ${po.revision_number})` : '';
  drawPlainLetterhead(doc, { title: 'PURCHASE ORDER', number: `${po.po_number}${revText}`, dateLine: `Date: ${formatDate(poDateOf(po))}` });

  y = 36;

  // The company the vendor makes the bill to (Sunny, 23 Dec), when the PO names one
  if (po.billing_company_name) {
    const billTo = [po.billing_company_name, po.billing_company_gstin && `GSTIN: ${po.billing_company_gstin}`, po.billing_company_address].filter(Boolean).join(', ');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text('BILL TO:', 14, y + 2);
    const lines = doc.splitTextToSize(billTo, pageWidth - 28 - 20) as string[];
    doc.text(lines, 34, y + 2);
    y += 4 + lines.length * 4;
  }

  y = drawInfoBoxes(doc, y, [
    {
      heading: 'VENDOR / SUPPLIER DETAILS:',
      title: po.vendor_name,
      lines: [{ text: `GSTIN: ${po.vendor_gstin ?? ''}` }, { text: `Phone: ${po.vendor_phone ?? ''}` }, { text: po.vendor_address ?? '' }],
    },
    {
      heading: isStorePurchase(po) ? 'DELIVER TO STORE & INCHARGE:' : 'DELIVERY SITE & INCHARGE:',
      title: poDestination(po),
      lines: [
        { text: `Incharge: ${inchargeText(po)}` },
        { text: `Expected Delivery: ${po.delivery_date ? formatDate(po.delivery_date) : 'Not set'}` },
        // A diesel PO fuels one vehicle: its number sits with the delivery details, where the pump reads it
        ...(po.vehicle_number ? [{ text: `Vehicle No.: ${po.vehicle_number}`, bold: true }] : []),
        ...(po.site_address?.trim() ? [{ text: `Destination: ${po.site_address.trim()}` }] : []),
      ],
    },
  ]);

  y += 6;

  // Items Table Header
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
  doc.line(14, y, pageWidth - 14, y);
  doc.line(14, y + 7, pageWidth - 14, y + 7);
  doc.setLineWidth(0.2);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('#', 16, y + 5);
  doc.text('Item Description & Specs', 24, y + 5);
  doc.text('Qty', 96, y + 5, { align: 'right' });
  doc.text('Unit', 102, y + 5);
  doc.text('Rate (Rs.)', 140, y + 5, { align: 'right' });
  doc.text('GST %', 160, y + 5, { align: 'right' });
  doc.text('Total (Rs.)', pageWidth - 16, y + 5, { align: 'right' });

  y += 7;

  // Table Body Rows
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  po.items.forEach((item, index) => {
    room(9);
    doc.setDrawColor(...PRINT_LINE);
    doc.line(14, y + 9, pageWidth - 14, y + 9);

    doc.setTextColor(15, 23, 42);
    doc.text(String(index + 1), 16, y + 6);

    // Item name + specs truncated to fit cleanly before Qty column
    const spec = typedSpecification(item);
    const nameStr = spec ? `${item.item_name} (${spec})` : item.item_name;
    const truncated = doc.splitTextToSize(nameStr, 62)[0];
    doc.text(truncated, 24, y + 6);

    doc.text(formatQty(item.quantity), 96, y + 6, { align: 'right' });
    doc.text(item.unit, 102, y + 6);
    // Quoted with GST in it (Karan, 23 Dec): the rate before GST, and under it the rate the party gave
    doc.text(pdfRate(item.rate), 140, y + (item.rate_incl_gst ? 4.2 : 6), { align: 'right' });
    if (item.rate_incl_gst) {
      doc.setFontSize(6.5);
      doc.text(`${pdfRate(item.rate_incl_gst)} incl. GST`, 140, y + 7.4, { align: 'right' });
      doc.setFontSize(8);
    }
    doc.text(`${item.gst_percent}%`, 160, y + 6, { align: 'right' });
    doc.text(pdfMoney(item.amount), pageWidth - 16, y + 6, { align: 'right' });

    y += 9;
  });

  y += 4;
  // The totals stay together, the advance lines included
  room(50);

  // Summary Totals on Right
  const totalsX = pageWidth - 82;
  const totalsRightX = pageWidth - 16;
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);

  // Changes.pdf 2.6: items value, GST on items, freight, other charges, GST on charges, the grand total last. An old
  // PO's line freights print as its freight.
  const computed = poTotals(po.items, po.charges ?? []);
  const freightRowOfPO = chargeRowsOf(po)[0];
  const otherCharges = (po.charges ?? []).filter((c) => c.kind === 'other' && c.amount > 0);
  const totalsRows: [string, number][] = [
    ['Items value:', po.total_base_amount],
    ['GST on items:', po.total_tax_amount],
    [freightRowOfPO.gst_percent > 0 ? `Freight (GST ${freightRowOfPO.gst_percent}%):` : 'Freight:', po.total_freight],
    ...(otherCharges.length > 0
      ? otherCharges.map((c): [string, number] => [`${c.name}${c.gst_percent > 0 ? ` (GST ${c.gst_percent}%)` : ''}:`, c.amount])
      : [['Other charges:', 0] as [string, number]]),
    ['GST on charges:', po.total_charges_tax ?? computed.chargesTax],
  ];
  for (const [label, amount] of totalsRows) {
    doc.text(doc.splitTextToSize(label, 44)[0], totalsX, y);
    doc.text(formatPdfINR(amount), totalsRightX, y, { align: 'right' });
    y += 5;
  }
  y += 1;

  // Grand Total Highlight (spans cleanly to right table margin)
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
  doc.rect(totalsX - 3, y - 4, pageWidth - 14 - (totalsX - 3), 8, 'S');
  doc.setLineWidth(0.2);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Grand Total:', totalsX, y + 1.5);
  doc.text(formatPdfINR(po.grand_total), totalsRightX, y + 1.5, { align: 'right' });

  if (po.advance_amount_paid > 0) {
    y += 9;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text('Less Advance Paid:', totalsX, y);
    doc.setTextColor(22, 101, 52); // green-700
    doc.text(`-${formatPdfINR(po.advance_amount_paid)}`, totalsRightX, y, { align: 'right' });

    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Net Balance Payable:', totalsX, y);
    doc.text(formatPdfINR(po.balance_payable), totalsRightX, y, { align: 'right' });
  }

  // Terms and Conditions Box, as tall as its text
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const splitTerms = doc.splitTextToSize(po.terms_and_conditions || (isStorePurchase(po) ? STORE_TERMS : DEFAULT_TERMS), pageWidth - 36) as string[];
  const termsHeight = Math.max(30, 15 + splitTerms.length * 4);
  y += 10;
  // The box and the signatures under it go on one page
  room(termsHeight + 20);
  if (doc.getNumberOfPages() === 1 && y < 180 && 180 + termsHeight + 20 <= pageBottom) y = 180;
  doc.setDrawColor(...PRINT_LINE);
  doc.roundedRect(14, y, pageWidth - 28, termsHeight, 2, 2, 'S');

  doc.setTextColor(30, 41, 59);
  doc.text(splitTerms, 18, y + 12, { lineHeightFactor: 4 / (8 * 0.3528) });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('TERMS, CONDITIONS & NOTES', 18, y + 6);

  // Signatures
  y += termsHeight + 10;
  doc.setDrawColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);

  doc.line(18, y, 65, y);
  doc.text('Prepared by (Purchaser)', 18, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(30, 41, 59);
  doc.text(po.created_by_name, 18, y + 8);

  doc.line(pageWidth - 75, y, pageWidth - 18, y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Authorised Signatory / Director', pageWidth - 75, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(30, 41, 59);
  // T.D's own requirement was approved by its T.D approver, not a Director (client's note, case 4)
  const approvingDirector = po.td_approver_name ? `${po.td_approver_name} (Transport Dept)` : po.approving_director_name || directorName;
  if (approvingDirector) doc.text(`Approved by ${approvingDirector}`, pageWidth - 75, y + 8);

  return doc;
}

export function generatePaymentAdvicePDF(
  payment: Partial<PaymentRecord> & Pick<PaymentRecord, 'id' | 'po_number' | 'vendor_name'>,
  _po?: PurchaseOrder,
  _company?: Partial<CompanySettings>
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  drawLetterhead(doc, {
    title: 'PAYMENT ADVICE',
    number: `VOUCHER: ${payment.id}`,
    dateLine: `Disbursal Date: ${formatDate(payment.payment_date || payment.updated_at)}`,
  });

  let y = 38;
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, pageWidth - 28, 48, 2, 2, 'FD');

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(11, 27, 51);
  doc.text('BENEFICIARY & BANK TRANSACTION RECORD:', 18, y + 8);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Vendor / Payee: ${payment.vendor_name}`, 18, y + 16);
  doc.text(`PO Reference: ${payment.po_number || 'N/A'}`, 18, y + 22);
  doc.text(`Bill / Invoice Ref: ${billRefOf(payment) ?? 'No invoice yet'}`, 18, y + 28);
  doc.text(`Site Destination: ${payment.site_name}`, 18, y + 34);
  doc.text(`Payment Mode: ${payment.payment_mode || 'NEFT/RTGS'}`, 18, y + 40);

  doc.text(`${referenceLabel(payment.payment_mode)}: ${payment.utr_number || 'Pending Entry'}`, pageWidth / 2 + 10, y + 16);
  doc.text(`Prepared By: ${payment.paid_by || 'Store Accounts'}`, pageWidth / 2 + 10, y + 22);
  doc.text(`Director Approval: ${payment.approved_by || 'Awaiting approval'}`, pageWidth / 2 + 10, y + 28);

  y += 56;

  // Amount Details Box
  doc.setFillColor(240, 253, 250);
  doc.roundedRect(14, y, pageWidth - 28, 28, 2, 2, 'FD');
  doc.setTextColor(15, 118, 110);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('DISBURSED AMOUNT SUMMARY:', 18, y + 9);

  doc.setTextColor(11, 27, 51);
  doc.setFontSize(14);
  doc.text(`Total Amount Paid: ${formatPdfINR(payment.amount_paid || payment.amount_to_pay)}`, 18, y + 20);

  y += 40;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(11, 27, 51);
  doc.line(18, y, 65, y);
  doc.text('Accounts Officer Signature', 18, y + 5);

  doc.line(pageWidth - 75, y, pageWidth - 18, y);
  doc.text('Authorised Signatory / Director', pageWidth - 75, y + 5);

  return doc;
}

export function generateDebitNotePDF(
  ret: Partial<PurchaseReturn> &
    Pick<PurchaseReturn, 'vendor_name' | 'po_number' | 'site_name' | 'reason' | 'debit_note_amount'>
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  drawLetterhead(doc, {
    title: 'DEBIT NOTE',
    number: ret.debit_note_number || 'DN-2026-0001',
    dateLine: `Date: ${formatDate(ret.date)}`,
    accent: [244, 63, 94],
    titleColour: [244, 63, 94],
  });

  let y = 38;
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, y, pageWidth - 28, 40, 2, 2, 'FD');
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(11, 27, 51);
  doc.text('RETURN & REASON DETAILS:', 18, y + 8);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Debited Vendor: ${ret.vendor_name}`, 18, y + 16);
  doc.text(`Against PO: ${ret.po_number}`, 18, y + 22);
  doc.text(`Return Reason: ${ret.reason === 'damaged' ? 'Damaged in Transit' : ret.reason === 'wrong_spec' ? 'Wrong Specification' : 'Excess Delivery'}`, 18, y + 28);
  doc.text(`Site: ${ret.site_name}`, 18, y + 34);
  const rightX = pageWidth / 2 + 4;
  if (ret.return_number) doc.text(`Return No.: ${ret.return_number}`, rightX, y + 16);
  if (ret.vendor_return_challan_number) doc.text(`Vendor Return Challan: ${ret.vendor_return_challan_number}`, rightX, y + 22);

  y += 48;
  const lines = ret.lines ?? [];
  if (lines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(11, 27, 51);
    doc.text('GOODS RETURNED', 14, y);
    doc.text('Qty', pageWidth - 80, y, { align: 'right' });
    doc.text('Rate', pageWidth - 50, y, { align: 'right' });
    doc.text('Debit (incl. GST)', pageWidth - 14, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    for (const line of lines) {
      y += 7;
      doc.text(String(line.item_name).slice(0, 60), 14, y);
      doc.text(`${formatQty(line.qty_returned)} ${line.unit}`, pageWidth - 80, y, { align: 'right' });
      doc.text(`Rs. ${pdfRate(line.unit_rate)}`, pageWidth - 50, y, { align: 'right' });
      doc.text(formatPdfINR(line.total_deduction), pageWidth - 14, y, { align: 'right' });
    }
    y += 10;
  }
  doc.setFillColor(254, 242, 242);
  doc.roundedRect(14, y, pageWidth - 28, 24, 2, 2, 'FD');
  doc.setTextColor(185, 28, 28);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`Total Debit Amount: ${formatPdfINR(ret.debit_note_amount)}`, 18, y + 14);

  // Footer
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('This is an official computer generated document issued via Amar Infra Logistics & Procurement System.', pageWidth / 2, 290, { align: 'center' });

  return doc;
}

export function generateSanctionCertificatePDF(req: SiteRequirement): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  drawLetterhead(doc, {
    title: 'SANCTION CERTIFICATE',
    number: `SANCTION-${req.id.replace('REQ-', '')}`,
    dateLine: `Issued: ${formatDateTime(req.reviewed_at || req.updated_at)}`,
    accent: [16, 185, 129],
    titleColour: [52, 211, 153],
    height: 30,
  });

  let y = 40;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, pageWidth - 28, 42, 2, 2, 'FD');

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(11, 27, 51);
  doc.text('EXECUTIVE SANCTION DETAILS:', 18, y + 7);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Requisition ID: ${req.id}`, 18, y + 14);
  doc.text(`Site: ${req.site_name}`, 18, y + 20);
  doc.text(`Requested By: ${req.requested_by_name} (${req.requested_by_phone})`, 18, y + 26);
  doc.text(`Sanctioning Director: ${req.reviewed_by || 'Directorate Board'}`, 18, y + 32);
  doc.text(`Requirement Date: ${formatDate(requirementDateOf(req))}  |  Required By: ${formatDate(req.required_by_date)}  |  Priority: ${req.priority.toUpperCase()}`, 18, y + 38);

  y += 50;
  doc.setFillColor(15, 23, 42);
  doc.rect(14, y, pageWidth - 28, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('#', 18, y + 5);
  doc.text('Authorized Material / Specification', 28, y + 5);
  doc.text('Sanctioned Quantity', pageWidth - 18, y + 5, { align: 'right' });
  y += 9;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  if (req.items && req.items.length > 0) {
    req.items.forEach((it, idx) => {
      doc.text(`${idx + 1}`, 18, y + 4);
      doc.text(`${it.item_name}${it.specs_or_description ? ` (${it.specs_or_description})` : ''}`, 28, y + 4);
      doc.setFont('helvetica', 'bold');
      doc.text(`${formatQty(it.quantity)} ${it.unit}`, pageWidth - 18, y + 4, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      y += 7;
    });
  } else if (req.steel_details) {
    const grades = [
      ['TMT Steel 10mm', req.steel_details.tmt_10mm],
      ['TMT Steel 12mm', req.steel_details.tmt_12mm],
      ['TMT Steel 16mm', req.steel_details.tmt_16mm],
      ['TMT Steel 20mm', req.steel_details.tmt_20mm],
    ] as const;
    grades.forEach(([label, qty], idx) => {
      doc.text(`${idx + 1}`, 18, y + 4);
      doc.text(label, 28, y + 4);
      doc.text(`${formatQty(qty)} MT`, pageWidth - 18, y + 4, { align: 'right' });
      y += 7;
    });
  } else {
    doc.text('1', 18, y + 4);
    doc.text(req.item_details?.item_name || requirementSubject(req), 28, y + 4);
    doc.text(`${req.item_details?.quantity || 1} ${req.item_details?.unit || 'Units'}`, pageWidth - 18, y + 4, { align: 'right' });
    y += 7;
  }

  y += 10;
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(14, y, pageWidth - 28, 22, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(6, 95, 70);
  doc.text('EXECUTIVE SANCTION VERIFIED FOR PURCHASE ORDER ISSUANCE', 18, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Remarks: "${req.approval_comment || 'Approved for site procurement'}"`, 18, y + 16);

  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('Digitally verified via Amar Infra Executive Governance Desk.', pageWidth / 2, 290, { align: 'center' });
  return doc;
}

/** The same words in the same order, whatever the spacing, commas or capitals. */
const sameWords = (a: string, b: string): boolean => {
  const plain = (text: string) => text.toLowerCase().replace(/[\s,]+/g, ' ').trim();
  return plain(a) === plain(b);
};

/**
 * The remarks someone wrote on a challan. The app fills the field by itself with the item names, a merged challan's
 * PO numbers or the stock requirement: those repeat the challan and are not printed (Karan, 22 Dec).
 */
export function typedChallanRemarks(challan: Challan, blocks: { challan: Challan; po?: PurchaseOrder }[] = []): string {
  const remarks = challan.remarks?.trim() ?? '';
  if (!remarks) return '';
  const all = blocks.length > 0 ? blocks : [{ challan }];
  const filledIn = [
    all.flatMap((b) => b.challan.lines.map((l) => l.item_name)).join(', '),
    ...all.flatMap((b) => [b.challan.lines.map((l) => l.item_name).join(', '), (b.po?.items ?? []).map((it) => it.item_name).join(', ')]),
    all.map((b) => b.challan.po_number).join(', '),
    `Issued from Head Office stock for ${challan.requirement_id}`,
  ];
  return filledIn.some((text) => sameWords(text, remarks)) ? '' : remarks;
}

/**
 * The delivery challan, as Karan marked it (22 Dec): the PO's plain letterhead, an Against PO box (From, when it leaves
 * our own store) and a Deliver To box, never the party's name (Karan, 23 Dec), then
 * Item, Unit, Requirement, Sent and an empty Received for the site to write in; a remarks box, and the signatures of
 * whoever dispatched and whoever receives. The PO quantity and the outstanding stay on screen. No filled blocks, as
 * on the PO: it is printed on paper.
 */
export function generateDeliveryChallanPDF(
  challan: Challan,
  po?: PurchaseOrder,
  /** A merged challan's POs (client 15 Dec, item 1): each PO's lines under its number, on one challan. */
  members?: { challan: Challan; po?: PurchaseOrder }[],
  /** The rate of a line from our own store, before GST (Karan, 29 Dec); a PO's goods get none. */
  storeRate?: (challan: Challan, line: ChallanLine) => number | undefined
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const right = pageWidth - 14;
  const pageBottom = 280;
  drawPlainLetterhead(doc, {
    title: 'DELIVERY CHALLAN',
    number: challan.challan_number,
    dateLine: `Date: ${formatDate(challan.challan_date || challan.date)}`,
  });

  // A stock challan is the Transport Department's own (client 11 Dec, item 2.4): issued from Head Office stock for a
  // requirement, with no PO behind it
  const fromStock = Boolean(challan.stock_issue);
  const blocks = members && members.length > 1 ? members : [{ challan, po }];
  // No party's name anywhere on the paper (Karan, 23 Dec): a PO's goods go by the PO number. Only our own store is named.
  const fromOwnStore = !fromStock && (challan.site_from_name === HEAD_OFFICE_FROM || challan.site_from_name === INHOUSE_STORE_NAME);
  const poNumbers = challan.po_id && challan.po_number ? (challan.group_po_numbers?.length ? challan.group_po_numbers.filter((n) => n !== FROM_STOCK) : [challan.po_number]).join(', ') : '';
  // One requirement is not every PO's on a challan for several
  const requirement = challan.requirement_id && blocks.length < 2 ? `Requirement: ${challan.requirement_id}` : '';
  const fromLines = fromStock
    ? [
        challan.requirement_id ? `For requirement: ${challan.requirement_id}` : '',
        challan.issued_by_department ? `Issued by: ${challan.issued_by_department}` : '',
      ]
    : [
        fromOwnStore && poNumbers ? `Against PO: ${poNumbers}` : '',
        requirement,
      ];
  const toLines = [
    po?.site_incharge_name ? `Incharge: ${po.site_incharge_name}${po.site_incharge_mobile ? ` (${po.site_incharge_mobile})` : ''}` : '',
    `Vehicle No.: ${challan.vehicle_number}`,
    challan.taken_by_name ? `Taken by: ${challan.taken_by_name}` : '',
    challan.eway_bill_number ? `E-Way Bill: ${challan.eway_bill_number}` : '',
    po?.site_address?.trim() ? `Address: ${po.site_address.trim()}` : '',
  ];
  const asLines = (texts: string[]) => texts.filter(Boolean).map((text) => ({ text }));
  let y =
    drawInfoBoxes(doc, 36, [
      {
        heading: fromStock || fromOwnStore ? 'FROM (DISPATCHED BY):' : 'AGAINST PO:',
        title: fromStock ? 'Issued from Head Office stock' : fromOwnStore ? challan.site_from_name : poNumbers || 'No PO',
        lines: asLines(fromLines),
      },
      { heading: 'DELIVER TO (SITE):', title: challan.site_to_name, lines: asLines(toLines) },
    ]) + 6;

  // What the site asked for. A line sent straight against a requirement, with no PO, holds it as its own quantity
  const requirementOf = (l: ChallanLine): number | undefined =>
    l.qty_site_needs ?? l.qty_requirement ?? (l.po_line_id?.startsWith('req-') ? l.qty_required_po : undefined);
  // Stock issued by the Transport Department has no requirement per line to print
  const withRequirement = !fromStock || challan.lines.some((l) => requirementOf(l) !== undefined);
  // Goods from our store carry their rate and amount, so the site's use can be read in rupees (Karan, 29 Dec)
  const withRates = Boolean(storeRate) && blocks.some((b) => b.challan.lines.some((l) => storeRate!(b.challan, l) !== undefined));
  const itemWidth = withRates ? (withRequirement ? 48 : 68) : withRequirement ? 76 : 100;
  const unitX = withRates ? (withRequirement ? 75 : 95) : withRequirement ? 104 : 128;
  const requirementX = withRates ? 110 : 140;
  const sentX = withRates ? 124 : 162;
  const rateX = 146;
  const amountX = 172;
  const storeAmounts: number[] = [];
  let unrated = 0;

  const tableHead = () => {
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.4);
    doc.line(14, y, right, y);
    doc.line(14, y + 7, right, y + 7);
    doc.setLineWidth(0.2);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('#', 16, y + 5);
    doc.text('Item Description', 24, y + 5);
    doc.text('Unit', unitX, y + 5);
    if (withRequirement) doc.text('Requirement', requirementX, y + 5, { align: 'right' });
    doc.text('Sent', sentX, y + 5, { align: 'right' });
    if (withRates) {
      doc.text('Rate (Rs.)', rateX, y + 5, { align: 'right' });
      doc.text('Amount (Rs.)', amountX, y + 5, { align: 'right' });
    }
    doc.text('Received', right - 2, y + 5, { align: 'right' });
    y += 7;
  };
  // A long challan runs on to the next page, under the same headings (T.D challans can hold many parts)
  const room = (height: number) => {
    if (y + height <= pageBottom) return;
    doc.addPage();
    y = 18;
    tableHead();
  };
  tableHead();

  let index = 0;
  for (const block of blocks) {
    if (blocks.length > 1) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      const label = doc.splitTextToSize(block.challan.stock_issue ? 'From our store' : block.challan.po_number, pageWidth - 34) as string[];
      const height = 3 + label.length * 4;
      // Never a PO's heading alone at the foot of a page
      room(height + 9);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(label, 16, y + 5);
      doc.setDrawColor(...PRINT_LINE);
      doc.line(14, y + height, right, y + height);
      y += height;
    }
    // A stock challan's lines carry their unit; a PO challan's come from its PO line
    const unitOf = (line: ChallanLine) => line.unit || block.po?.items.find((it) => it.id === line.po_line_id)?.unit || po?.items.find((it) => it.id === line.po_line_id)?.unit || '';
    for (const line of block.challan.lines) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      // The vehicle the line is for (client 15 Dec, item 3)
      const name = doc.splitTextToSize(`${line.item_name}${line.for_vehicle_number ? `  (for ${line.for_vehicle_number})` : ''}`, itemWidth) as string[];
      const height = 5 + name.length * 4;
      room(height);
      index++;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(String(index), 16, y + 6);
      doc.text(name, 24, y + 6);
      doc.text(unitOf(line), unitX, y + 6);
      const requirement = requirementOf(line);
      if (withRequirement) doc.text(requirement !== undefined ? formatQty(requirement) : '-', requirementX, y + 6, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(formatQty(line.qty_sent_site), sentX, y + 6, { align: 'right' });
      if (withRates) {
        const rate = storeRate!(block.challan, line);
        doc.setFont('helvetica', 'normal');
        doc.text(rate === undefined ? '-' : pdfRate(rate), rateX, y + 6, { align: 'right' });
        doc.text(rate === undefined ? '-' : pdfMoney(line.qty_sent_site * rate), amountX, y + 6, { align: 'right' });
        if (rate !== undefined) storeAmounts.push(roundMoney(line.qty_sent_site * rate));
        else if (block.challan.stock_issue || fromOwnStore) unrated++;
      }
      doc.setDrawColor(...PRINT_LINE);
      doc.line(14, y + height, right, y + height);
      y += height;
    }
  }

  if (withRates) {
    room(9);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`Goods from store, total before GST${unrated ? ` (${unrated} without a rate)` : ''}`, 16, y + 6);
    doc.text(pdfMoney(sumMoney(storeAmounts)), amountX, y + 6, { align: 'right' });
    y += 9;
  }

  // The remarks box is always there: empty, it is for writing on paper
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const typed = typedChallanRemarks(challan, blocks);
  const remark = typed ? (doc.splitTextToSize(typed, pageWidth - 36) as string[]) : [];
  const remarksHeight = Math.max(18, 10 + remark.length * 4);
  y += 6;
  // The box and the signatures under it stay on one page
  if (y + remarksHeight + 34 > pageBottom) {
    doc.addPage();
    y = 20;
  }
  doc.setDrawColor(...PRINT_LINE);
  doc.roundedRect(14, y, pageWidth - 28, remarksHeight, 2, 2, 'S');
  doc.setTextColor(30, 41, 59);
  if (remark.length > 0) doc.text(remark, 18, y + 11);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('REMARKS:', 18, y + 6);
  y += remarksHeight;

  y = Math.max(y + 24, 200);
  doc.setDrawColor(15, 23, 42);
  doc.line(18, y, 75, y);
  doc.line(pageWidth - 75, y, pageWidth - 18, y);
  doc.text('Dispatched by (signature)', 18, y + 4);
  doc.text('Receiver signature', pageWidth - 75, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(30, 41, 59);
  doc.text(challan.created_by_name, 18, y + 8);
  // The site signs on paper; who received it in the app is not printed (Sunny, 20 Dec)
  return doc;
}

/** Downloads the delivery challan as a PDF named after its number, from the screen it was saved on or the list. */
export function downloadDeliveryChallanPDF(challan: Challan, po?: PurchaseOrder, members?: { challan: Challan; po?: PurchaseOrder }[], storeRate?: (challan: Challan, line: ChallanLine) => number | undefined): void {
  generateDeliveryChallanPDF(challan, po, members, storeRate).save(`Delivery-Challan-${challan.challan_number.replace(/[^\w.-]+/g, '-')}.pdf`);
}

export function generateChallanGRNPDF(challan: Challan, po?: PurchaseOrder): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  drawLetterhead(doc, { title: 'GATE RECEIPT / GRN', number: challan.challan_number, dateLine: `Date: ${formatDate(challan.date)}` });

  let y = 38;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, pageWidth - 28, 42, 2, 2, 'FD');

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(11, 27, 51);
  doc.text('DISPATCH & TRANSPORT DETAILS:', 18, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Purchase Order: ${challan.po_number}  |  Vendor: ${challan.vendor_name}`, 18, y + 14);
  doc.text(`Dispatch Origin: ${challan.site_from_name}`, 18, y + 20);
  doc.text(`Destination Site: ${challan.site_to_name}`, 18, y + 26);
  doc.text(`Vehicle No: ${challan.vehicle_number}${challan.eway_bill_number ? `  |  E-Way Bill: ${challan.eway_bill_number}` : ''}`, 18, y + 32);
  doc.text(`Received By: ${challan.created_by_name}  |  Net Weighbridge Qty: ${formatQty(challan.actual_qty)}`, 18, y + 38);

  y += 50;
  doc.setFillColor(30, 41, 59);
  doc.rect(14, y, pageWidth - 28, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Material Description', 18, y + 5);
  doc.text('PO Ordered', 98, y + 5, { align: 'right' });
  doc.text('Rcvd Shop', 124, y + 5, { align: 'right' });
  doc.text('Sent to Site', 154, y + 5, { align: 'right' });
  doc.text('Pending O/S', pageWidth - 18, y + 5, { align: 'right' });
  y += 9;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  challan.lines.forEach((line) => {
    doc.text(line.item_name, 18, y + 4);
    doc.text(formatQty(line.qty_required_po), 98, y + 4, { align: 'right' });
    doc.text(formatQty(line.qty_received_shop), 124, y + 4, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(formatQty(line.qty_sent_site), 154, y + 4, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(formatQty(line.outstanding_qty), pageWidth - 18, y + 4, { align: 'right' });
    y += 7;
  });

  if (po) {
    y += 6;
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`PO Status after Lot Receipt: ${po.status} | PO Grand Total: ${formatPdfINR(po.grand_total)}`, 14, y);
  }

  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('Official gate, weighbridge and delivery receipt.', pageWidth / 2, 290, { align: 'center' });
  return doc;
}

