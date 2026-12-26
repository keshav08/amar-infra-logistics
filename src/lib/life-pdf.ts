import { jsPDF } from 'jspdf';
import { drawPlainLetterhead, listPdfMoney } from './pdf-generator';
import { LIFE_STEPS, lifeDays, lifeEvents, lifeItems, qtyText, type LifeData, type LifeRow, type StepInfo } from './requirement-lifecycle';
import { formatDate, formatDateTime } from './utils';

/** One requirement from start to finish on paper, to send on WhatsApp (Sunny, 25 Dec): its steps, items, money and missing papers. */

const LEFT = 14;
const STATE: Record<StepInfo['state'], string> = { done: 'Done', part: 'Part done', waiting: 'Waiting', later: 'Not yet', skipped: 'Not needed', failed: 'Refused' };
/** The PDF's font has no rupee sign. */
const plain = (text: string) => text.replace(/₹\s?/g, 'Rs. ').replace(/[–—]/g, '-');

export const lifePdfName = (row: Pick<LifeRow, 'number'>) => `AmarInfra_${row.number.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;

export function lifePdf(row: LifeRow, data: LifeData, printedAt = new Date()): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const right = doc.internal.pageSize.getWidth() - LEFT;
  const bottom = doc.internal.pageSize.getHeight() - 14;
  const width = right - LEFT;
  let y = 0;
  const startPage = () => {
    drawPlainLetterhead(doc, { title: 'REQUIREMENT', number: row.number, dateLine: `Printed ${formatDateTime(printedAt.toISOString())}` });
    y = 37;
  };
  const room = (height: number) => {
    if (y + height <= bottom) return;
    doc.addPage();
    startPage();
  };
  const font = (size: number, bold = false, grey = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    if (grey) doc.setTextColor(71, 85, 105);
    else doc.setTextColor(15, 23, 42);
  };
  const paragraph = (text: string, size: number, bold = false, grey = false) => {
    font(size, bold, grey);
    const lines = doc.splitTextToSize(plain(text), width) as string[];
    room(lines.length * size * 0.45);
    font(size, bold, grey);
    doc.text(lines, LEFT, y);
    y += lines.length * size * 0.45;
  };
  const heading = (text: string) => {
    room(19);
    y += 8;
    font(10.5, true);
    doc.text(text, LEFT, y);
    y += 3;
  };
  /** Rows under a ruled heading; numbers to the right. Shares of the page's width. */
  const table = (columns: { label: string; share: number; right?: boolean }[], rows: string[][], total?: string[]) => {
    const all = columns.reduce((n, c) => n + c.share, 0);
    const widths = columns.map((c) => (c.share / all) * width);
    const xs = widths.map((_, i) => LEFT + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const draw = (cells: string[], bold: boolean) => {
      font(8.5, bold);
      const lines = cells.map((c, i) => doc.splitTextToSize(plain(c), widths[i] - 2.5) as string[]);
      const height = Math.max(...lines.map((l) => l.length)) * 3.9 + 2.4;
      room(height);
      font(8.5, bold);
      lines.forEach((l, i) => doc.text(l, columns[i].right ? xs[i] + widths[i] - 1 : xs[i] + 0.5, y + 3.9, { align: columns[i].right ? 'right' : 'left' }));
      y += height;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.line(LEFT, y, right, y);
    };
    draw(columns.map((c) => c.label), true);
    rows.forEach((r) => draw(r, false));
    if (total) draw(total, true);
  };

  startPage();
  paragraph(row.subject, 13, true);
  y += 1;
  const waiting = row.at !== 'finished' && row.at !== 'stopped';
  paragraph(`Now: ${row.where}${waiting && row.since ? `, since ${formatDate(row.since)} (${row.waited} ${row.waited === 1 ? 'day' : 'days'})` : ''}${row.at === 'finished' && row.days !== undefined ? ` in ${row.days} ${row.days === 1 ? 'day' : 'days'}` : ''}`, 10, true);
  if (row.over) paragraph(`${row.over} ${row.over === 1 ? 'day' : 'days'} over the time this step may take`, 9, true);
  y += 1;
  paragraph([`Site: ${row.site}`, `Raised by: ${row.raisedBy}`, row.neededBy ? `Needed by: ${formatDate(row.neededBy)}` : '', row.parties.length ? `Party: ${row.parties.join(', ')}` : '', row.pos.length ? `PO: ${row.pos.map((p) => p.po_number).join(', ')}` : ''].filter(Boolean).join('   |   '), 9, false, true);

  heading('Step by step');
  const events = lifeEvents(row, data);
  let before: string | undefined;
  table(
    [{ label: 'Step', share: 15 }, { label: 'Status', share: 15 }, { label: 'Date', share: 15 }, { label: 'Took', share: 12 }, { label: 'What happened', share: 58 }],
    LIFE_STEPS.map(({ id, label }) => {
      const info = row.steps[id];
      const took = info.state === 'done' ? lifeDays(before, info.day) : undefined;
      if (info.day) before = info.day;
      const said = events[id].map((e) => `${e.title}${e.by ? `, ${e.by}` : ''} (${formatDate(e.at)})`);
      // A long history keeps its first and its latest; the app has all of it
      const told = said.length > 5 ? [said[0], `${said.length - 4} more`, ...said.slice(-3)] : said;
      return [label, row.at === id ? (id === 'paid' ? (info.state === 'part' ? 'Part paid' : 'Not paid') : 'Now here') : STATE[info.state], info.day ? formatDate(info.day) : '-', took === undefined ? '-' : `${took} ${took === 1 ? 'day' : 'days'}`, told.length ? told.join('\n') : (info.note ?? '-')];
    })
  );

  const items = lifeItems(row, data);
  if (items.length) {
    heading('Item by item');
    table(
      [{ label: 'Item', share: 42 }, ...['Asked', 'Ordered', 'Sent', 'Received', 'To come'].map((label) => ({ label, share: 15, right: true }))],
      items.map((l) => [l.item, ...[l.asked, l.ordered, l.sent, l.received, row.at === 'stopped' ? 0 : l.left].map((n) => qtyText(n, l.unit))])
    );
  }
  if (row.pos.length) {
    heading('Money, in rupees');
    const money = (n: number) => (n ? listPdfMoney(n) : '-');
    table(['Ordered', 'Received', 'Billed', 'Paid', 'Still to pay'].map((label) => ({ label, share: 1, right: true })), [[row.ordered, row.received, row.billed, row.paid, row.owed].map(money)]);
  }
  heading('Papers missing');
  y += 3;
  paragraph(row.missing.length ? row.missing.join(', ') : 'None', 9);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    font(7.5, false, true);
    doc.text(`Page ${page} of ${pages}`, right, doc.internal.pageSize.getHeight() - 7, { align: 'right' });
  }
  return doc;
}
