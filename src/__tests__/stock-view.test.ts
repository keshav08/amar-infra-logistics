import { describe, it, expect } from 'vitest';
import { headOfficeStock } from '@/lib/head-office-stock';
import {
  currentStockRows,
  itemsInHand,
  lastMovement,
  mergePreview,
  monthStart,
  movementReference,
  movementWhat,
  stockListPdf,
  stockListSheet,
  stockTrail,
  stockTrailPdf,
  stockTrailSheet,
} from '@/lib/stock-view';
import { columnName, crc32, sheetName, xlsxBytes, xlsxParts } from '@/lib/xlsx-writer';
import type { Challan, GoodsReceiptNote, SiteMaster } from '@/types';

/**
 * Client 11 Dec, item 2.5: "Where do I see the stock?" The Stock page lists the current stock, one row per item with
 * its last movement, and opens an item's trail for a date range, brought forward from before it. Both export to PDF
 * and a real .xlsx (B3).
 */
const sites = [
  { id: 'site-odi', code: 'OD-01', name: 'OD-01 Narbhangpur Odisha' },
  { id: 'site-cg3', code: 'CG-03', name: 'CG-03 (P1) Hatma Kondagaon' },
  { id: 'site-transport-dept', code: 'TD', name: 'Transport Dept' },
] as SiteMaster[];

const grn = (id: string, item: string, qty: number, at: string, extra: Partial<GoodsReceiptNote> = {}): GoodsReceiptNote =>
  ({ id, po_id: 'po-180', po_number: 'PO-2026-0180-MF', item_name: item, unit: 'Nos', qty_received: qty, site_id: 'site-transport-dept', created_at: at, ...extra }) as unknown as GoodsReceiptNote;

const issue = (number: string, item: string, qty: number, at: string, siteId = 'site-odi', extra: Partial<Challan> = {}): Challan =>
  ({
    id: number,
    challan_number: number,
    stock_issue: true,
    site_from_id: 'site-transport-dept',
    site_from_name: 'Head Office (H.O.)',
    site_to_id: siteId,
    site_to_name: sites.find((s) => s.id === siteId)?.name,
    status: 'Dispatched',
    created_at: at,
    date: at.slice(0, 10),
    created_by_name: 'Sandeep',
    issued_by_department: 'Transport Department',
    lines: [{ id: `${number}-1`, challan_id: number, po_line_id: '', item_name: item, unit: 'Nos', qty_received_shop: qty, qty_sent_site: qty }],
    ...extra,
  }) as unknown as Challan;

// The design's sample, in the demo's item names
const keptFrom = { ...issue('CHAL/2026-0112-9F/1', 'QA Tyre 1112', 0, '2026-12-11T05:00:00.000Z'), stock_issue: false, site_from_id: 'site-vendor', site_from_name: 'Vendor' } as Challan;
const items = headOfficeStock({
  sites,
  pos: [],
  stock: [
    { id: 'os', site_id: 'site-transport-dept', item_name: 'QA Tyre 1112', unit: 'Nos', item_category: 'Opening stock', stock_group: 'T.D', opening_stock: 8, opening_date: '2026-12-01', opening_entered_by: 'Karan', updated_at: '2026-12-01T04:00:00.000Z' },
    { id: 'os2', site_id: 'site-transport-dept', item_name: 'Bolt M16', unit: 'PC', item_category: 'Opening stock', opening_stock: 120, opening_date: '2026-11-20', updated_at: '2026-11-20T04:00:00.000Z' },
  ] as never,
  grns: [
    grn('GRN-2026-0170-MF', 'QA Tyre 1112', 4, '2026-11-28T06:00:00.000Z'),
    grn('GRN-2026-0180-MF', 'QA Tyre 1112', 12, '2026-12-10T06:00:00.000Z'),
    grn('GRN-2026-0182-9F', 'QA Tyre 1112', 2, '2026-12-11T05:30:00.000Z', { kept_from_challan_id: keptFrom.id }),
  ],
  challans: [
    keptFrom,
    issue('CHAL/HO/2026-082-5N/1', 'QA Tyre 1112', 6, '2026-12-11T07:00:00.000Z'),
    issue('CHAL/HO/2026-083-5N/1', 'QA Tyre 1112', 1, '2026-12-11T08:00:00.000Z', 'site-cg3', { status: 'Rejected', rejected_at: '2026-12-11T09:00:00.000Z' }),
  ],
});
const tyre = items.find((i) => i.item === 'QA Tyre 1112')!;

describe('the current stock', () => {
  it('lists one row per item A to Z, narrowed by the search, and counts the items in hand', () => {
    expect(currentStockRows(items, '').map((i) => [i.item, i.unit, i.inHand])).toEqual([
      ['Bolt M16', 'PC', 120],
      ['QA Tyre 1112', 'Nos', 20],
    ]);
    expect(currentStockRows(items, ' tyre').map((i) => i.item)).toEqual(['QA Tyre 1112']);
    expect(itemsInHand(items)).toBe(2);
  });

  it('gives each item its last movement in words', () => {
    expect(lastMovement(tyre)?.text).toBe('11 Dec, back from CG-03');
    expect(lastMovement(items[0])?.text).toBe('20 Nov, opening stock');
  });

  it('never calls the opening stock the last movement when something moved after it, even earlier the same day', () => {
    // Opening stock as of 12 Dec is stored at midnight UTC (5:30 am in India); an issue at 12:20 am comes after it
    const [early] = headOfficeStock({
      sites,
      pos: [],
      stock: [{ id: 'os3', site_id: 'site-transport-dept', item_name: 'QA Tube 1112', unit: 'Nos', item_category: 'Opening stock', opening_stock: 0.75, opening_date: '2026-12-12T00:00:00.000Z', updated_at: '2026-12-11T18:45:00.000Z' }] as never,
      grns: [],
      challans: [issue('CHAL/HO/2026-080/1', 'QA Tube 1112', 0.75, '2026-12-11T18:50:00.000Z')],
    });
    expect(lastMovement(early)?.text).toMatch(/issued to OD-01$/);
    expect(stockTrail(early, '2026-12-01', '2026-12-12').rows.map((r) => r.what)).toEqual(['Opening stock', 'Issued to OD-01']);
  });

  it('names each kind of movement and its reference as the trail shows them', () => {
    expect(tyre.movements.map((m) => [movementWhat(m), movementReference(m)])).toEqual([
      ['Opening stock', 'Karan'],
      ['Received on PO', 'GRN-2026-0170-MF'],
      ['Received on PO', 'GRN-2026-0180-MF'],
      ['Kept from PO challan', 'CHAL/2026-0112-9F/1'],
      ['Issued to OD-01', 'CHAL/HO/2026-082-5N/1'],
      ['Issued to CG-03', 'CHAL/HO/2026-083-5N/1'],
      ['Back from CG-03', 'CHAL/HO/2026-083-5N/1'],
    ]);
  });
});

describe('merging two items (QA defect 27)', () => {
  it('shows both quantities and the total under the name kept, and warns when the units differ', () => {
    const bolt = items.find((i) => i.item === 'Bolt M16')!;
    expect(mergePreview(tyre, { item: 'QA TYRE 1112 (old)', unit: 'nos', inHand: 2.5 })).toEqual({
      into: 'QA Tyre 1112',
      from: 'QA TYRE 1112 (old)',
      total: 22.5,
      unitsDiffer: false,
      text: 'QA TYRE 1112 (old) (2.5 nos) will count as QA Tyre 1112 (20 Nos): 22.5 Nos in hand together.',
    });
    expect(mergePreview(bolt, tyre)).toMatchObject({ into: 'Bolt M16', total: 140, unitsDiffer: true });
  });
});

describe("an item's trail", () => {
  it('starts this month by default, from the balance brought forward', () => {
    expect(monthStart('2026-12-11')).toBe('2026-12-01');
    const trail = stockTrail(tyre, '2026-12-01', '2026-12-11');
    // The opening stock counts first, as of 1 Dec; the receipt of 28 Nov is brought forward
    expect(trail.broughtForward).toBe(4);
    expect(trail.rows.map((r) => [r.what, r.in, r.out, r.balance])).toEqual([
      ['Opening stock', 8, 0, 12],
      ['Received on PO', 12, 0, 24],
      ['Kept from PO challan', 2, 0, 26],
      ['Issued to OD-01', 0, 6, 20],
      ['Issued to CG-03', 0, 1, 19],
      ['Back from CG-03', 1, 0, 20],
    ]);
    expect(trail.closing).toBe(tyre.inHand);
  });

  it('a range with nothing in it shows only what was brought forward', () => {
    const trail = stockTrail(tyre, '2026-12-05', '2026-12-09');
    expect(trail).toMatchObject({ broughtForward: 12, rows: [], closing: 12 });
    expect(stockTrail(tyre, '2026-11-01', '2026-11-30')).toMatchObject({ broughtForward: 0, closing: 4 });
  });
});

describe('the exports', () => {
  it('the list and the trail make Excel sheets with the same figures', () => {
    const list = stockListSheet(currentStockRows(items, ''));
    expect(list.rows).toEqual([
      ['Item', 'Unit', 'In hand', 'Last movement'],
      ['Bolt M16', 'PC', 120, '20 Nov, opening stock'],
      ['QA Tyre 1112', 'Nos', 20, '11 Dec, back from CG-03'],
    ]);
    const trail = stockTrailSheet(tyre, stockTrail(tyre, '2026-12-10', '2026-12-11'));
    expect(trail.rows[0]).toEqual(['QA Tyre 1112 Nos, 10 Dec 2026 to 11 Dec 2026']);
    expect(trail.rows[3]).toEqual(['10 Dec 2026', 'Brought forward', '', null, null, 12]);
    expect(trail.rows.at(-1)).toEqual(['11 Dec 2026', 'In hand at the end', '', null, null, 20]);
    expect(trail.boldRows).toEqual([0, 2, trail.rows.length - 1]);
  });

  it('the list and the trail print as PDFs', () => {
    const list = stockListPdf(currentStockRows(items, ''), { filters: ['Search: "tyre"'] }).output();
    expect(list).toContain('HEAD OFFICE STOCK');
    expect(list).toContain('2 items, 2 in hand');
    const trail = stockTrailPdf(tyre, stockTrail(tyre, '2026-12-01', '2026-12-11')).output();
    expect(trail).toContain('STOCK TRAIL');
    expect(trail).toContain('Brought forward');
    expect(trail).toContain('CHAL/HO/2026-082-5N/1');
  });
});

/** The stored zip's files, read back: name and text. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const files = new Map<string, string>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const name = decoder.decode(bytes.slice(at + 30, at + 30 + nameLength));
    const data = bytes.slice(at + 30 + nameLength, at + 30 + nameLength + size);
    expect(crc32(data)).toBe(crc);
    files.set(name, decoder.decode(data));
    at += 30 + nameLength + size;
  }
  expect(view.getUint32(bytes.length - 22, true)).toBe(0x06054b50);
  expect(view.getUint16(bytes.length - 22 + 10, true)).toBe(files.size);
  return files;
}

describe('the .xlsx writer (B3)', () => {
  it('names columns and sheets as Excel needs', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
    expect(sheetName('Trail: QA/Tyre [1112]')).toBe('Trail QA Tyre 1112');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
    expect(sheetName('???')).toBe('Sheet');
  });

  it('writes a zip of the workbook parts, each with its checksum, the text as text and numbers as numbers', () => {
    const bytes = xlsxBytes([
      { name: 'Stock', boldRows: [0], widths: [30, 8], rows: [['Item', 'In hand'], ['=HYPERLINK("x") & <b>', 111.72], ['हिंदी', 0.1 + 0.2]] },
      { name: 'Stock', rows: [['Second']] },
    ]);
    const files = unzip(bytes);
    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Item</t></is></c>');
    // A formula is never run: it stays text
    expect(sheet).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;x&quot;) &amp; &lt;b&gt;</t></is></c>');
    expect(sheet).toContain('<c r="B2"><v>111.72</v></c>');
    expect(sheet).toContain('<c r="B3"><v>0.3</v></c>');
    expect(sheet).toContain('हिंदी');
    expect(sheet).toContain('<col min="1" max="1" width="30" customWidth="1"/>');
    // Two sheets of one name are told apart
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Stock" sheetId="1" r:id="rId1"/><sheet name="Stock 2" sheetId="2" r:id="rId2"/>');
    expect(files.get('[Content_Types].xml')).toContain('/xl/worksheets/sheet2.xml');
  });

  it('an empty workbook still has one sheet', () => {
    expect(xlsxParts([]).map((p) => p.path)).toContain('xl/worksheets/sheet1.xml');
  });
});
